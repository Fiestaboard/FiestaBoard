"""One reader for "what is on the board" (issue #1912).

Three surfaces answer the same question — the grid of flap codes a board is
showing — from the same caches:

* ``GET /board/current-message`` (``src/board_api/routes.py``), which may
  also read the board live;
* the MCP ``get_board_content`` tool (``src/mcp_server.py``), which reports
  which cache answered;
* ``GET /v1/boards/{board}`` (``src/v1/routes_boards.py``).

(The unauthenticated TV viewer, ``GET /panel/{panel_id}/frame``, used to be
a fourth; it now reads the board runtime's last-frame store directly —
``OutputRuntime.displayed_frame`` — and the ``want="sent"`` intent below
keeps its semantics for any caller that asks it.)

Each used to carry its own copy of the selection, and the copies had
drifted. This module is the single implementation. The routes and the tool
decide *presentation* (field names, error transport, which timestamp their
contract publishes); the *selection* lives here, and nothing outside this
module reads the poll cache or the board's frame cache
(``rt.output.frames``).

Two intents
-----------
The surfaces do not all ask the same question, and the difference is real:

``want="board"``
    What the board *shows*. For a physical board the background poll cache
    answers first — it is the only evidence of the physical flaps — then the
    fallbacks below. A virtual board skips the poll cache: nothing polls it,
    and its memory is the board.

``want="sent"``
    What FiestaBoard last *displayed or sent*, immediately. The panel viewer
    asks this: a write that never refreshes the poll cache (MQTT, a direct
    send, a transition restore) must reach the TV now, not after the next
    30 s / 3 min poll. The poll cache is never consulted.

Selection order
---------------
1. ``want="board"`` on a physical board only: the poll cache, when
   populated — ``"polled"``, stamped with the poll time.
2. A **virtual** board reads from its own memory: that memory *is* the
   board, the read is a mutex and a copy, and it refuses a frame whose
   shape no longer matches the board (a re-fit left it behind). ``"live"``
   — or ``"empty"`` when it refuses, deliberately *not* falling through to
   the last-sent cache, which would serve the stale-shape frame the guard
   exists to hide. A refusal is never an error.
3. What the client last sent — ``"last_sent"``.
4. ``"empty"``.

:func:`read_board_state` does no I/O. :func:`read_board_state_live` is the
``want="board"`` read plus a network read of a physical board where the poll
cache cannot answer (or on ``force``), run off the event loop only then.

``board_id`` ``None`` means the primary board; ids resolve through
``DisplayService.runtime_for`` — the id's own runtime first, the primary
runtime for the settings primary's id only when nothing is keyed under it
(legacy installs key it under a sentinel, #1874 review).
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, replace
from typing import Any, Literal

logger = logging.getLogger(__name__)

Source = Literal["polled", "last_sent", "live", "empty"]
Want = Literal["board", "sent"]


class BoardReadError(RuntimeError):
    """A live read of a physical board was attempted and it answered nothing."""

    def __init__(self, board_id: str | None):
        super().__init__(f"Failed to read current board message (board_id={board_id})")
        self.board_id = board_id


@dataclass(frozen=True)
class BoardState:
    """What one board shows, and where that answer came from.

    ``polled_at`` is set only when the poll cache answered (``source ==
    "polled"``). ``last_sent_at`` is when the board's runtime last stored a
    frame (published for virtual boards only) and is published whatever answered,
    because the panel viewer reports it regardless. ``expected_characters``
    is what the client last sent — the other half of drift detection.
    """

    board_id: str | None
    characters: list[list[int]] | None
    source: Source
    polled_at: float | None
    last_sent_at: float | None
    expected_characters: list[list[int]] | None
    api_mode: Literal["local", "cloud"]
    #: The rich cells of ``characters`` (FiestaUI ``BoardToken`` rows), when
    #: ``characters`` is the frame FiestaBoard last sent and that write
    #: carried cells (an output that takes them). ``None`` otherwise — a poll
    #: or read-back of something else has no cells to describe it.
    cells: Any = None

    @property
    def rows(self) -> int:
        return len(self.characters) if self.characters is not None else 0

    @property
    def cols(self) -> int:
        return len(self.characters[0]) if self.characters else 0


def _empty(board_id: str | None) -> BoardState:
    return BoardState(
        board_id=board_id,
        characters=None,
        source="empty",
        polled_at=None,
        last_sent_at=None,
        expected_characters=None,
        api_mode="local",
    )


def _is_virtual(client: Any) -> bool:
    # A FiestaPanel (pull) driver reports ``is_virtual = True``; a hardware driver
    # has no such attribute. Tested with ``is True`` (main.py's convention)
    # so a Mock or proxy client's auto-attribute never earns a memory read.
    return getattr(client, "is_virtual", False) is True


def _polled_pair(rt: Any) -> tuple[list[list[int]] | None, float | None]:
    """The poll cache as one ``(characters, polled_at)`` pair.

    The poll thread writes the two fields in two statements. Reading
    ``polled_at`` on both sides of ``polled_characters`` and retrying when it
    moved keeps a poll landing mid-read from pairing new flaps with an old
    timestamp.
    """
    at = rt.polled_at
    for _ in range(3):
        characters = rt.polled_characters
        again = rt.polled_at
        if again == at:
            return characters, at
        at = again
    return rt.polled_characters, at


def _prime(rt: Any, characters: list[list[int]], at: float) -> None:
    rt.polled_characters = characters
    rt.polled_at = at


def _with_cells(rt: Any, state: BoardState) -> BoardState:
    """*state* with the last write's rich cells, when its characters are that write."""
    frames = rt.output.frames if rt.client is not None else None
    cells = getattr(frames, "cells", None)
    if not isinstance(cells, list) or state.characters is None or state.characters != frames.characters:
        return replace(state, cells=None) if state.cells is not None else state
    return replace(state, cells=cells)


def _select(rt: Any, board_id: str | None, *, want: Want, skip_poll_cache: bool = False) -> BoardState:
    """The selection order above, over one resolved runtime. No I/O."""
    return _with_cells(rt, _select_codes(rt, board_id, want=want, skip_poll_cache=skip_poll_cache))


def _select_codes(rt: Any, board_id: str | None, *, want: Want, skip_poll_cache: bool) -> BoardState:
    client = rt.client
    frames = rt.output.frames if client is not None else None
    base = BoardState(
        board_id=board_id,
        characters=None,
        source="empty",
        polled_at=None,
        # The runtime stores a send time for every board, but only a virtual
        # board's is published here today; serving every board's last frame
        # (and its time) from the runtime is a later layer's change.
        last_sent_at=frames.last_sent_at if frames is not None and _is_virtual(client) else None,
        expected_characters=frames.characters if frames is not None else None,
        api_mode="cloud" if getattr(client, "use_cloud", False) else "local",
    )

    # A virtual (pull-delivery) board is never polled: its memory *is* the
    # board, so a poll-cache entry for one can only be stale — it would pin
    # the answer to whatever was read first and never move again (v11 live
    # QA: a FiestaPanel stuck "out of sync" on the page it showed before).
    if want == "board" and not skip_poll_cache and not _is_virtual(client):
        polled, polled_at = _polled_pair(rt)
        if polled is not None:
            return replace(base, characters=polled, source="polled", polled_at=polled_at)

    if _is_virtual(client):
        displayed = client.read_current_message()
        if displayed is None:
            return base
        return replace(base, characters=displayed, source="live")

    if base.expected_characters is not None:
        return replace(base, characters=base.expected_characters, source="last_sent")

    return base


def read_board_state(board_id: str | None, *, want: Want, service: Any) -> BoardState:
    """Select what *board_id* is showing from the display service's caches.

    Args:
        board_id: Board to read; ``None`` means the primary board. An id with
            no runtime answers ``"empty"`` — whether the board *exists* is
            the caller's verdict to make (``_require_board`` → 404,
            ``ToolError``, ...).
        want: ``"board"`` (what the flaps show; poll cache first) or
            ``"sent"`` (what FiestaBoard last displayed/sent; never the poll
            cache). See the module docstring.
        service: The ``DisplayService`` the caller already resolved — its
            ``None`` answers ``"empty"``. Passed explicitly because every
            surface resolves it through its own seam.

    Never performs I/O: a virtual board's memory read is a mutex and a
    copy, and a physical board is only ever served from its caches.
    """
    if service is None:
        return _empty(board_id)
    rt = service.runtime_for(board_id)
    if rt is None:
        return _empty(board_id)
    return _select(rt, board_id, want=want)


async def read_board_state_live(
    board_id: str | None, *, force: bool = False, service: Any, paused: bool = False
) -> BoardState:
    """``want="board"``, plus a live read of a physical board where the poll
    cache cannot answer.

    A *paused* board is never read live, ``force`` or not: pause is
    hands-off (issue #970), and a paused board may well be unplugged, where
    a read would only wait on the network and fail on every request. It is
    served from what is known — the poll cache, then what was last sent.

    The network read runs on a worker thread, and only when it happens: a
    populated poll cache (unless ``force``) and a virtual board's memory are
    served inline. A live read of a physical board that succeeds primes the
    poll cache, so the next request is fast; a virtual board's memory read
    primes nothing (its memory answers every read).

    Raises:
        BoardReadError: the physical board was read and answered nothing. A
            virtual board's refusal (nothing displayed, or a stale-shape
            frame) is ``"empty"``, never an error.
    """
    if service is None:
        return _empty(board_id)
    rt = service.runtime_for(board_id)
    if rt is None:
        return _empty(board_id)

    state = _select(rt, board_id, want="board", skip_poll_cache=force and not paused)
    client = rt.client
    if state.source == "polled" or client is None or paused:
        return state
    if _is_virtual(client):
        # Served from memory on every read; nothing to prime (see _select_codes).
        return state
    if getattr(getattr(client, "read_back", None), "supported", None) is False:
        # The device cannot be read back (an output declaring read_back
        # none, like a Pixoo): what was last sent is all anyone can know,
        # and a "live read" would only ever answer nothing.
        return state

    characters = await asyncio.to_thread(client.read_current_message)
    if characters is None:
        raise BoardReadError(board_id)
    _prime(rt, characters, time.time())
    return _with_cells(rt, replace(state, characters=characters, source="live", polled_at=None))
