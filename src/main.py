"""Main application entry point for FiestaBoard Display Service."""

import hashlib
import json
import logging
import signal
import threading
import time
from contextlib import contextmanager, nullcontext
from datetime import UTC, datetime
from typing import Any

import schedule

from .board_chars import BoardChars
from .collections.models import is_collection_id
from .collections.service import get_collection_service
from .config import Config
from .devices import (
    DEFAULT_DEVICE_TYPE,
    Geometry,
    dimensions_of,
    geometry_of,
    pages_compatible_with_board,
    resolve_dimensions,
    size_key,
)
from .displays.send_worker import BoardSendWorker, SendJob
from .outputs import OutputDriver, OutputRuntime
from .outputs.breaker import write_failure_reason
from .outputs.cells import cells_from_codes, output_character_set, project_message
from .outputs.display_profile import render_kw
from .outputs.factory import build_driver
from .outputs.hooks import DevicePoll
from .outputs.native_playlist import NativePageSelection, NativePlaylist, NativePlaylistEntry
from .outputs.plugin_registration import release_driver
from .outputs.registry import resolve_output_id
from .override_undo import track_send_job
from .pages.models import LineMetadata, Page
from .pages.sends import record_send
from .pages.service import (
    CONTEXT_FINGERPRINT_PREFIX,
    CONTEXT_RENDER_MEMO_PREFIX,
    get_page_service,
    page_plugin_ids,
)
from .schedules.service import get_schedule_service
from .settings.service import PRIMARY_RUNTIME_KEY, get_settings_service, page_transition
from .triggers.service import get_trigger_service

# Configure logging
logging.basicConfig(
    level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s", datefmt="%Y-%m-%d %H:%M:%S"
)

logger = logging.getLogger(__name__)

# Sentinel id used for the in-memory Page built from a one-off (inline)
# temporary override. It is never persisted and never looked up — it only
# needs to differ from every real page id so the display loop's
# "content unchanged" dedupe treats a one-off as its own page (issue #1787).
ADHOC_PAGE_ID = "__adhoc__"

# How long a wait-mode send (``wait=True`` — the API/MQTT/*_with_status paths)
# blocks for its board's job to finish, so a caller that would previously have
# blocked on the inline render still sees its real outcome, while a genuinely
# wedged send can no longer hang an API request forever.
#
# Worst-case arithmetic (#1868 review) — cloud boards pace frames at 15s
# (CLOUD_MIN_SEND_INTERVAL), so the budget must cover a full transition ahead
# of us in the queue PLUS our own send:
#
#   currently executing job:  120s transition cap (manifest-clamped for
#                             interruptible:false; interruptible transitions
#                             are cancelled at enqueue and wind down sooner)
#                            + 15s pacing before its final snap-to-target
#                            + 2 x (5s connect + 10s read) + 0.5s retry backoff
#                           ~= 166s
#   our own send:             15s pacing + 2 x (5 + 10) + 0.5   ~= 46s  (worst)
#   total                    ~= 212s  ->  240s leaves headroom.
#
# (150s was not enough: a 120s transition plus one paced cloud send already
# exceeds it. interruptible:false transitions defeat enqueue-time preemption
# entirely — see src/transitions/runner.py — which is why they are clamped to
# the 120s cap and the executing job is budgeted at that full cap.)
#
# nginx must OUTWAIT this number: nginx.conf / nginx-dev.conf set proxy_read_timeout and proxy_send_timeout to 300s on both
# /api location blocks. At the stock 60s any send that legitimately ran longer
# than a minute returned 504 to the browser while this thread kept waiting 4x
# longer (issue #1886). Raise both together;
# tests/test_nginx_api_timeouts.py fails the build if they drift apart.
SEND_WAIT_TIMEOUT = 240.0

# Backoff schedule for re-attempting boards that failed to initialize
# (issue #1827). First retry ~60s after the failure, doubling per failed
# attempt up to a 15-minute cap. The poll thread's cadence (the board-read
# interval) is the timing granularity, so attempts land on the first poll
# iteration at or after each deadline.
BOARD_RETRY_INITIAL_BACKOFF = 60.0
BOARD_RETRY_MAX_BACKOFF = 900.0

# How long the last confirmed external frame (``BoardRuntime.external_frame``)
# stays on offer to be saved as a page (issue #1945). A safety net on top of
# the explicit clears (DELETE /board/external-frame, a successful Restore), so
# an offer nobody dismisses does not linger for days.
EXTERNAL_FRAME_TTL_SECONDS = 24 * 60 * 60

# The poll loop ticks at the shortest read interval and reads each board only
# once its own interval has passed since the poll last read it. A board due
# every tick must be read every tick, so the comparison forgives this much of
# the tick's own scheduling jitter.
POLL_CADENCE_SLACK_SECONDS = 1.0


def _board_read_interval_for(client, polling) -> int:
    """A board's read interval: the cloud one when its driver's read-back
    costs a network round trip (``read_back.cost == "network"``), else the
    local one."""
    read_back = getattr(client, "read_back", None) if client else None
    networked = getattr(read_back, "cost", None) == "network"
    return polling.board_read_interval_cloud if networked else polling.board_read_interval_local


def _extended_kw(client) -> dict:
    """The render keywords for *client*'s board
    (:func:`src.outputs.display_profile.render_kw`): ``extended_markup`` for a
    rich output (none for a split-flap one, whose render follows the
    renderers' split-flap default), and ``display`` — what the board can
    draw — so data plugins adapt to the display they are rendered for."""
    return render_kw(client)


def _project(client, content: str, rows: int, cols: int, layers=()) -> tuple[list[list[int]], dict]:
    """*content* projected for *client*'s output (:mod:`src.outputs.cells`):
    the 0–71 grid, and the ``render`` keywords that carry its rich cells.

    A split-flap board gets the ``text_to_board_array`` grid (extended markup
    degraded to letters and fallback tiles) and no keywords; a rich output's
    one parse yields both the grid and its cells, which carry *layers* (a
    pixel-matrix render's canvases, ``cells.layers``).
    """
    frame = project_message(content, rows, cols, output_character_set(client), layers=layers)
    return frame.characters, ({"cells": frame.cells} if frame.cells is not None else {})


def _result_layers(result) -> list:
    """A render result's pixel-canvas layers (``[]`` for none, or a result that carries none)."""
    layers = getattr(result, "layers", None)
    return layers if isinstance(layers, list) else []


def _content_key(result) -> str:
    """The dedupe / in-flight key of a page render: its text, plus a digest of
    its canvas layers when it has any (:meth:`DisplayResult.content_key`), so a
    canvas change alone is a change and every render without layers keys
    exactly as before."""
    return result.content_key() if _result_layers(result) else result.formatted


def _board_size_key(board: dict) -> str:
    """Canonical size key ("flagship:6x22", "note_array:6x30", "panel:12x29", ...) for a board dict."""
    return size_key(*geometry_of(board))


# Defer key standing for "no schedule entry is winning" (a schedule gap, where
# the board falls back to the schedule's default page). Deliberately not a
# valid schedule id, so it can never collide with a real entry.
_SCHEDULE_GAP_KEY = "__schedule_gap__"

# Why a saved board has no live runtime when the factory found no usable
# connection on it (as opposed to the factory raising, which records its own
# message). Recorded in DisplayService.board_init_errors.
UNCONFIGURED_BOARD_ERROR = "Board is not fully configured (missing host, API key, or token)"


class PendingAdoption:
    """A manual write ended a board's override; adopt *ref* as the baseline.

    *ref* is the page or collection the board resolved to, without the
    override, at the moment of the write. Compared by identity: a pass adopts
    only the adoption it saw when it began, never one a write raised mid-pass.
    """

    __slots__ = ("ref",)

    def __init__(self, ref: str | None):
        self.ref = ref


#: :meth:`DisplayService._claim_adoption`'s answer when a manual write landed
#: after this pass began: the pass's content is stale, so it must not send.
_SUPERSEDED = object()


class BoardRuntime:
    """Client + per-board display state for one configured board.

    Introduced by issue #1243: every board FiestaBoard drives gets its own
    ``BoardRuntime`` so per-board caches (last-sent content, silence/snooze
    state, board-read cache) never clobber each other. The ``DisplayService``
    holds ``runtimes: dict[board_id, BoardRuntime]`` and routes every board
    through a single unified per-board path (``check_and_send_for_board``).

    ``config_signature`` lets a hot reload keep an unchanged board's runtime
    (and its caches) instead of rebuilding it — see
    ``DisplayService.rebuild_board_clients``.
    """

    def __init__(self, client: OutputDriver | None, board_id, output_id: str | None = None):
        self.board_id = board_id
        # Core-owned send policy for this board: the send lock, the cancel
        # token, the frame cache (dedupe + last frame sent) and external-write
        # detection. Created here, before the client is bound to it below.
        # ``output_id`` is the registered output that drives the board
        # (src/outputs/registry.py); None for a clientless placeholder.
        self.output = OutputRuntime(board_id, output_id=output_id)
        self.client = client
        self.config_signature = None

        # Active-page send cache (dedupes unchanged sends per board).
        self.last_active_page_content: str | None = None
        self.last_active_page_id: str | None = None

        # True while the board shows out-of-band content — a manual write
        # that bypassed the display loop (MQTT send_message/blank_board,
        # POST /send-message, the /debug/* writes). Out-of-band writes
        # deliberately persist (issue #1794), so this flag is what lets the
        # MQTT state publisher stop reporting the configured page while the
        # board actually shows something else (issue #1831). Cleared whenever
        # the engine delivers real content to this board. The stored active
        # page id is never touched: it remains the restore target.
        self.showing_out_of_band: bool = False

        # A manual write just ended this board's timed override (see
        # ``DisplayService.mark_showing_out_of_band``). The dedupe cache still
        # holds what the engine painted before (often the override's page),
        # so the next pass would see "changed" content and paint over the
        # manual write. Instead the next engine tick that resolves to the
        # same page or collection the board resolved to when the write
        # landed adopts its render as the content the board "already
        # shows", once, so the write stays up until the source next changes
        # (#1794). A ``PendingAdoption``; ``None`` when nothing is pending.
        self.adopt_pending: PendingAdoption | None = None

        # Last page/board geometry mismatch reported for this board, so the
        # send-time validation warns once per distinct mismatch instead of
        # every poll tick (issue #1748).
        self.last_geometry_mismatch: str | None = None

        # Silence-mode state (global decision, per-board delivery).
        self.last_silence_mode_active: bool = False
        self.snoozing_message_sent: bool = False
        # Text of the message queued during silence that the exit stage just
        # delivered (issue #1944), until the next page pass adopts the page
        # into the dedupe cache so the message persists like any manual send.
        self.silence_queued_shown: str | None = None

        # Schedule-mode edge tracking for defer-on-reenable. ``None`` means
        # "no pass has decided this board's page yet", so the first pass after
        # startup is never mistaken for a re-enable. ``schedule_defer_key``
        # holds the schedule entry id (or the gap sentinel) the board is
        # waiting to move off before it follows the schedule again.
        self.last_schedule_enabled: bool | None = None
        self.schedule_defer_key: str | None = None

        # Why the most recent check_and_send_for_board pass failed for this
        # board, or None when it succeeded or skipped benignly (paused,
        # silence, unchanged content, no active page). Lets API endpoints
        # report real send failures instead of silently claiming success
        # (issue #1791).
        self.last_send_error: str | None = None

        # Board-state read cache (populated by the poll thread / adaptive
        # refresh). The one poll thread reads every readable hardware board,
        # each at its own cadence (see ``_board_poll_loop``).
        self.polled_characters: list[list[int]] | None = None
        self.polled_at: float | None = None
        # When the poll thread last read this board (``time.monotonic()``),
        # the clock its per-board cadence runs on. Separate from
        # ``polled_at``: a post-send refresh read must not push the next poll
        # back, or two consecutive polls — what external-write detection
        # needs — drift apart.
        self.poll_attempted_at: float | None = None
        self.device_poll_attempted_at: float | None = None

        # The last frame the poll CONFIRMED another writer put on this board,
        # and when (``time.time()``) — issue #1945. Set in the same branch
        # that raises ``showing_out_of_band``, but it is the one drift field
        # the engine's own sends must NOT clear: it exists so the web UI can
        # still offer "Save as page" after FiestaBoard has painted its page
        # back. Replaced by a newer confirmed external write; cleared only by
        # DELETE /board/external-frame (which a successful Restore calls).
        # Read it through ``DisplayService.external_frame``, which applies
        # ``EXTERNAL_FRAME_TTL_SECONDS``.
        self.external_frame: tuple[list[list[int]], float] | None = None

        # When (``time.time()``) a device that cannot read back reported that
        # another client wrote it (``DevicePoll.overwritten``, #2354), until
        # FiestaBoard writes the board again. There is no frame to keep — the
        # device cannot say what it shows — so this is the out-of-sync signal
        # the web banner shows for it.
        self.overwritten_at: float | None = None

        # Adaptive post-send refresh thread + its cancel event.
        self.refresh_thread: threading.Thread | None = None
        self.refresh_cancel: threading.Event | None = None

        # Per-board send worker (issue #1755): the engine tick enqueues the
        # finished send here instead of calling ``client.render`` inline, so
        # one board's long transition never stalls the other boards or the
        # run loop. Created lazily on the first send; stopped when the
        # runtime is dropped or replaced by ``_build_board_clients``.
        self.send_worker: BoardSendWorker | None = None

        # Collection cadence gate for the run loop: monotonic-ish epoch time
        # of the next collection-boundary check for this board. 0.0 means
        # "check immediately".
        self.next_collection_check: float = 0.0
        # CollectionService.generation when this board's deadline was last
        # checked against the collections, so an edit re-reads the cadence.
        self.collection_generation: int | None = None
        self.last_refresh_at: float | None = None

        # Render short-circuit memo (issue #1883): the triple
        # ``(render fingerprint, rendered content, page id)`` from the last
        # render whose result reached — or was found already equal to — the
        # dedupe cache above.
        #
        # It is deliberately a SINGLE tuple carrying its own validity proof
        # rather than a standalone fingerprint field. Before the memo is
        # trusted, ``_drive_board_pass`` re-checks that its content/page-id
        # halves still equal ``last_active_page_content`` /
        # ``last_active_page_id``. So every existing site that clears or
        # overwrites the dedupe cache — invalidate_board_content(), the
        # silence dispatch, the blank-board send, an out-of-band write, a
        # throttled send — invalidates this memo for free, and a future one
        # cannot forget to.
        self.last_render: tuple[str, str, str] | None = None
        self.native_playlist: NativePlaylist | None = None
        self.native_selection: NativePageSelection | None = None
        # Intended native target, including attempts that failed before any
        # playlist was installed. Those must report unknown, not clock state.
        self.native_reference_id: str | None = None

    def content_delivered(self) -> None:
        """FiestaBoard just wrote this board: neither out-of-band content
        (#1831) nor another app's (#2354) is on it any more."""
        self.showing_out_of_band = False
        self.adopt_pending = None
        self.overwritten_at = None
        self.native_playlist = None
        self.native_selection = None
        self.native_reference_id = None

    @property
    def client(self) -> OutputDriver | None:
        """The board's driver. Assigning one binds it to this board's runtime."""
        return self._client

    @client.setter
    def client(self, client: OutputDriver | None) -> None:
        self._client = client
        # Every real driver binds (OutputPluginDriver). Hand-rolled test
        # doubles that predate the runtime have no lock or token to bind and
        # keep working as they did, so the hook is optional here.
        bind = getattr(client, "set_output_runtime", None)
        if bind is not None:
            bind(self.output)


def _driver_runs(driver):
    """The page-override check for sends through *driver* (its own rule)."""
    from .outputs.transitions import driver_runs_strategy

    return lambda strategy: driver_runs_strategy(driver, strategy)


def schedule_defer_active(rt: BoardRuntime, now, board_id, *, update_state: bool = True) -> bool:
    """Whether this board should hold its manual page instead of following the schedule.

    Turning schedule mode back on normally repaints the board at once: the
    active page is re-resolved from the clock on every pass, so the board
    jumps to whichever window is current. With the board's ``schedule_defer_on_reenable``
    on, the re-enable instead records the schedule entry winning right then,
    and the board keeps showing its manual page until a *different* entry
    wins -- the next scheduled time it would have changed anyway.

    Schedule gaps count as a window of their own (``_SCHEDULE_GAP_KEY``), so
    the toggle never repaints the board on its own.

    Cadence lookups use ``update_state=False``: only a source-resolving
    engine pass may consume the re-enable edge or end a deferral. An
    override can own the display across several schedule windows.
    """
    settings_service = get_settings_service()
    arming = rt.last_schedule_enabled is False and rt.schedule_defer_key is None
    if arming:
        if not settings_service.get_schedule_settings(board_id=board_id).defer_on_reenable:
            return False
    elif rt.schedule_defer_key is None:
        return False

    entry = get_schedule_service().get_active_schedule_entry(now.time(), now.strftime("%A").lower(), board_id=board_id)
    key = entry.id if entry is not None else _SCHEDULE_GAP_KEY

    if arming:
        if update_state:
            rt.schedule_defer_key = key
            logger.info(
                "Board %s: schedule re-enabled - holding the current page until its next window",
                board_id or "(default)",
            )
        return True

    if rt.schedule_defer_key == key:
        return True

    if update_state:
        rt.schedule_defer_key = None
        logger.info(
            "Board %s: schedule reached its next window - following the schedule again",
            board_id or "(default)",
        )
    return False


def _schedule_or_manual_ref(board_id, rt: BoardRuntime | None) -> tuple[str | None, str]:
    """The engine's schedule-vs-manual decision for *board_id*, read-only.

    Schedule Mode on: the schedule's page (its gap page in a gap), unless a
    re-enable deferral is holding the manual page. Off: the manual pin. A
    deferral is only known to a live runtime, so *rt* ``None`` never defers.
    """
    settings_service = get_settings_service()
    if settings_service.is_schedule_enabled(board_id=board_id):
        from .time_service import get_time_service

        now = get_time_service().get_current_time()
        if rt is not None and schedule_defer_active(rt, now, board_id, update_state=False):
            ref = settings_service.get_active_page_id(board_id=board_id)
            return ref, "manual" if ref else "none"
        ref = get_schedule_service().get_active_page_id(now.time(), now.strftime("%A").lower(), board_id=board_id)
        return ref, "schedule" if ref else "none"
    ref = settings_service.get_active_page_id(board_id=board_id)
    return ref, "manual" if ref else "none"


def resolve_board_ref(board_id, rt: BoardRuntime | None = None) -> tuple[str | None, str]:
    """``(page or collection ref, source)`` the engine's pass would show on
    *board_id* now — the same decisions as :meth:`DisplayService._drive_board_pass`,
    with nothing consumed or armed.

    ``source`` is ``"override"`` (a live temporary override: its page, or
    ``None`` for one-off inline content), ``"schedule"``, ``"manual"`` (the
    pin, with Schedule Mode off or deferred) or ``"none"``. Plugin triggers
    are not predicted, and quiet hours do not change the ref: the engine
    holds the board during them but the page it returns to is this one.
    """
    override = get_settings_service().get_temporary_override(board_id)
    if override is not None:
        return (None if override.is_inline else override.page_id), "override"
    return _schedule_or_manual_ref(board_id, rt)


class DisplayService:
    """Main service for displaying information on the board."""

    # Runtime key for the primary board when no board id is available
    # (tests that set ``vb_client`` directly without a boards list).
    _PRIMARY_FALLBACK_KEY = PRIMARY_RUNTIME_KEY

    def __init__(self):
        """Initialize the display service."""
        self.running = True
        # initialize() said "no display configured yet" (said once per wait).
        self._announced_waiting = False
        # Set by :meth:`wake` (an active-page change): the run loop's next 1 s
        # step runs an engine pass instead of waiting for the poll tick.
        self._wake = threading.Event()
        # One runtime per configured board (keyed by board id). All per-board
        # display state lives on the runtime; ``self.vb_client`` and the
        # ``self._last_*`` / ``self._polled_*`` attributes are back-compat
        # properties aliasing the PRIMARY board's runtime so untouched callers
        # (api_server.py, mqtt/commands.py) and existing tests keep working.
        self.runtimes: dict[str, BoardRuntime] = {}
        self._primary_board_id = None

        # Why each configured board failed to get a client, keyed by board id
        # (issue #1749). Rebuilt on every ``_build_board_clients`` pass so a
        # fixed board clears its entry. Surfaced per board on ``GET /status``
        # so a skipped board is visible in the UI instead of only in the log.
        self.board_init_errors: dict[str, str] = {}

        # board_id -> silence-active, as of the last run()-loop boundary check
        # (issue #1788). Empty until the first check; see _silence_baseline for
        # what a board that is not in it yet compares against.
        self._last_silence_snapshot: dict[str, bool] = {}

        # Board state polling (background thread reads actual board state).
        self._poll_thread: threading.Thread | None = None

        # Guards every copy-and-replace of ``self.runtimes`` /
        # ``board_init_errors``: the rebuild path (API threads) and the poll
        # thread's failed-board recovery pass (#1827) both perform
        # read-modify-write swaps, and without a common critical section one
        # side's update could be lost. Readers (the tick thread, /status) stay
        # lock-free: the dicts are only ever replaced atomically, never
        # mutated in place while shared.
        self._runtimes_lock = threading.RLock()

        # Per-board retry schedule for boards stuck in ``board_init_errors``
        # (#1827): board_id -> {"backoff": current delay s, "next_attempt":
        # time.monotonic() deadline}. Seeded by the poll thread's first
        # recovery pass after a failure; cleared wholesale on every
        # ``_build_board_clients`` (a full rebuild restarts the schedule).
        self._board_retry_state: dict[str, dict[str, float]] = {}

        # Per-thread capture of send failures for the pass currently running
        # on THIS thread. ``rt.last_send_error`` is shared state that the
        # engine thread rewrites on its own cadence, so an API endpoint that
        # read it after ``check_and_send_*`` returned could see the engine's
        # value instead of its own (issue #1791). The ``*_with_status``
        # wrappers below read this instead, so a caller only ever sees the
        # failures its own call produced.
        self._send_capture = threading.local()

        # Serializes send-worker lookup/creation (#1867 review): without it,
        # two first-send threads could each create a worker for one runtime.
        self._workers_lock = threading.Lock()

        # Per-thread snapshot of one board's in-flight send keys, taken once
        # at the top of the pass currently running on THIS thread. See
        # ``_pass_in_flight_keys`` for why the snapshot (rather than a live
        # read at each guard) is what makes the dedupe race-free.
        self._pass_in_flight = threading.local()

    # ------------------------------------------------------------------ #
    # Primary-runtime resolution + back-compat property shims
    # ------------------------------------------------------------------ #

    def _primary_runtime(self) -> BoardRuntime | None:
        """Return the primary board's runtime, or None if none exists yet."""
        if self._primary_board_id is None:
            return None
        return self.runtimes.get(self._primary_board_id)

    def _resolve_primary_key(self):
        """Best-effort key for the primary runtime.

        Prefers the already-established primary id, then the settings SSOT
        (``get_primary_board_id``), then a stable sentinel so setting
        ``vb_client`` always has somewhere to live.
        """
        if self._primary_board_id is not None:
            return self._primary_board_id
        try:
            bid = get_settings_service().get_primary_board_id()
        except Exception:
            bid = None
        return bid if bid else self._PRIMARY_FALLBACK_KEY

    def _ensure_primary_runtime(self) -> BoardRuntime:
        """Return the primary runtime, creating an empty one if needed.

        The placeholder insert runs under ``_runtimes_lock`` with a
        double-checked read (#1870 review): unlocked, the insert raced the
        recovery pass's copy-swap of ``self.runtimes`` — the placeholder
        could land in the pre-swap dict (and be lost), or land after the
        swap and clobber the freshly recovered runtime whose init error was
        already cleared, silently re-stranding the board. The common case
        (runtime already exists) stays lock-free.
        """
        rt = self._primary_runtime()
        if rt is None:
            key = self._resolve_primary_key()
            rt = self.runtimes.get(key)  # unlocked fast path
            if rt is None:
                with self._runtimes_lock:
                    rt = self.runtimes.get(key)  # double-check under the lock
                    if rt is None:
                        rt = BoardRuntime(client=None, board_id=key)
                        self.runtimes[key] = rt
            self._primary_board_id = key
        return rt

    @property
    def vb_client(self) -> OutputDriver | None:
        """The primary board's client (kept for single-board code paths)."""
        rt = self._primary_runtime()
        return rt.client if rt is not None else None

    @vb_client.setter
    def vb_client(self, client: OutputDriver | None) -> None:
        key = self._resolve_primary_key()
        self._primary_board_id = key
        rt = self.runtimes.get(key)
        if rt is None:
            self.runtimes[key] = BoardRuntime(client=client, board_id=key)
        else:
            rt.client = client

    @property
    def board_clients(self) -> dict:
        """Read-only view {board_id -> client} for callers that iterate boards."""
        return {bid: rt.client for bid, rt in self.runtimes.items() if rt.client is not None}

    def get_board_client(self, board_id) -> OutputDriver | None:
        """Return the client for a board id, or None. Seam for per-board send routing (#1244)."""
        rt = self.runtimes.get(board_id)
        return rt.client if rt is not None else None

    # Issue-#1243 wording alias for the same seam.
    get_client = get_board_client

    def get_runtime(self, board_id) -> BoardRuntime | None:
        """Return the runtime for a board id, or None."""
        return self.runtimes.get(board_id)

    def runtime_for(self, board_id: str | None) -> BoardRuntime | None:
        """The board's LIVE runtime, or None; ``None`` means the primary board.

        This is the door every route, executor and integration uses to write
        to or read from a saved board: the runtime the engine sends through,
        whose driver was built by the runtime factory
        (``src/outputs/factory.py``) and is bound to the board's
        ``OutputRuntime`` — one send lock, cancel token, frame cache and send
        floor for all of the board's traffic. Nothing builds a driver for a
        saved board anywhere else; only unsaved connection details get a
        draft driver (``draft_driver``).

        The id's own runtime wins. The settings primary's id falls back to
        the primary runtime only when nothing is keyed under that id —
        legacy installs key it under the fallback sentinel (#1874 review) —
        so a window in which the settings primary and ``_primary_board_id``
        disagree (a board deleted, a rebuild in flight) never serves one
        board's content under another board's id. A settings failure
        propagates: it is the caller's error to report, not a reason to
        guess.
        """
        if board_id is None:
            return self._primary_runtime()
        rt = self.runtimes.get(board_id)
        if rt is not None:
            return rt
        if board_id == get_settings_service().get_primary_board_id():
            return self._primary_runtime()
        return None

    def external_frame(self, board_id: str | None = None) -> tuple[list[list[int]], float] | None:
        """The last confirmed external frame on *board_id*, and when it was confirmed.

        ``None`` means the primary board. Returns None when the board has no
        runtime, holds no frame, or holds one older than
        ``EXTERNAL_FRAME_TTL_SECONDS`` — which is dropped then, not kept
        around (issue #1945). Routes read the frame here, never off the
        runtime field.
        """
        rt = self.runtime_for(board_id)
        if rt is None:
            return None
        held = rt.external_frame
        if held is None:
            return None
        if time.time() - held[1] > EXTERNAL_FRAME_TTL_SECONDS:
            rt.external_frame = None
            return None
        return held

    def overwritten_at(self, board_id: str | None = None) -> float | None:
        """When a device without read-back reported another client wrote it (#2354).

        ``None`` means the primary board. None when the board has no runtime
        or FiestaBoard has written it since.
        """
        rt = self.runtime_for(board_id)
        return rt.overwritten_at if rt is not None else None

    def get_last_send_error(self, board_id=None) -> str | None:
        """Failure reason for a board's most recent active-page send attempt.

        None means the last ``check_and_send_for_board`` pass either sent
        successfully or skipped benignly (paused, silence, unchanged content,
        no active page). ``board_id`` omitted → the primary board.

        This is shared state the engine thread also writes; callers that need
        the reason for *their own* send should use the ``*_with_status``
        wrappers instead of reading this after the fact.
        """
        rt = self.runtimes.get(board_id) if board_id is not None else self._primary_runtime()
        return rt.last_send_error if rt is not None else None

    def is_showing_out_of_band(self, board_id=None) -> bool:
        """True while a board shows out-of-band content (issue #1831).

        Out-of-band content is a manual write that bypassed the display loop
        (MQTT send_message/blank_board, POST /send-message, /debug/* writes)
        and deliberately persists (issue #1794). ``board_id`` omitted → the
        primary board.
        """
        rt = self.runtimes.get(board_id) if board_id is not None else self._primary_runtime()
        return rt.showing_out_of_band if rt is not None else False

    def mark_showing_out_of_band(self, board_id=None) -> None:
        """Record that a board now shows out-of-band content (issue #1831).

        Called by the out-of-band write paths after a successful board write.
        ``board_id`` omitted → the primary board. The flag is cleared when
        ``check_and_send_for_board`` next delivers real content to the board.

        A manual write also ends the board's timed override: the board no
        longer shows the override's content, so leaving the override stored
        would let the next tick paint the old timed page back over the write
        and keep reporting it as the board's source. A timed write arms its
        own new override after this returns.
        """
        if board_id is None:
            rt = self._ensure_primary_runtime()
            rt.showing_out_of_band = True
            rt.overwritten_at = None  # FiestaBoard's write replaced the other app's
            self._end_override_for_manual_write(None, rt)
            return
        rt = self.runtimes.get(board_id)
        if rt is None:
            # Legacy installs may key the primary runtime under the fallback
            # sentinel rather than its settings board id (mirrors
            # invalidate_board_content).
            try:
                primary_id = get_settings_service().get_primary_board_id()
            except Exception:
                primary_id = None
            if board_id == primary_id:
                rt = self._primary_runtime()
        if rt is not None:
            rt.showing_out_of_band = True
            rt.overwritten_at = None  # FiestaBoard's write replaced the other app's
            self._end_override_for_manual_write(board_id, rt)

    def _end_override_for_manual_write(self, board_id, rt: BoardRuntime) -> None:
        """Clear *board_id*'s temporary override after a manual write replaced it.

        No revert is applied: the manual content is what the board should show
        now. The runtime records what the board resolves to without the
        override (see ``BoardRuntime.adopt_pending``) so ending the override
        does not repaint the schedule's page over the write either. Best
        effort: bookkeeping must never fail the write that triggered it.
        """
        try:
            settings_service = get_settings_service()
            # One critical section under the settings lock (settings, then the
            # schedule store, the content_owners order): every engine pass
            # consumes the override under this lock, so none can see the
            # override gone without the adoption recorded and paint over the
            # write in between.
            lock = getattr(settings_service, "lock", None)
            with lock if hasattr(lock, "__enter__") else nullcontext():
                if settings_service.end_live_temporary_override(board_id) is not True:
                    return
                ref, _source = resolve_board_ref(board_id if board_id is not None else rt.board_id, rt)
                rt.adopt_pending = PendingAdoption(ref)
        except Exception as exc:
            logger.warning("Ending the temporary override after a manual write failed: %s", exc)

    @staticmethod
    def _claim_adoption(rt: BoardRuntime, snapshot: PendingAdoption | None, *, wait: bool):
        """This pass's answer to ``rt.adopt_pending``.

        ``None``: nothing to adopt, carry on normally. ``_SUPERSEDED``: a
        manual write ended the override after this engine tick began (it may
        have consumed the override), so its content is stale; it must not
        send, and the adoption is left for the next pass. Otherwise the
        :class:`PendingAdoption`, consumed: the caller adopts only if its ref
        is what this pass resolved to.

        Only an engine tick (``wait=False``) adopts. A ``wait=True`` pass is an
        explicit user action (Refresh, choosing a page), which repaints as it
        always has, so it drops the pending adoption.
        """
        pending = rt.adopt_pending
        if pending is None:
            return None
        if pending is not snapshot:
            return None if wait else _SUPERSEDED
        rt.adopt_pending = None
        if wait or not rt.showing_out_of_band:
            return None
        return pending

    def _record_send_error(self, rt: BoardRuntime, board_id, message: str) -> None:
        """Record a send failure on the runtime and in this thread's capture."""
        self._record_send_error_to(rt, board_id, message, self._error_sink())

    def _record_send_error_to(self, rt: BoardRuntime, board_id, message: str, sink: list | None) -> None:
        """Record a send failure on the runtime and into an explicit capture list.

        Post-send bookkeeping runs on the board's send-worker thread (#1755),
        where the thread-local capture belongs to the worker, not to the
        caller whose pass produced the failure. Send paths therefore snapshot
        the calling thread's capture list (``_error_sink``) when they build
        the completion callback and pass it here explicitly.

        The calling THREAD's own active capture (when distinct from ``sink``)
        is mirrored too: ``_dispatch_send`` runs each job under a job-scoped
        capture on the worker thread, which is how a job learns the failure
        reason its bookkeeping recorded so it can hand that reason to the
        waiters of jobs it superseded (#1867 review).
        """
        rt.last_send_error = message
        if sink is not None:
            sink.append((board_id, message))
        local = self._error_sink()
        if local is not None and local is not sink:
            local.append((board_id, message))

    def _error_sink(self) -> list | None:
        """The calling thread's active send-error capture list, if any."""
        return getattr(self._send_capture, "errors", None)

    @contextmanager
    def _capture_send_errors(self):
        """Collect send failures recorded on this thread for the enclosed pass.

        Nesting is a no-op for the inner block: the outermost capture owns the
        list so ``check_and_send_active_page_with_status`` still sees failures
        raised while driving secondary boards.
        """
        if getattr(self._send_capture, "errors", None) is not None:
            yield None
            return
        errors: list[tuple] = []
        self._send_capture.errors = errors
        try:
            yield errors
        finally:
            self._send_capture.errors = None

    def check_and_send_for_board_with_status(
        self, board_id, rt: BoardRuntime, *, is_primary: bool, board: dict | None = None
    ) -> tuple[bool, str | None]:
        """``check_and_send_for_board`` plus the reason THIS call failed.

        Reading ``rt.last_send_error`` after the call returns races the engine
        thread, which can clear or overwrite it in between and so produce a
        false success or a spurious 500 (issue #1791).
        """
        with self._capture_send_errors() as errors:
            sent = self.check_and_send_for_board(board_id, rt, is_primary=is_primary, board=board)
            reason = errors[0][1] if errors else None
        return sent, reason

    def check_and_send_active_page_with_status(self) -> tuple[bool, str | None]:
        """``check_and_send_active_page`` plus the first failure across ALL boards.

        The pass drives the primary board and then every secondary; a failing
        secondary must not read as an unqualified success, so the reason is
        prefixed with the board id when it came from a non-primary board.
        """
        primary_id = self._get_first_board_id()
        with self._capture_send_errors() as errors:
            sent = self.check_and_send_active_page()
            reason = None
            if errors:
                failed_board_id, message = errors[0]
                reason = message if failed_board_id == primary_id else f"board {failed_board_id}: {message}"
        return sent, reason

    # ------------------------------------------------------------------ #
    # Per-board send workers (issue #1755)
    # ------------------------------------------------------------------ #

    def _worker_for(self, rt: BoardRuntime) -> BoardSendWorker | None:
        """The runtime's send worker, created (or replaced) on demand.

        Returns None for a STALE runtime — one no longer registered under its
        board id (#1867 review): a caller that resolved ``rt`` before a
        rebuild must not dispatch through it after the swap, or the send
        executes against the old client/credentials (and would resurrect the
        old runtime's stopped worker). Lookup/create runs under
        ``_workers_lock`` so two concurrent first sends share one worker.
        """
        with self._workers_lock:
            if self.runtimes.get(rt.board_id) is not rt:
                return None
            worker = rt.send_worker
            if worker is None or worker.stopped:
                worker = BoardSendWorker(str(rt.board_id))
                rt.send_worker = worker
            return worker

    @contextmanager
    def _pass_in_flight_keys(self, rt: BoardRuntime):
        """Snapshot one board's in-flight send keys for the whole pass.

        A fire-and-forget pass decides "does this frame still need sending?"
        from TWO pieces of state the send worker writes at two different
        moments: the dedupe caches (``last_active_page_content``,
        ``snoozing_message_sent``, ...) written by post-send bookkeeping, and
        the worker's in-flight key set, retired only after that bookkeeping
        has run. Reading them live, one after the other, TEARS — the worker
        can finish in the gap, leaving the pass with a stale cache AND an
        empty queue, so it enqueues the identical frame a second time and the
        board is written twice. That is the duplicate send CI caught in
        ``test_collection_rotation_time_mode``.

        Taking the key set ONCE, before the pass reads any dedupe state,
        removes the tear without a lock and without serializing anything: a
        key missing from the snapshot means the job was already retired at
        snapshot time, which means its bookkeeping had already been written,
        which means every dedupe read later in this pass sees the fresh
        value. A key present in the snapshot means "skip", exactly as a live
        read would have.

        Nesting restores the enclosing snapshot, so the silence dispatch
        calling into ``_send_silence_indicator`` keeps its own board's view.
        """
        worker = rt.send_worker
        previous = getattr(self._pass_in_flight, "keys", None)
        self._pass_in_flight.keys = worker.active_keys() if worker is not None else frozenset()
        try:
            yield
        finally:
            self._pass_in_flight.keys = previous

    def _send_in_flight(self, rt: BoardRuntime, key: tuple) -> bool:
        """True when this exact send was already queued or executing this pass.

        The engine's dedupe caches are updated by post-send bookkeeping,
        which now runs on the worker thread — so during a long transition the
        tick would re-enqueue the same frame every pass (and, worse, replay
        the transition when it lands). This is the in-flight half of the
        dedupe; only the engine's fire-and-forget passes consult it, so a
        user-initiated ``wait=True`` send still preempts and re-sends exactly
        as an inline ``render()`` call did.

        Inside a board pass the answer comes from that pass's snapshot (see
        ``_pass_in_flight_keys``); a direct caller outside one falls back to
        a live read.
        """
        snapshot = getattr(self._pass_in_flight, "keys", None)
        if snapshot is None:
            worker = rt.send_worker
            snapshot = worker.active_keys() if worker is not None else frozenset()
        return key in snapshot

    def wait_until_idle(self, timeout: float = 5.0, board_ids=None) -> bool:
        """Block (real time) until the boards' send queues are drained.

        ``board_ids`` limits the wait to those boards; ``None`` means every
        runtime. Returns False if any watched queue was still busy at the
        deadline. Useful for orderly shutdown and for deterministic tests.
        """
        ok = True
        for bid, rt in list(self.runtimes.items()):
            if board_ids is not None and bid not in board_ids:
                continue
            worker = rt.send_worker
            if worker is None:
                continue
            if not worker.wait_idle(timeout):
                ok = False
        return ok

    def _dispatch_send(
        self,
        rt: BoardRuntime,
        board_id,
        *,
        key: tuple,
        send,
        on_complete,
        wait: bool,
        sink: list | None,
    ) -> bool:
        """Queue one board send on the runtime's worker (issue #1755).

        ``send`` is a zero-arg closure performing the ``client.render`` call;
        ``on_complete(success, was_sent, exc)`` is the site's post-send
        bookkeeping, byte-for-byte the code that used to run inline after
        ``render`` returned, and yields the value the site used to return.

        ``wait=True`` (API/MQTT/``*_with_status``/direct callers — the
        default everywhere) blocks for the job's outcome, bounded by
        ``SEND_WAIT_TIMEOUT``, so those paths behave exactly as when the
        render was inline. ``wait=False`` is the engine tick's fire-and-forget
        mode: the tick returns immediately and one board's transition can no
        longer stall the fleet. A job replaced by a newer one (latest-wins)
        resolves its waiters with the replacement's outcome.

        Preemption stays immediate: a plain ``render()`` call signals the
        board's cancel token before taking the send lock, so the enqueue
        mirrors that here — otherwise an in-flight transition would only
        learn about the newer frame when the worker dequeued it.
        """
        rt.output.preempt()

        def run_job() -> bool:
            # Job-scoped capture (#1867 review): any failure the bookkeeping
            # below records lands in ``job_errors`` (via the thread-local
            # mirror in _record_send_error_to), so this job can carry the
            # reason to the waiters of any jobs it superseded — their
            # submitters captured different sinks than this job's.
            with self._capture_send_errors() as job_errors:
                exc = None
                success = was_sent = False
                try:
                    success, was_sent = send()
                except Exception as e:
                    exc = e
                # Runtime-epoch guard: a rebuild may have replaced this board's
                # runtime while the send was in flight. The stale runtime's
                # bookkeeping must not run (its caches are dead state, and
                # request_board_refresh would poke the new runtime).
                if self.runtimes.get(rt.board_id) is not rt:
                    logger.debug("Board %s: runtime replaced mid-send; dropping post-send bookkeeping", board_id)
                    return False
                shown_before = rt.last_active_page_id
                try:
                    ret = on_complete(success, was_sent, exc)
                except Exception as e:  # bookkeeping must never kill the worker
                    logger.error(f"Board {board_id}: post-send bookkeeping failed: {e}")
                    ret = False
            if job_errors:
                job.fail_reason = job_errors[0][1]
            if ret or rt.last_active_page_id != shown_before:
                # Something landed (a page, a silence indicator or page, a
                # trigger message, a blank board), or the engine learned which
                # page is up without writing: after a restart the driver can
                # find it already on the board. MQTT's current_page follows the
                # board, so push it now rather than at the next 30 s sync
                # (issue #2436). Lazy import: display_runtime imports main.
                from .display_runtime import _publish_mqtt_state_update

                _publish_mqtt_state_update()
            return ret

        worker = self._worker_for(rt)
        if worker is None:
            # Stale runtime (#1867 review): the board was rebuilt after the
            # caller resolved ``rt``. Refuse rather than send through the old
            # client/credentials; the current runtime's own pass delivers the
            # content. Bookkeeping goes to the caller's sink only — the stale
            # runtime's state is dead, but a with_status caller still needs
            # the reason.
            message = "Board runtime was replaced before the send could be queued; retry"
            rt.last_send_error = message
            if sink is not None:
                sink.append((board_id, message))
            logger.warning(f"Board {board_id}: {message}")
            return False

        settled = track_send_job(key)
        job = SendJob(key=key, run=run_job, sink=sink, board_id=board_id, on_settled=settled)
        try:
            worker.submit(job)
        except BaseException:
            job._finish(False, reason="Board send submission failed")
            raise
        if not wait:
            # Engine tick: the send is in motion; "content changed and is
            # being delivered" is this path's success signal. run() ignores
            # the value.
            return True
        if not job.wait(SEND_WAIT_TIMEOUT):
            message = f"Timed out after {SEND_WAIT_TIMEOUT:.0f}s waiting for the board send to finish"
            self._record_send_error_to(rt, board_id, message, sink)
            logger.error(f"Board {board_id}: {message}")
            return False
        return job.return_value

    def _send_exception_fallout(self, rt: BoardRuntime, board_id, exc: Exception, sink: list | None) -> bool:
        """The worker-side equivalent of ``check_and_send_for_board``'s except-clause.

        When the render ran inline, an exception escaped into that handler;
        off-thread it cannot, so completion callbacks funnel it here to keep
        the recorded reason and log line identical.
        """
        self._record_send_error_to(rt, board_id, str(exc) or exc.__class__.__name__, sink)
        logger.error(f"Error checking active page for board {board_id}: {exc}")
        return False

    # -- State shims aliasing the primary runtime (read + write). --------- #

    @property
    def _last_active_page_content(self):
        rt = self._primary_runtime()
        return rt.last_active_page_content if rt is not None else None

    @_last_active_page_content.setter
    def _last_active_page_content(self, value):
        self._ensure_primary_runtime().last_active_page_content = value

    @property
    def _last_active_page_id(self):
        rt = self._primary_runtime()
        return rt.last_active_page_id if rt is not None else None

    @_last_active_page_id.setter
    def _last_active_page_id(self, value):
        self._ensure_primary_runtime().last_active_page_id = value

    @property
    def _last_silence_mode_active(self) -> bool:
        rt = self._primary_runtime()
        return rt.last_silence_mode_active if rt is not None else False

    @_last_silence_mode_active.setter
    def _last_silence_mode_active(self, value):
        self._ensure_primary_runtime().last_silence_mode_active = value

    @property
    def _snoozing_message_sent(self) -> bool:
        rt = self._primary_runtime()
        return rt.snoozing_message_sent if rt is not None else False

    @_snoozing_message_sent.setter
    def _snoozing_message_sent(self, value):
        self._ensure_primary_runtime().snoozing_message_sent = value

    @property
    def _polled_characters(self):
        rt = self._primary_runtime()
        return rt.polled_characters if rt is not None else None

    @_polled_characters.setter
    def _polled_characters(self, value):
        self._ensure_primary_runtime().polled_characters = value

    @property
    def _polled_at(self):
        rt = self._primary_runtime()
        return rt.polled_at if rt is not None else None

    @_polled_at.setter
    def _polled_at(self, value):
        self._ensure_primary_runtime().polled_at = value

    @property
    def _refresh_thread(self):
        rt = self._primary_runtime()
        return rt.refresh_thread if rt is not None else None

    @_refresh_thread.setter
    def _refresh_thread(self, value):
        self._ensure_primary_runtime().refresh_thread = value

    # ------------------------------------------------------------------ #
    # Building / rebuilding runtimes
    # ------------------------------------------------------------------ #

    @staticmethod
    def _config_signature(board: dict) -> tuple:
        """Connection-config signature: unchanged => keep the existing runtime.

        Settings v4 (plan D8): what reaches a board is its ``output`` and
        ``output_config`` — a Vestaboard's connection, local-array tiles
        included (#1399), lives there — plus its content geometry. Hashed
        from the normalised board, so a stored dict and the same board
        re-saved through the API sign alike, and either shape (a settings-v3
        flat dict) signs as its v4 equivalent.
        """
        from src.devices import BoardInstance
        from src.outputs.board_profile import board_model_spec, board_profile
        from src.outputs.registry import output_registry, resolve_output_id

        instance = BoardInstance.from_dict(board)
        # The code that drives the board: an output updated in-app (or
        # reloaded) registers a new plugin class, so its boards are rebuilt
        # on it instead of running the instance built from the old one.
        definition = output_registry().get(resolve_output_id(board))
        return (
            definition.plugin_class if definition is not None else None,
            instance.device_type,
            instance.notes_wide,
            instance.notes_tall,
            # A panel re-fit (TV size change) only moves the grid: without
            # these the runtime keeps a client sized for the old grid.
            instance.grid_rows,
            instance.grid_cols,
            instance.output,
            json.dumps(instance.output_config, sort_keys=True, default=str),
            # The model/charset binds the driver's rich-cell capability.
            # A panel's style lives outside board settings, so connection
            # fields alone would retain its old split-flap driver.
            board_profile(board),
            # Pixel geometry can change while the character grid is equal.
            # Rebuild then so canvas placement and render dedupe reset too.
            json.dumps(board_model_spec(board), sort_keys=True, default=str),
        )

    def _build_board_clients(self, sync_cache: bool = True):
        """Build one runtime per configured board (settings.boards).

        Populates ``self.runtimes`` (board_id -> BoardRuntime for every board
        with a usable connection) and ``self._primary_board_id`` (the first
        board, kept for single-board code paths via the ``vb_client``
        property). Unchanged boards keep their existing runtime (and caches)
        so editing one board doesn't reset another's state.

        No credential pre-filter: each device type has its own credential
        field (local_api_key / cloud_key / note_array_token / per-tile local
        keys) and the runtime factory (``build_driver``) already returns None for a
        board without a usable connection. A pre-filter on local/cloud keys
        silently dropped note-array boards (issue #1243 item 3).

        Per-board failure isolation (issue #1749): each board's client build
        is independent, so one bad board — the primary included — is skipped
        with its reason recorded in ``self.board_init_errors`` while every
        other board still comes up. Board credentials are unified on
        settings.boards (issue #1760): the legacy config.json copy is never
        read here, so no client is ever built from stale credentials.

        Args:
            sync_cache: read the primary board's current message to seed the
                skip-unchanged cache. Startup wants this; reinitialization
                from an API request must NOT block on board I/O (an
                unreachable board would stall the request), so it skips it.
        """
        # Serialized with the poll thread's failed-board recovery pass
        # (#1827): both mutate ``self.runtimes``/``board_init_errors`` via
        # copy-and-replace, and interleaved rebuild/retry writes would lose
        # one side's update without a common critical section.
        with self._runtimes_lock:
            settings_service = get_settings_service()
            boards = settings_service.get_board_settings().boards or []

            new_runtimes: dict[str, BoardRuntime] = {}
            init_errors: dict[str, str] = {}
            for board in boards:
                if not isinstance(board, dict):
                    continue
                bid = board.get("id")
                if not bid:
                    continue
                sig = self._config_signature(board)
                existing = self.runtimes.get(bid)
                if existing is not None and existing.config_signature == sig and existing.client is not None:
                    # Unchanged connection: keep the runtime so its caches survive.
                    new_runtimes[bid] = existing
                    continue
                try:
                    client = build_driver(board)
                except Exception as e:
                    # One board's bad config must never abort the loop for the
                    # rest of the fleet (issue #1749).
                    init_errors[bid] = str(e) or e.__class__.__name__
                    logger.error(f"Board {bid}: could not build client ({e}) - skipping this board")
                    continue
                if client is None:
                    init_errors[bid] = UNCONFIGURED_BOARD_ERROR
                    logger.error(f"Board {bid}: {init_errors[bid]} - skipping this board")
                    continue
                self._attach_transition_runner(client)
                rt = BoardRuntime(client=client, board_id=bid, output_id=resolve_output_id(board))
                rt.config_signature = sig
                new_runtimes[bid] = rt

            # Runtimes not carried over are dead: stop their send workers so a
            # queued job for a removed/reconfigured board is failed rather than
            # delivered to a stale connection. Bounded join — a wedged send must
            # not stall a rebuild (the runtime-epoch guard in _dispatch_send
            # already keeps its late bookkeeping from touching live state).
            for old_id, old_rt in self.runtimes.items():
                if new_runtimes.get(old_id) is old_rt:
                    continue
                if old_rt.send_worker is not None:
                    old_rt.send_worker.stop(timeout=1.0)
                # An output plugin's instance ends with its runtime (close()).
                release_driver(old_rt.client)

            self.runtimes = new_runtimes
            self.board_init_errors = init_errors
            # Every failure recorded here is fresh (a full build re-attempted
            # every board), so the poll thread's recovery pass restarts each
            # failed board's backoff from the initial delay (#1827).
            self._board_retry_state.clear()

            primary_id = boards[0].get("id") if (boards and isinstance(boards[0], dict)) else None
            if primary_id and primary_id in new_runtimes:
                self._primary_board_id = primary_id
            elif new_runtimes:
                # The primary is misconfigured but other boards came up. Keep the
                # primary id pointing at the configured primary (its clientless
                # runtime is created lazily by ``_ensure_primary_runtime``) rather
                # than dropping into the legacy Config fallback, which would raise
                # on an install with no legacy credential and take every board
                # down with it (issue #1749).
                self._primary_board_id = primary_id
                logger.error(
                    f"Primary board {primary_id or '(unidentified)'} is unavailable "
                    f"({init_errors.get(primary_id, 'no usable connection')}); "
                    f"continuing with {len(new_runtimes)} other board(s)"
                )
            else:
                # No board produced a client. Board credentials are unified on
                # settings.boards (issue #1760): the legacy config.json copy is
                # never read here anymore, so a credential-less settings board
                # means the install is genuinely unconfigured — building a ghost
                # client from a stale config.json key silently drove the wrong
                # credentials (the #948/#1102 family).
                self._primary_board_id = primary_id
                logger.error("No board connection available: no configured board produced a client")

        if sync_cache:
            rt = self._primary_runtime()
            if rt is not None and rt.client is not None:
                try:
                    rt.client.read_current_message(sync_cache=True)
                except Exception as e:
                    logger.warning(f"Could not sync cache with board: {e}")

    @staticmethod
    def _attach_transition_runner(client: OutputDriver) -> None:
        """Attach the global transition runner so render("plugin:...") works.

        Imports are local so test scaffolding can build clients without
        pulling in the plugin registry.
        """
        try:
            from .plugins.registry import get_plugin_registry
            from .transitions import TransitionRunner

            registry = get_plugin_registry()
            runner = TransitionRunner(resolver=registry.get_transition_plugin)
            client.set_transition_runner(runner)
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning(f"Could not attach transition runner: {exc}")

    def rebuild_board_clients(self) -> bool:
        """Rebuild runtimes from current config (diff-based, keyed by board id).

        Builds from settings.boards (one runtime per board with a
        connection). Unchanged boards keep their
        runtime + caches; removed/disabled boards are pruned. Must be called
        after any boards-list mutation, otherwise sends keep targeting the old
        connections (issue: content delivered to a removed board).
        """
        logger.info("Rebuilding board clients with updated config...")
        try:
            # sync_cache=False: this runs inside API request handlers, and a
            # blocking read against an unreachable board would stall them.
            self._build_board_clients(sync_cache=False)
            rt = self._primary_runtime()
            if rt is not None and rt.client is not None:
                # Clear stale board-read state from the old config; the poll
                # thread repopulates it on its next iteration.
                rt.polled_characters = None
                rt.polled_at = None
            # Success means *some* board is drivable — a misconfigured primary
            # alongside healthy secondaries is still a usable rebuild (#1749).
            if not self.board_clients:
                return False
            logger.info(f"Board clients rebuilt successfully ({len(self.runtimes)} runtime(s))")
            return True
        except Exception as e:
            logger.error(f"Failed to rebuild board clients: {e}")
            return False

    # Back-compat alias: external callers + tests use this name.
    reinitialize_board_client = rebuild_board_clients

    def invalidate_board_content(self, board_id: str) -> None:
        """Force the next update cycle to re-send this board's content.

        Clears the board's runtime content dedupe and its client's character
        cache. Used after an out-of-band write to the physical board — e.g.
        the local-array identify flash (#1399) — so the real frame is
        restored on the next poll cycle even though the rendered page
        content hasn't changed.
        """
        rt = self.runtimes.get(board_id)
        if rt is None:
            # Legacy installs may key the primary runtime under the fallback
            # sentinel rather than its settings board id.
            try:
                primary_id = get_settings_service().get_primary_board_id()
            except Exception:
                primary_id = None
            if board_id == primary_id:
                rt = self._primary_runtime()
        if rt is None:
            return
        rt.last_active_page_content = None
        rt.last_active_page_id = None
        rt.adopt_pending = None
        rt.native_playlist = None
        rt.native_selection = None
        if rt.client is not None:
            rt.client.clear_cache()

    def invalidate_all_board_content(self) -> None:
        """Invalidate every board's dedupe + client caches (issue #1794).

        Used by force-refresh paths (e.g. the MQTT "Refresh Display" button)
        so the next check-and-send cycle unconditionally re-sends each
        board's content instead of skipping at the content-dedupe guard.
        """
        for board_id in list(self.runtimes):
            self.invalidate_board_content(board_id)

    # ------------------------------------------------------------------ #
    # Board-state polling (every readable hardware board; state lives on
    # each board's runtime)
    # ------------------------------------------------------------------ #

    def _get_board_read_interval(self) -> int:
        """Return the PRIMARY board's board-state read interval in seconds.

        The primary driver declares what a read-back costs
        (``read_back.cost``): a ``network`` read polls at the user's cloud
        interval, anything else at the local one. Every other board follows
        the same rule for its own driver (``_board_read_interval_for``).
        """
        polling = get_settings_service().get_polling_settings()
        return _board_read_interval_for(self.vb_client, polling)

    def _board_poll_tick(self, primary_interval: float) -> float:
        """How long the poll loop sleeps between passes.

        A fast tick notices live settings changes; each board's read-back
        and device probes have their own cadence gates.
        """
        return min(1, primary_interval)

    def _board_poll_loop(self) -> None:
        """Background thread: periodically read every readable board's state and cache it.

        ONE thread reads the boards sequentially, primary first (a thread per
        board would break the single-threaded send invariant the note-array
        >=15s throttle relies on); each board is read at its own cadence
        (``_poll_all_boards_once``). Each board's cache lives on its runtime.

        This thread also hosts the failed-board recovery pass (#1827):
        ``initialize()`` is already idempotent w.r.t. this thread, so
        piggybacking the low-frequency retry here avoids a second background
        thread. The pass is a cheap no-op while ``board_init_errors`` is
        empty.
        """
        while self.running:
            interval = self._get_board_read_interval()
            try:
                self._retry_failed_board_inits()
            except Exception as e:  # a retry bug must never kill board polling
                logger.error(f"Failed-board recovery pass crashed: {e}")
            try:
                self._poll_output_devices()
            except Exception as e:  # nor must an output device poll
                logger.error(f"Output device poll crashed: {e}")
            try:
                self._poll_all_boards_once()
            except Exception as e:
                logger.debug(f"Board state poll failed: {e}")
            time.sleep(self._board_poll_tick(interval))

    def _runtimes_in_poll_order(self) -> list[BoardRuntime]:
        """Every runtime, the primary first, then ``settings.boards`` order."""
        runtimes = self.runtimes
        ordered: list[BoardRuntime] = []
        primary = self._primary_runtime()
        if primary is not None:
            ordered.append(primary)
        try:
            boards = get_settings_service().get_board_settings().boards or []
        except Exception:
            boards = []
        for board in boards:
            board_id = board.get("id") if isinstance(board, dict) else getattr(board, "id", None)
            rt = runtimes.get(board_id) if board_id is not None else None
            if rt is not None and all(rt is not seen for seen in ordered):
                ordered.append(rt)
        for rt in runtimes.values():
            if all(rt is not seen for seen in ordered):
                ordered.append(rt)
        return ordered

    def _poll_all_boards_once(self) -> None:
        """One poll pass: read each readable board whose own interval has passed.

        A board is read when the poll has not read it yet, or when its
        interval (``_board_read_interval_for`` its driver) has passed since
        the poll last read it — so a cloud board is read every
        ``board_read_interval_cloud`` even though the loop ticks at the local
        interval. ``POLL_CADENCE_SLACK_SECONDS`` absorbs the tick's own
        scheduling jitter, so a board due every tick is read every tick.
        One board's failure never skips the rest.
        """
        settings = get_settings_service()
        now = time.monotonic()
        for rt in self._runtimes_in_poll_order():
            last = rt.poll_attempted_at
            try:
                polling = settings.get_polling_settings(board_id=rt.board_id)
            except ValueError:
                continue  # settings removal can precede runtime teardown
            if last is not None:
                interval = _board_read_interval_for(rt.client, polling)
                if now - last + POLL_CADENCE_SLACK_SECONDS < interval:
                    continue
            try:
                self._poll_board_state_once(rt)
            except Exception as e:
                logger.debug("Board %s: state poll failed: %s", rt.board_id, e)

    def _poll_board_state_once(self, rt: BoardRuntime | None = None) -> None:
        """Read one board once (the primary when *rt* is omitted), cache the
        result, and detect external writes (issue #1946).

        Skipped, without a read: a board with no client, a virtual
        (FiestaPanel) board — it always shows what FiestaBoard sent — a
        driver whose read-back is unsupported, and a paused board.

        A fresh read that differs from what this process last wrote means
        someone else wrote the board (Vestaboard app, direct API call), so
        the runtime is marked out-of-band and MQTT/HA stops reporting the
        stale active page.

        The judgement is the board's ``OutputRuntime.observe_read``: TWO
        consecutive mismatching polls against the same, unchanged dedupe
        cache before flagging, because a single mismatch can be our own send
        still propagating (the lag request_board_refresh absorbs). Lag
        resolves well before the next poll (30s local / 3min cloud); a
        genuine external write persists.

        The poll never clears the flag — a matching read only proves the
        board shows our last write, which may itself be a manual
        out-of-band message (issue #1831); the engine's own page sends
        clear it.
        """
        primary = self._primary_runtime()
        if rt is None:
            rt = primary
        if rt is None or rt.client is None:
            return
        client = rt.client
        # Strict ``is True`` / ``is False`` (this file's convention): a Mock
        # client's auto-attributes never count.
        if getattr(client, "is_virtual", False) is True:
            return
        if getattr(getattr(client, "read_back", None), "supported", True) is False:
            return
        # A paused board is hands-off (issue #970) and may be unplugged:
        # reading it would only wait on the network and fail every cycle.
        # Strict ``is True`` — a Mock settings service never counts as paused.
        # The primary is asked by its settings id: its runtime may be keyed
        # under the legacy sentinel.
        settings = get_settings_service()
        board_id = settings.get_primary_board_id() if rt is primary else rt.board_id
        if settings.is_paused(board_id=board_id) is True:
            return
        rt.poll_attempted_at = time.monotonic()
        chars, external_write = rt.output.observe_read(client.read_current_message)
        if not chars:
            return
        rt.polled_characters = chars
        rt.polled_at = time.time()
        logger.debug("Board state poll succeeded")
        if external_write:
            rt.showing_out_of_band = True
            # Remember what the other app wrote (issue #1945): a copy, so the
            # poll cache moving on never edits the frame on offer. The judge
            # re-confirms a write that stays up every other poll; that is the
            # same write, so it keeps the time it was first confirmed.
            held = rt.external_frame
            if held is None or held[0] != chars:
                rt.external_frame = ([row[:] for row in chars], time.time())
            logger.info("Board %s: content changed externally; marking out-of-band", rt.board_id)
            self._restore_after_overwrite(rt, board_id, settings)

    def _poll_output_devices(self) -> None:
        """Ask every board's output whether its device restarted or moved.

        A device that cannot read back what it shows (a Divoom Pixoo) loses
        FiestaBoard's frame when it reboots and falls back to its own face,
        while both dedupe layers still believe the page is up — so an
        unchanged page is never sent again. An output that can tell it
        restarted says so (``poll_device``) and the board's content is
        re-sent on the next pass. One that found its device at a new address
        (DHCP) reports the new settings, which are saved: a moved device is
        a restart too, since what it shows is unknown.

        Every board, not only the primary; never a paused board (hands-off,
        maybe unplugged — the same rule as the read-back poll).
        A failure recovering one board must not skip the rest of the pass.
        """
        settings = get_settings_service()
        for key, rt in list(self.runtimes.items()):
            try:
                self._poll_output_device_once(key, rt, settings)
            except Exception:
                logger.exception("Board %s: output device recovery failed", rt.board_id or key)

    def _poll_output_device_once(self, key: str, rt: BoardRuntime, settings) -> None:
        """Poll and recover one board without owning the rest of the pass."""
        poll = getattr(rt.client, "poll_device", None)
        if not callable(poll):
            return
        board_id = rt.board_id or key
        if settings.is_paused(board_id=board_id) is True:
            return
        try:
            interval = settings.get_polling_settings(board_id=board_id).board_read_interval_local
        except ValueError:
            return  # settings removal can precede runtime teardown
        now = time.monotonic()
        if (
            rt.device_poll_attempted_at is not None
            and now - rt.device_poll_attempted_at + POLL_CADENCE_SLACK_SECONDS < interval
        ):
            return
        rt.device_poll_attempted_at = now
        news = poll()
        # A settings rebuild may retire this runtime while the device is polled.
        # Never publish an old connection's settings, recovery or native selection.
        if self.runtimes.get(key) is not rt:
            return
        if not isinstance(news, DevicePoll):
            return
        moved = bool(news.config)
        if moved:
            settings.update_board_output_config(board_id, news.config)
        if news.restarted or moved:
            logger.info(
                "Board %s: its device %s; re-sending the board's content",
                board_id,
                "moved to new settings" if moved else "restarted",
            )
            self.invalidate_board_content(key)
        elif news.overwritten is True:
            rt.showing_out_of_band = True
            if rt.overwritten_at is None:
                # The first report is the detection: a device may keep
                # reporting the same overwrite until core writes it again.
                rt.overwritten_at = time.time()
                logger.info("Board %s: another client wrote its device", board_id)
            self._restore_after_overwrite(rt, board_id, settings, key=key)
        elif isinstance(news.native_selection, NativePageSelection) and rt.native_playlist is not None:
            selected = news.native_selection.page_id
            members = {entry.page_id for entry in rt.native_playlist.entries}
            rt.native_selection = NativePageSelection(selected if selected in members else None)
            rt.last_active_page_id = rt.native_selection.page_id

    def displayed_page_id(self, board_id=None) -> str | None:
        """The last confirmed visible page, including hardware button selection.

        The configured reference remains in settings. A synchronized native
        playlist without selection feedback has no confirmed visible member.
        """
        rt = self.runtime_for(board_id) if board_id is not None else self._primary_runtime()
        if rt is None or rt.showing_out_of_band:
            return None
        return rt.last_active_page_id

    def native_rotation_active(self, board_id=None) -> bool:
        rt = self.runtime_for(board_id) if board_id is not None else self._primary_runtime()
        return rt is not None and rt.native_playlist is not None and not rt.showing_out_of_band

    def native_page_selection(self, reference_id, board_id=None) -> NativePageSelection | None:
        """None for a legacy reference, a selection wrapper for a native one."""
        # Feedback only exists for an initialized native runtime. Do not use
        # runtime_for's settings-backed legacy alias resolution here: optional
        # telemetry must not initialize settings for a missing board client.
        rt = self.runtimes.get(board_id) if board_id is not None else self._primary_runtime()
        if rt is None or getattr(rt, "native_reference_id", None) != reference_id or reference_id is None:
            return None
        selection = rt.native_selection
        return (
            selection
            if isinstance(selection, NativePageSelection) and not rt.showing_out_of_band
            else NativePageSelection(None)
        )

    def _restore_after_overwrite(self, rt: BoardRuntime, board_id, settings, *, key=None) -> None:
        """Put a board's content back after another app overwrote it (#2354).

        Forgets what the board was last sent, so the next pass writes it again
        — the same as the Restore button, on the engine's next tick. A board
        whose ``auto_restore`` is off is left showing the other app's content,
        for a display deliberately shared with one. Strict ``is False``: a
        Mock settings service never turns it off.
        """
        if settings.is_auto_restore(board_id=board_id) is False:
            logger.debug("Board %s: auto-restore is off; leaving the other app's content", board_id)
            return
        logger.info("Board %s: restoring its content over the other app's", board_id)
        self.invalidate_board_content(key if key is not None else board_id)

    def _retry_failed_board_inits(self) -> None:
        """Low-frequency recovery pass for boards stuck in ``board_init_errors`` (#1827).

        Runs on the board-poll thread. Re-attempts ONLY the failed boards —
        never a full ``rebuild_board_clients()``, so healthy boards' runtimes
        (and caches) are untouched — with per-board exponential backoff:
        first retry ``BOARD_RETRY_INITIAL_BACKOFF`` seconds after the
        failure, doubling per failed attempt to the
        ``BOARD_RETRY_MAX_BACKOFF`` cap.

        Log discipline: every attempt logs at debug; error-level lines are
        emitted only while the backoff step is still increasing (the first
        few attempts), so a permanently misconfigured board settles into one
        debug line per 15 minutes instead of an error per poll iteration.
        """
        if not self.board_init_errors and not self._board_retry_state:
            return
        now = time.monotonic()
        with self._runtimes_lock:
            # Boards no longer failed (fixed via rebuild, or removed) drop
            # their schedule; ``_build_board_clients`` also clears wholesale.
            for board_id in list(self._board_retry_state):
                if board_id not in self.board_init_errors:
                    del self._board_retry_state[board_id]
            for board_id in sorted(self.board_init_errors):
                state = self._board_retry_state.get(board_id)
                if state is None:
                    # First sighting of this failure: the failed build already
                    # logged at error, so just schedule the first retry.
                    self._board_retry_state[board_id] = {
                        "backoff": BOARD_RETRY_INITIAL_BACKOFF,
                        "next_attempt": now + BOARD_RETRY_INITIAL_BACKOFF,
                    }
                    continue
                if now < state["next_attempt"]:
                    continue
                self._attempt_board_init_recovery(board_id, state, now)

    def _attempt_board_init_recovery(self, board_id: str, state: dict[str, float], now: float) -> bool:
        """One retry for one failed board. Caller holds ``_runtimes_lock``.

        On success the new runtime is swapped in exactly the way
        ``_build_board_clients`` swaps: an atomic replace of ``self.runtimes``
        (copy, insert, reassign) so the tick thread — which reads the dict
        lock-free — sees either the old mapping or the new one, never a
        half-mutated dict; a replaced runtime's send worker (a clientless
        primary placeholder from ``_ensure_primary_runtime`` can hold one) is
        stopped with the same bounded join, and the runtime-epoch guard in
        ``_dispatch_send`` keeps any of its late bookkeeping off live state.
        Other boards' runtimes are never touched, so their in-flight sends
        proceed undisturbed.

        Returns True when the board recovered.
        """
        board = self._board_dict_for(board_id)
        if board is None:
            # The board is no longer configured; its failure record is stale.
            self.board_init_errors.pop(board_id, None)
            self._board_retry_state.pop(board_id, None)
            logger.debug("Board %s: no longer configured - dropping init-retry state", board_id)
            return False

        logger.debug("Board %s: retrying client init (current backoff %.0fs)", board_id, state["backoff"])
        error: str | None = None
        client = None
        try:
            client = build_driver(board)
        except Exception as e:
            error = str(e) or e.__class__.__name__
        if client is None and error is None:
            error = UNCONFIGURED_BOARD_ERROR

        if error is not None:
            self.board_init_errors[board_id] = error
            previous = state["backoff"]
            state["backoff"] = min(previous * 2, BOARD_RETRY_MAX_BACKOFF)
            state["next_attempt"] = now + state["backoff"]
            message = "Board %s: init retry failed (%s); next attempt in %.0fs"
            if state["backoff"] > previous:
                logger.error(message, board_id, error, state["backoff"])
            else:
                logger.debug(message, board_id, error, state["backoff"])
            return False

        self._attach_transition_runner(client)
        rt = BoardRuntime(client=client, board_id=board_id, output_id=resolve_output_id(board))
        rt.config_signature = self._config_signature(board)
        runtimes = dict(self.runtimes)
        old_rt = runtimes.get(board_id)
        runtimes[board_id] = rt
        self.runtimes = runtimes
        if old_rt is not None and old_rt.send_worker is not None:
            old_rt.send_worker.stop(timeout=1.0)
        if old_rt is not None:
            release_driver(old_rt.client)
        self.board_init_errors.pop(board_id, None)
        self._board_retry_state.pop(board_id, None)
        logger.info("Board %s: recovered - client initialized on retry; the board rejoins the fleet", board_id)
        return True

    def wake(self) -> None:
        """Run an engine pass on the run loop's next 1 s step, not at the next poll tick.

        Called when what a board should show changed (the active page was
        set): the engine catches every board up — and records what it shows —
        within a second, instead of up to a poll interval later. Thread-safe;
        a pass that finds nothing changed writes nothing (the frame cache).
        """
        self._wake.set()

    def take_wake(self) -> bool:
        """Whether :meth:`wake` was called since the last time this asked (and consume it)."""
        if self._wake.is_set():
            self._wake.clear()
            return True
        return False

    def request_board_refresh(
        self,
        board_id: str | None = None,
        initial_delay_seconds: float = 0.5,
        retry_interval_seconds: float = 1.0,
        max_total_seconds: float = 3.0,
    ) -> None:
        """Adaptively poll a board after a send so the cached state catches up
        quickly without waiting for the next full poll interval.

        ``board_id`` names the board just written; omitted means the primary.
        Every board's poll cache is read by the web UI's out-of-sync banner,
        so a board whose cache lags its own send would read as "changed by
        another app" until the next poll (issue #1945).

        Strategy: sleep ``initial_delay_seconds``, read the board. If the read
        matches what we just sent, update the cache and stop. Otherwise sleep
        ``retry_interval_seconds`` and try again, until ``max_total_seconds``
        elapses. The latest successful read is always cached.

        A subsequent call for the same board cancels its in-flight refresh so
        rapid sends don't stack up threads; other boards' refreshes are left
        alone.
        """
        rt = self.runtime_for(board_id)
        # Cancel any in-flight refresh from a prior send.
        if rt is not None and rt.refresh_cancel is not None:
            rt.refresh_cancel.set()

        if rt is None or rt.client is None:
            return

        client = rt.client
        # A virtual (pull-delivery) board has nothing to read back: what it
        # shows is its own memory, which the board-state reader serves
        # directly. Caching a copy here could only go stale.
        if getattr(client, "is_virtual", False) is True:
            return
        cancel = threading.Event()
        rt.refresh_cancel = cancel

        # Snapshot what we just sent so we can detect when the board has
        # caught up. May be None if no send has happened on this client yet.
        last_sent = rt.output.frames.characters
        expected = [row[:] for row in last_sent] if isinstance(last_sent, list) and last_sent else None

        def _do_refresh() -> None:
            start = time.monotonic()
            if cancel.wait(initial_delay_seconds):
                return
            while True:
                try:
                    chars = client.read_current_message()
                    if chars:
                        rt.polled_characters = chars
                        rt.polled_at = time.time()
                        if expected is not None and chars == expected:
                            logger.debug("Post-send refresh: board state matches sent content")
                            return
                except Exception as e:
                    logger.debug(f"Post-send board state refresh failed: {e}")

                elapsed = time.monotonic() - start
                if elapsed >= max_total_seconds:
                    return
                wait_secs = min(retry_interval_seconds, max_total_seconds - elapsed)
                if cancel.wait(wait_secs):
                    return

        thread = threading.Thread(target=_do_refresh, daemon=True)
        rt.refresh_thread = thread
        thread.start()

    @property
    def awaiting_first_board(self) -> bool:
        """True while no board is set up yet (a fresh install: settings.boards
        is empty, or holds only the empty placeholder board it seeds)."""
        from .devices import board_is_set_up

        try:
            boards = get_settings_service().get_board_settings().boards or []
        except Exception:
            return False
        return not any(board_is_set_up(board) for board in boards)

    def initialize(self) -> bool:
        """Initialize all components."""
        if self.awaiting_first_board:
            # A fresh install: nothing to drive and nothing wrong. Say so once
            # and wait quietly; the background loop retries until a board is
            # added (no ERROR every minute for a setup not yet finished).
            if not self._announced_waiting:
                logger.info("No display configured yet - the display service starts once one is added")
                self._announced_waiting = True
            return False
        self._announced_waiting = False
        logger.info("Initializing FiestaBoard Display Service...")

        # Validate configuration
        if not Config.validate():
            logger.error("Configuration validation failed")
            return False

        # Initialize board runtimes from settings.boards (all boards)
        try:
            self._build_board_clients()
            # Gate on the FLEET, not on the primary board (issue #1749): a
            # misconfigured primary used to fail initialization outright,
            # which made ``run()`` bail and left every other board dark.
            if not self.board_clients:
                logger.error("No board connection configured (settings.boards or config)")
                return False
            if not self.vb_client:
                logger.warning(
                    "Primary board has no connection - it will be skipped until its "
                    "configuration is fixed; other boards keep running"
                )
            logger.info("Syncing cache with current board state...")
        except Exception as e:
            logger.error(f"Failed to initialize board client: {e}")
            return False

        self._ensure_board_poll_thread()

        # Log configuration summary
        summary = Config.get_summary()
        logger.info(f"Configuration: {summary}")

        return True

    def _ensure_board_poll_thread(self) -> None:
        """Start the background thread that reads the boards' state, once.

        Idempotent: with a clientless primary ``vb_client`` stays None for
        the life of the process, so every startup gate that tests it
        re-enters initialize() -- ``get_service()``,
        ``run_service_background()`` and ``run()`` -- and the backoff loop
        repeats that on each restart. Starting a thread per pass would leak
        them without bound.

        ``run_service_background()`` calls it too, right before ``run()``: a
        board added after startup (the setup wizard on a fresh install)
        builds its client through the settings route, so ``vb_client`` is
        already set and neither gate enters ``initialize()`` — which used to
        leave board-state polling off until a restart (issue #1945).
        """
        if self._poll_thread is not None and self._poll_thread.is_alive():
            logger.debug("Board state poll already running - reusing the existing thread")
            return
        self._poll_thread = threading.Thread(target=self._board_poll_loop, daemon=True, name="board-state-poll")
        self._poll_thread.start()
        try:
            interval = self._get_board_read_interval()
        except Exception:
            interval = None
        logger.info(f"Board state poll started (interval={interval}s)")

    @staticmethod
    def _get_first_board_id() -> str | None:
        """Return the ID of the primary (first) configured board, or None."""
        return get_settings_service().get_primary_board_id()

    @staticmethod
    def _board_dict_for(board_id: str | None) -> dict | None:
        """Resolve a board dict by id; ``None`` resolves to the primary board.

        Returns None when the board (or any board at all) cannot be resolved —
        callers treat that as "cannot validate, don't block" so the legacy
        Config-only single-board path keeps working.
        """
        try:
            settings = get_settings_service()
            bid = board_id if board_id else settings.get_primary_board_id()
            if not bid:
                return None
            for board in settings.get_board_settings().boards or []:
                if isinstance(board, dict) and board.get("id") == bid:
                    return board
        except Exception as e:  # defensive: validation must never break a send
            logger.debug("Could not resolve board dict for %s: %s", board_id, e)
        return None

    # Key of the board-agnostic (board=None) context in the per-tick shared
    # contexts dict. Size keys never start with "__", so this cannot collide.
    _BOARD_AGNOSTIC_CONTEXT_KEY = "__board_agnostic__"

    @classmethod
    def _shared_context_factory(cls, contexts: dict[str, dict] | None):
        """A lazy provider of the pass-wide BOARD-AGNOSTIC plugin context.

        Variable-mode collection rules must evaluate against the same data on
        every board — pre-#1752, ``resolve_page_id`` built its context with
        ``build_template_context(board=None)``. Board-aware plugins can return
        different data per geometry, so feeding rules a board-aware render
        context could select a different page per board. Rule evaluation
        therefore gets a dedicated ``board=None`` slot in the per-tick cache:
        built at most once per tick, shared across all boards. Render contexts
        stay board-aware and are unaffected.

        Returns None (callers fall back to building their own board-agnostic
        context — the pre-#1752 behavior) when there is no pass-wide cache.
        The returned zero-arg callable defers the plugin fan-out until a
        consumer actually needs the context.
        """
        if contexts is None:
            return None

        def factory() -> dict | None:
            context = contexts.get(cls._BOARD_AGNOSTIC_CONTEXT_KEY)
            if context is None:
                try:
                    from src.plugins.registry import get_plugin_registry

                    context = get_plugin_registry().build_template_context()
                except Exception as e:
                    logger.error(f"Failed to build shared board-agnostic context: {e}")
                    return None
                contexts[cls._BOARD_AGNOSTIC_CONTEXT_KEY] = context
            return context

        return factory

    # Bumped whenever the set of inputs the fingerprint covers changes, so a
    # memo recorded by an older build can never be mistaken for a match.
    # v2: plugin payloads enter the hash as their own precomputed hashes
    # rather than as re-serialised payloads.
    _RENDER_FINGERPRINT_VERSION = 2

    # Stands in for a referenced plugin that contributed no data to the
    # context. Never collides with a payload hash (which is hex).
    _FINGERPRINT_ABSENT = "\x00absent"

    @staticmethod
    def _fingerprint_data_part(contexts, size, context, sorted_refs) -> dict:
        """The per-plugin inputs the render fingerprint hashes.

        Prefers the per-size payload-hash companion ``shared_context_for``
        records: one 32-char digest per referenced plugin, computed ONCE on
        the ``PluginResult`` object ``PluginBase`` caches, instead of a full
        ``json.dumps`` of every referenced payload once per board per tick.

        Falls back to the raw payloads whenever the companion does not
        provably cover every referenced plugin the context actually holds
        data for. That check is the load-bearing part: a missing digest would
        otherwise read as "this plugin contributed nothing", which would hide
        a real data change and strand the board on a stale frame.
        """
        data = context or {}
        fingerprints = contexts.get(CONTEXT_FINGERPRINT_PREFIX + size)
        if isinstance(fingerprints, dict) and all(ref in fingerprints for ref in sorted_refs if ref in data):
            return {ref: fingerprints.get(ref, DisplayService._FINGERPRINT_ABSENT) for ref in sorted_refs}
        return {ref: data.get(ref) for ref in sorted_refs}

    @staticmethod
    def _render_fingerprint(
        page, active_page_id, page_service, contexts, *, override_active: bool, display: Any = None
    ) -> str | None:
        """Hash every input a template render reads, or None if not computable.

        Issue #1883. ``render_page`` for a template page is a pure function of
        four things:

        * the page itself (template lines, line metadata, device geometry) —
          covered by ``model_dump_json()``, which also moves whenever
          ``updated_at`` does;
        * the template context, i.e. the data of the plugins the template
          references. The reference set comes from the SAME
          ``extract_template_plugin_ids`` scan that already decides which
          plugins get fetched for this render (issue #1751): if that scan
          under-approximated, the render would already be printing ``???``,
          so the fingerprint is exactly as sound as the fetch it mirrors;
        * config-derived render inputs that are not in either — color rules
          (``plugins.<id>.color_rules`` and legacy ``features.<id>.color_rules``,
          resolved by ``resolve_color_rules``) and plugin manifests. Those move
          only through a config save, which bumps ``config_generation``;
        * which branch of the pass we are on, so a tick that resolves the same
          page through a temporary override is never confused with one that
          resolved it normally.

        Returns None — meaning "render, do not short-circuit" — whenever any
        of that cannot be established: no per-pass context cache (the direct
        MQTT/API callers), a non-template page, a formula page whose variable
        owners are not statically knowable, a page object without a Pydantic
        dump, a config manager with no generation counter, or any exception at
        all. Every unknown fails toward rendering.

        The result is memoised inside the per-pass ``contexts`` dict, keyed by
        board SIZE and by every input above. Four same-size boards on the same
        page used to serialise the identical ``(page, context)`` pair four
        times per tick; now the second, third and fourth read the memo. The
        memo is per-size and never global because board-aware plugins
        legitimately return different data per geometry — collapsing sizes
        would hand one board another board's fingerprint. It lives and dies
        with the tick, so it cannot outlive the state it summarises; the
        self-validating ``rt.last_render`` triple, which is re-checked against
        the live dedupe cache at the call site, is unchanged.
        """
        if contexts is None:
            return None
        if getattr(page, "type", None) != "template":
            return None
        template = getattr(page, "template", None)
        if not template:
            return None
        dump = getattr(page, "model_dump_json", None)
        if dump is None:
            return None
        try:
            # The template's plugins and its pixel canvases' (a canvas
            # ``source`` or shape field reads plugin data too).
            refs = page_plugin_ids(page)
            if refs is None:
                return None  # formula page: variable owners not statically known

            from .config_manager import get_config_manager

            generation = getattr(get_config_manager(), "config_generation", None)
            if generation is None:
                return None  # cannot see config writes -> cannot skip a render

            size = size_key(*geometry_of(page))
            if display is not None:
                # The same key shared_context_for files the render's context
                # (and its payload hashes) under.
                size = f"{size}|{display.key}"
            sorted_refs = tuple(sorted(refs))
            # ``id(page)`` and ``updated_at`` together: every stored mutation
            # bumps updated_at, and the identity check additionally catches a
            # page object swapped out mid-pass. Both must match, so the memo
            # can only ever be MORE conservative than recomputing.
            memo_key = (
                active_page_id,
                id(page),
                getattr(page, "updated_at", None),
                bool(override_active),
                generation,
                sorted_refs,
            )
            memo = contexts.get(CONTEXT_RENDER_MEMO_PREFIX + size)
            if isinstance(memo, dict):
                memoised = memo.get(memo_key)
                if memoised is not None:
                    return memoised
            else:
                memo = {}
                contexts[CONTEXT_RENDER_MEMO_PREFIX + size] = memo

            context = None
            if refs:
                context = page_service.shared_context_for(
                    contexts,
                    *geometry_of(page),
                    plugin_ids=refs,
                    display=display,
                )
                if not isinstance(context, dict):
                    return None
            payload = json.dumps(
                {
                    "v": DisplayService._RENDER_FINGERPRINT_VERSION,
                    "page_id": active_page_id,
                    "page": dump(),
                    "override": bool(override_active),
                    "generation": generation,
                    "data": DisplayService._fingerprint_data_part(contexts, size, context, sorted_refs),
                },
                sort_keys=True,
                default=str,
                separators=(",", ":"),
            )
            fingerprint = hashlib.blake2b(payload.encode("utf-8", "replace"), digest_size=16).hexdigest()
            memo[memo_key] = fingerprint
        except Exception as e:  # never let the optimization break a send
            logger.debug("Render fingerprint unavailable for %s: %s", active_page_id, e)
            return None
        return fingerprint

    # ------------------------------------------------------------------ #
    # Per-board display engine (single tick loop)
    # ------------------------------------------------------------------ #

    def check_and_send_active_page(self, *, wait: bool = True, board_ids: set[str] | None = None) -> bool:
        """Drive every configured board from its schedule/active page.

        Back-compat entry point (retained for /refresh, /force-refresh, MQTT,
        the run loop, and existing tests). It drives the PRIMARY board through
        the full feature set (triggers, temporary override, silence indicator,
        per-board active page) and then each secondary board through the same
        unified per-board path. Every board keeps its own state on its runtime.

        ``wait=True`` (the default — every external caller) blocks until each
        board's send has actually finished, exactly as when the render ran
        inline. The engine's run loop passes ``wait=False`` so its tick only
        *enqueues* sends on the per-board workers (issue #1755).
        ``board_ids`` limits an engine cadence pass to the boards due now;
        omitted means all boards for manual refreshes and explicit wakes.

        Returns:
            True if content was sent to the PRIMARY board (``wait=False``:
            enqueued for it), False otherwise.
        """
        primary_id = self._get_first_board_id()
        rt = self._ensure_primary_runtime()
        # One shared template-context cache per pass (issue #1752): the first
        # render of a board size pays the full plugin fan-out, every other
        # consumer in the same pass — other boards of that size, variable-mode
        # collection resolution — reuses it. Keyed by size_key; filled lazily.
        contexts: dict[str, dict] = {}
        sent = False
        if board_ids is None or primary_id in board_ids:
            sent = self.check_and_send_for_board(primary_id, rt, is_primary=True, contexts=contexts, wait=wait)
        try:
            self._drive_secondary_boards(contexts, wait=wait, board_ids=board_ids)
        except Exception as e:  # secondaries must never break the primary loop
            logger.error(f"Error updating secondary boards: {e}")
        return sent

    def _drive_secondary_boards(
        self, contexts: dict[str, dict] | None = None, *, wait: bool = True, board_ids: set[str] | None = None
    ) -> None:
        """Drive every board after the first through the unified per-board path.

        Each board raising is isolated so one failure never blocks the others.
        ``contexts`` is the pass-wide shared template-context cache (#1752).
        """
        settings_service = get_settings_service()
        boards = settings_service.get_board_settings().boards or []
        if len(boards) <= 1:
            return

        for board in boards[1:]:
            if not isinstance(board, dict):
                continue
            board_id = board.get("id")
            if not board_id:
                continue
            if board_ids is not None and board_id not in board_ids:
                continue
            rt = self.runtimes.get(board_id)
            if rt is None:
                continue
            if not board.get("enabled", True):
                continue
            try:
                self.check_and_send_for_board(board_id, rt, is_primary=False, board=board, contexts=contexts, wait=wait)
            except Exception as e:  # partial-failure isolation
                self._record_send_error(rt, board_id, str(e) or e.__class__.__name__)
                logger.error(f"Board {board_id}: update failed: {e}")

    def _schedule_defer_active(self, rt: BoardRuntime, now, board_id, *, update_state: bool = True) -> bool:
        """See :func:`schedule_defer_active`."""
        return schedule_defer_active(rt, now, board_id, update_state=update_state)

    def check_and_send_for_board(
        self,
        board_id,
        rt: BoardRuntime,
        *,
        is_primary: bool,
        board: dict | None = None,
        contexts: dict[str, dict] | None = None,
        wait: bool = True,
    ) -> bool:
        """Resolve and send one board's active page. Unified per-board path.

        Respects schedule mode (per board) - uses schedule-based page selection
        when that board's schedule is enabled, otherwise the board's manual
        active page. Triggers and temporary overrides are the PRIMARY board's
        feature set (locked epic decision); silence is resolved and delivered
        per board (issue #1788). All state reads/writes go through ``rt``.

        The pass runs a fixed sequence of stages: silence evaluation, the
        pause short-circuit, the output-target short-circuit, the TRIGGER
        INPUT stage (#1850 — see the stage comment below), the temporary
        override, then schedule/manual page resolution and the send.

        ``contexts`` is the pass-wide shared template-context cache (issue
        #1752): one dict per ``check_and_send_active_page`` pass, keyed by
        board size, so N boards of one size cost one plugin fan-out per tick.
        ``None`` (direct callers: MQTT, /refresh) keeps the build-per-render
        behavior.

        Everything up to the render is computed on the calling thread exactly
        as before; only the final ``client.render`` (and its post-send
        bookkeeping) runs on the board's send worker (issue #1755).
        ``wait=True`` — the default, used by every API/MQTT/test caller —
        blocks for that job's outcome; the engine tick passes ``wait=False``
        and returns as soon as the send is enqueued.

        Returns:
            True if content was sent to this board (``wait=False``: enqueued),
            False otherwise.
        """
        # The in-flight key snapshot MUST be taken before the pass reads any
        # of this board's dedupe state, or the two halves of the dedupe tear
        # and a frame the worker just delivered is sent again.
        with self._pass_in_flight_keys(rt):
            return self._drive_board_pass(
                board_id, rt, is_primary=is_primary, board=board, contexts=contexts, wait=wait
            )

    def _drive_board_pass(
        self,
        board_id,
        rt: BoardRuntime,
        *,
        is_primary: bool,
        board: dict | None = None,
        contexts: dict[str, dict] | None = None,
        wait: bool = True,
    ) -> bool:
        """The body of :meth:`check_and_send_for_board`, run under its snapshot."""
        try:
            # Each pass starts clean: a benign skip must not leave a stale
            # failure reason behind (issue #1791).
            rt.last_send_error = None
            # Taken before the override is consumed: an adoption a manual
            # write raises after this point belongs to the next pass.
            adopt_snapshot = rt.adopt_pending

            settings_service = get_settings_service()
            page_service = get_page_service()
            schedule_service = get_schedule_service()

            # --- Silence mode evaluation (global decision, per-board state) ---
            # Evaluate silence before any plugin/API work so a snoozed board
            # doesn't hit weather/transit/stocks APIs on every poll. We send
            # exactly one update on entering silence, then go quiet.
            #
            # This runs BEFORE the pause short-circuit so that even a fully
            # hands-off board records where the silence window stands: the 1 Hz
            # boundary detector in ``run()`` compares this flag against
            # ``Config.is_silence_mode_active(board_id)``, so any exit path that
            # leaves it stale makes the detector see a permanent mismatch and
            # re-drive every board once per second for the whole window
            # (issue #1740).
            silence_config = Config.silence_config_for(board_id)
            silence_mode_active = Config.is_silence_mode_active(board_id)
            entering_silence_mode = silence_mode_active and not rt.last_silence_mode_active
            exiting_silence_mode = not silence_mode_active and rt.last_silence_mode_active

            # --- Pause short-circuit (issue #970) ---
            # A paused board is completely hands-off: no rotation, no silence
            # indicator, no trigger overrides, no override revert. Evaluate
            # this BEFORE acting on silence. Only a strict ``True`` counts as
            # paused (guards against Mock returns from older fixtures).
            if settings_service.is_paused(board_id=board_id) is True:
                logger.debug("Board %s is paused - skipping update", board_id or "(default)")
                if exiting_silence_mode:
                    # A message held for this window would otherwise wait for
                    # a resume that may be days away (issue #1944).
                    self._discard_held_send(board_id, "board is paused")
                rt.last_silence_mode_active = silence_mode_active
                return False

            # Record the boundary now, not on the success path: every early
            # return below (no page, render failure, no client) would otherwise
            # leave the flag stale and busy-loop the detector (issue #1740).
            # The entering/exiting decisions above are already latched.
            rt.last_silence_mode_active = silence_mode_active

            # --- Output target short-circuit (issue #1748) ---
            # ``OutputSettings.target == "ui"`` means "preview in the web UI,
            # never write hardware". Every API send path already honors this
            # via should_send_to_board(); the background loop did not, so a
            # UI-only install still had its boards driven every tick.
            # Nothing below it - triggers, override revert, silence indicator,
            # the page send - can reach the wire.
            #
            # A pulled board is exempt (issue #1835): it is not hardware.
            # A FiestaPanel's frame is populated only by the render path here
            # - ``GET /panel/{id}/frame`` is a pure read of stored state - so
            # short-circuiting the loop froze every panel on its last frame.
            # "Preview in the web UI, never write hardware" must still drive
            # the very surface it exists to favor.
            #
            # The output registry decides, not the client: a board whose
            # output's delivery is ``"pull"`` (FiestaPanel) writes no device.
            # Only a literal ``"pull"`` is exempt, so an output the registry
            # does not know (or a runtime with none) is treated as hardware:
            # this guard is the last gate before the wire, and an ambiguous
            # answer must fail closed (stay silent) rather than fail open
            # (write a board the user asked us not to).
            #
            # This MUST stay BELOW the ``rt.last_silence_mode_active`` latch
            # above. Returning before the latch leaves the silence flag stale
            # on a UI-only install, so the 1 Hz boundary detector in ``run()``
            # sees a permanent mismatch and re-fires every second for the whole
            # silence window - exactly the busy-loop issue #1740 fixed.
            # Covered by test_ui_only_target_during_silence_does_not_busy_loop.
            #
            # It must also stay BELOW the pause short-circuit: a paused virtual
            # board is still hands-off. Covered by
            # test_paused_virtual_board_is_not_driven_under_ui_only_target.
            drives_hardware = rt.output.delivery != "pull"
            if drives_hardware and settings_service.should_send_to_board() is False:
                logger.debug(
                    "Output target is UI only - skipping board %s update",
                    board_id or "(default)",
                )
                if exiting_silence_mode:
                    self._discard_held_send(board_id, "output target is UI only")
                return False

            if silence_mode_active and rt.snoozing_message_sent:
                # Steady-state silence: indicator is already on this board.
                logger.debug(
                    "Silence mode active - skipping update (board %s already snoozing)", board_id or "(default)"
                )
                rt.last_silence_mode_active = True
                return False

            if exiting_silence_mode:
                logger.info("▶️  Exiting silence mode - resuming normal updates")
                rt.snoozing_message_sent = False
                # The board still shows the SNOOZING indicator on top of the
                # last-rendered content. Clear the content cache so the next
                # render is unconditionally pushed, otherwise "content
                # unchanged, skipping send" leaves the indicator stuck.
                rt.last_active_page_content = None
                rt.adopt_pending = None

            # Issue #1944: opt-in delivery of the send held during the window
            # ("show_queued_on_exit"). Checked on every tick outside silence,
            # not only on the exit edge: the entry is discarded only once its
            # send succeeds, so a board that is offline at 7:00 gets it on a
            # later tick (up to the store's 24h TTL).
            if not silence_mode_active and silence_config.get("show_queued_on_exit"):
                from src import silence_queue

                held = silence_queue.peek(board_id)
                if held is not None:
                    return self._deliver_held_send(held, rt, wait=wait)

            # --- Stage: trigger input (PRIMARY only; suppressed during silence) ---
            # Triggers are a first-class engine input (#1850, per the #1767
            # decision: the plugin contract — supports_triggers /
            # check_triggers() / trigger_page_id — is unchanged because live
            # plugins depend on it). The stage evaluates every enabled
            # trigger-capable plugin through the REAL TriggerService and,
            # when one is active, overrides this board's page for the tick.
            #
            # Data freshness: check_triggers() implementations read their
            # plugin's own cached fetch data. The engine fetch already unions
            # trigger-capable plugins into every tick's fetch set (#1751) and
            # the pass-wide shared context (#1752) reuses that same fetch, so
            # this stage performs no plugin fetch of its own and consumes
            # nothing from ``contexts``.
            if is_primary and not silence_mode_active:
                trigger_content = self._check_trigger_override()
                if trigger_content is not None:
                    return self._send_trigger_content(trigger_content, rt, wait=wait)

            # --- Temporary override (per board since H1; consume-once per board) ---
            # Issue #949: an explicit user override wins over the silence
            # schedule. Plugin-driven trigger overrides above still defer to
            # silence; only this user-initiated path bypasses it. Each board
            # consumes, applies and reverts only its own override.
            active_page_id = None
            override_active = False
            inline_page = None
            # Classify and consume at one instant. A second clock sample
            # could expire a live, unconsumed record and revert it twice.
            override_at = datetime.now(UTC)
            override = settings_service.consume_temporary_override(board_id=board_id, at=override_at)
            if override is not None:
                if not override.is_expired(at=override_at):
                    if override.is_inline:
                        # One-off content (issue #1787): build an in-memory
                        # Page so the normal template render path applies.
                        # Nothing is persisted and nothing is looked up.
                        inline_page = self._page_from_inline_override(override)
                        active_page_id = ADHOC_PAGE_ID
                        logger.debug("Temporary override active: inline one-off content")
                    else:
                        active_page_id = override.page_id
                        logger.debug(f"Temporary override active: using page {active_page_id}")
                    override_active = True
                elif not silence_mode_active:
                    # Override just expired — apply revert before resuming.
                    # Skip during silence: the silence dispatch owns the
                    # board until the window ends.
                    logger.info(f"Temporary override expired, applying revert: {override.revert_mode}")
                    if override.revert_mode == "blank":
                        return self._send_blank_board(rt, wait=wait)
                    if override.revert_mode == "page" and override.revert_page_id:
                        settings_service.set_active_page_id(override.revert_page_id, board_id=board_id)
                    # "schedule" (and fallback): clear cache so next tick rerenders.
                    rt.last_active_page_content = None

            # --- Determine this board's active page (schedule vs manual) ---
            # ``resolving_from_source``: no override/trigger already claimed
            # this pass, so the schedule-vs-manual decision below is the one
            # driving the board. Only such a pass may consume the schedule
            # on/off edge — otherwise an override running across a re-enable
            # would swallow it and the defer would never arm.
            resolving_from_source = active_page_id is None
            schedule_enabled = settings_service.is_schedule_enabled(board_id=board_id)
            schedule_deferred = False
            if resolving_from_source and schedule_enabled:
                from .time_service import get_time_service

                now = get_time_service().get_current_time()
                current_time = now.time()
                current_day = now.strftime("%A").lower()  # monday, tuesday, etc.
                schedule_deferred = self._schedule_defer_active(rt, now, board_id)
                if schedule_deferred:
                    active_page_id = settings_service.get_active_page_id(board_id=board_id)
                    logger.debug(
                        f"Board {board_id}: schedule deferred until its next window, "
                        f"holding manual page: {active_page_id}"
                    )
                else:
                    active_page_id = schedule_service.get_active_page_id(current_time, current_day, board_id=board_id)
                    if active_page_id:
                        logger.debug(f"Board {board_id}: schedule active page: {active_page_id}")
                    else:
                        logger.debug(
                            f"Board {board_id}: no matching schedule for {current_day} {current_time.strftime('%H:%M')}"
                        )
            elif resolving_from_source:
                active_page_id = settings_service.get_active_page_id(board_id=board_id)
                logger.debug(f"Board {board_id}: manual active page: {active_page_id}")

            if resolving_from_source:
                if not schedule_enabled:
                    # Nothing to wait for while the schedule is off; the next
                    # re-enable arms a fresh defer against whatever is current.
                    rt.schedule_defer_key = None
                rt.last_schedule_enabled = schedule_enabled

            # Primary never goes dark: default to first page in manual mode.
            # A deferred board is manual for now, so it defaults the same way.
            # Secondary boards do NOT default (they go dark when no page is set).
            defaulted_pin = False
            if not active_page_id and is_primary and (not schedule_enabled or schedule_deferred):
                pages = page_service.list_pages()
                # Only a page this board can show (Change Page's fit rule,
                # ``pages_compatible_with_board``): pinning a 22x6 flagship
                # page on a 29x12 panel just leaves it unable to render.
                entry = board if board is not None else self._board_dict_for(board_id)
                if entry is not None:
                    pages = [page for page in pages if pages_compatible_with_board(page, entry)]
                if pages:
                    active_page_id = pages[0].id
                    settings_service.set_active_page_id(active_page_id, board_id=board_id)
                    defaulted_pin = True
                    logger.info(f"No active page set, defaulting to first page that fits: {active_page_id}")
                else:
                    logger.debug("No active page and no page that fits this board")
                    return False

            if not active_page_id:
                logger.debug("Board %s: no active page available", board_id or "(default)")
                return False
            # The page or collection this pass resolved to, before a
            # collection picks its member: what a pending adoption names.
            source_ref = None if override_active else active_page_id

            # The render short-circuit's memo for this pass (issue #1883), or
            # None when the pass is not eligible. Carried down to the arming
            # sites below.
            fingerprint = None

            if inline_page is not None:
                # One-off override: render the in-memory page directly. There is
                # no stored page to look up and no preview cache to bypass.
                page = inline_page
                result = page_service.render_page(inline_page, contexts=contexts, **_extended_kw(rt.client))
                if not result or not result.available:
                    render_error = getattr(result, "error", None) if result else None
                    self._record_send_error(rt, board_id, render_error or "Failed to render one-off override content")
                    logger.warning("Failed to render one-off override content")
                    return False
            else:
                # Resolve collections: if the active ref is a collection, determine
                # which underlying page should be shown right now.
                collection_service = get_collection_service()
                if (
                    silence_mode_active
                    and not override_active
                    and silence_config.get("mode") == "freeze"
                    and rt.native_playlist is not None
                ):
                    return self._freeze_native_playlist(rt, board_id, wait=wait)
                if (
                    not override_active
                    and not silence_mode_active
                    and getattr(rt.client, "native_rotation_enabled", False) is True
                ):
                    collection = (
                        collection_service.get_collection(active_page_id) if is_collection_id(active_page_id) else None
                    )
                    if not is_collection_id(active_page_id) or (
                        collection is not None and collection.selection_mode == "time"
                    ):
                        return self._send_native_reference(
                            rt,
                            board_id,
                            active_page_id,
                            collection,
                            page_service,
                            board=board,
                            contexts=contexts,
                            wait=wait,
                            adopt_snapshot=adopt_snapshot,
                        )
                if is_collection_id(active_page_id):
                    # Variable-mode collections evaluate rules against the
                    # BOARD-AGNOSTIC plugin context (board=None, the pre-#1752
                    # semantics — board-aware data could pick a different page
                    # per board); the pass-wide cache builds it at most once
                    # per tick (issue #1752). The factory is lazy: time/
                    # random-mode collections never build a context at all.
                    context_factory = self._shared_context_factory(contexts)
                    resolved = collection_service.resolve_page_id(active_page_id, context_factory=context_factory)
                    if not resolved:
                        logger.warning(f"Collection not found or empty: {active_page_id}")
                        return False
                    logger.debug(f"Collection {active_page_id} resolved to page {resolved}")
                    active_page_id = resolved

                page = page_service.get_page(active_page_id)
                if not page:
                    logger.warning(f"Active page not found: {active_page_id}")
                    return False

                # --- Render short-circuit (issue #1883) ---
                # #1752 made the FETCH set demand-driven but left the render
                # itself time-driven: an unchanged tick still rendered the page
                # and threw the result away at the content dedupe below. When
                # every input the render reads is byte-identical to the inputs
                # of the render whose output is sitting in the dedupe cache,
                # the render can only reproduce that cached content — so the
                # tick's outcome is already known to be "unchanged, skip".
                #
                # The memo carries the content and page id it was recorded
                # with, and both are re-checked against the live dedupe cache
                # here. That is what makes every existing cache-clearing site
                # (invalidate_board_content, the exit-silence clear, a
                # throttled or failed send that deliberately leaves the cache
                # empty so the next tick retries) invalidate this too.
                #
                # Silence is excluded outright: the silence dispatch lives
                # BELOW the render, so returning early here would skip it.
                if not silence_mode_active:
                    fingerprint = self._render_fingerprint(
                        page,
                        active_page_id,
                        page_service,
                        contexts,
                        override_active=override_active,
                        display=_extended_kw(rt.client).get("display"),
                    )
                    if (
                        fingerprint is not None
                        and rt.last_render == (fingerprint, rt.last_active_page_content, active_page_id)
                        and rt.last_active_page_id == active_page_id
                    ):
                        logger.debug("Board %s: render inputs unchanged, skipping render", board_id or "(default)")
                        # The cache already holds this content: nothing to adopt.
                        self._claim_adoption(rt, adopt_snapshot, wait=wait)
                        return False

                # Render with fresh data — force_refresh bypasses the preview cache
                # so template variables (weather, time, stocks, etc.) are current.
                result = page_service.preview_page(
                    active_page_id, force_refresh=True, contexts=contexts, **_extended_kw(rt.client)
                )
                if not result or not result.available:
                    render_error = getattr(result, "error", None) if result else None
                    self._record_send_error(
                        rt, board_id, render_error or f"Failed to render active page: {active_page_id}"
                    )
                    logger.warning(f"Failed to render active page: {active_page_id}")
                    return False

            # --- Silence dispatch (per-board delivery, sized to this board) ---
            # A user-initiated temporary override (this board's own, since H1)
            # wins over silence (issue #949); everything else is silenced.
            if silence_mode_active and not override_active:
                claim = self._claim_adoption(rt, adopt_snapshot, wait=wait)
                if claim is _SUPERSEDED:
                    return False
                if claim is not None:
                    # A forced (override_silence) write ended the override
                    # that was beating silence. It persists through the rest
                    # of the window, as such a write on a snoozing board does.
                    rt.snoozing_message_sent = True
                    return False
                silence_mode = silence_config["mode"]
                silence_geometry = self._silence_geometry(board, is_primary=is_primary)
                silence_dt, silence_nw, silence_nt, silence_gr, silence_gc = silence_geometry
                if silence_mode == "freeze":
                    if entering_silence_mode:
                        logger.info("⏸️  Entering silence mode (freeze) - leaving board untouched")
                    else:
                        logger.debug("Silence mode active (freeze) - blocking update")
                    rt.last_silence_mode_active = True
                    rt.snoozing_message_sent = True
                    return False
                if silence_mode == "page":
                    return self._send_silence_page(
                        rt,
                        silence_config,
                        silence_dt,
                        silence_nw,
                        silence_nt,
                        grid_rows=silence_gr,
                        grid_cols=silence_gc,
                        board=board if board is not None else self._board_dict_for(board_id),
                        contexts=contexts,
                        wait=wait,
                    )
                return self._send_silence_indicator(
                    silence_dt,
                    rt,
                    silence_nw,
                    silence_nt,
                    silence_config=silence_config,
                    grid_rows=silence_gr,
                    grid_cols=silence_gc,
                    wait=wait,
                )

            # --- Send-time geometry validation (issue #1748) ---
            # Render geometry comes from the PAGE, so a page retargeted (or
            # scheduled) onto a differently shaped board would push e.g. a
            # 6x22 grid at a 3x15 Note. Write-time validation
            # (check_ref_board_compatibility) only guards the API; the loop
            # is the last gate before the wire. Skip + log on mismatch
            # rather than truncate: the geometry is the page's identity
            # here, and a silently cropped page is worse than an unchanged
            # board. Placed after the silence dispatch so a snoozed board
            # still shows its (board-sized) indicator.
            board_dims_source = board if board is not None else self._board_dict_for(board_id)
            if board_dims_source is not None and not pages_compatible_with_board(page, board_dims_source):
                page_size = size_key(*geometry_of(page))
                board_size = _board_size_key(board_dims_source)
                mismatch = f"{active_page_id}:{page_size}->{board_size}"
                message = "Board %s: skipping page %s - page size %s does not match board size %s"
                args = (board_id or "(default)", active_page_id, page_size, board_size)
                # Warn once per distinct mismatch; the loop re-evaluates this
                # every tick and a repeating warning would drown the log.
                if rt.last_geometry_mismatch == mismatch:
                    logger.debug(message, *args)
                else:
                    logger.warning(message, *args)
                    rt.last_geometry_mismatch = mismatch
                return False
            rt.last_geometry_mismatch = None

            # --- Normal send (content changed) ---
            # The dedupe / in-flight key: the text, plus a digest of the
            # page's canvas layers when it has any (a canvas change alone is
            # a change).
            current_content = _content_key(result)
            # Issue #1944: the exit stage just delivered the message queued
            # during silence. Like any manual send (#1794) it stays up until
            # the page's content actually changes, so adopt this render as
            # the page the board "already shows" instead of painting it back
            # over the message on the very next tick. Only when that delivery
            # landed (or is still landing): a failed one leaves nothing to keep.
            shown = rt.silence_queued_shown
            if shown is not None:
                if not wait and self._send_in_flight(rt, ("trigger", shown)):
                    logger.debug("Board %s: queued silence message still in flight", board_id or "(default)")
                    return False
                rt.silence_queued_shown = None
                if rt.last_active_page_content == shown and rt.last_active_page_id == "__trigger__":
                    logger.info(
                        "Board %s: keeping the message queued during silence until the page changes",
                        board_id or "(default)",
                    )
                    rt.last_active_page_content = current_content
                    rt.last_active_page_id = active_page_id
                    rt.last_render = (fingerprint, current_content, active_page_id) if fingerprint else None
                    return False
            claim = self._claim_adoption(rt, adopt_snapshot, wait=wait)
            if claim is _SUPERSEDED:
                logger.info("Board %s: a manual write landed during this pass, not sending", board_id or "(default)")
                return False
            # A board with no pin resolved to nothing when the write landed;
            # this pass pinning the first page is that same "nothing", not a
            # change. Any other None (a schedule gap) must still match exactly.
            if claim is not None and (
                (claim.ref is not None and claim.ref == source_ref) or (claim.ref is None and defaulted_pin)
            ):
                # A manual write just ended this board's override: what it
                # resolves to now is the baseline the write persists against.
                logger.info(
                    "Board %s: keeping the manual write that ended its override until the content changes",
                    board_id or "(default)",
                )
                rt.last_active_page_content = current_content
                rt.last_active_page_id = active_page_id
                rt.last_render = (fingerprint, current_content, active_page_id) if fingerprint else None
                return False
            if current_content == rt.last_active_page_content and active_page_id == rt.last_active_page_id:
                logger.debug("Board %s: content unchanged, skipping send", board_id or "(default)")
                # Arm the render short-circuit (issue #1883): this render's
                # inputs provably produce the content already cached, so a
                # later tick with the same fingerprint can skip the render.
                rt.last_render = (fingerprint, current_content, active_page_id) if fingerprint else None
                return False
            # In-flight half of the dedupe (issue #1755): the cache above is
            # only written when the worker finishes the send, so while a long
            # transition is playing the engine tick would otherwise re-enqueue
            # this same frame every pass — and replay the transition each time
            # it landed. Engine passes only; a wait=True caller (refresh,
            # force-refresh) must still preempt and re-send like today.
            send_key = ("page", active_page_id, current_content)
            if not wait and self._send_in_flight(rt, send_key):
                logger.debug("Board %s: this send is already in flight, skipping re-enqueue", board_id or "(default)")
                return False
            logger.info(f"Board {board_id}: active page content changed, sending: {active_page_id}")

            if not rt.client:
                self._record_send_error(rt, board_id, "Board client not initialized")
                logger.warning("Board client not initialized")
                return False

            # The page's own transition where it sets one, else this display's.
            resolved = page_transition(
                settings_service.get_transition_settings(rt.board_id), page, runs=_driver_runs(rt.client)
            )
            strategy, interval_ms, step_size = resolved.strategy, resolved.step_interval_ms, resolved.step_size

            # resolve_dimensions (never get_dimensions, which raises for
            # note_array) so a note-array page renders at its true size.
            dims = dimensions_of(page)
            client = rt.client
            board_array, rich = _project(client, result.formatted, dims.rows, dims.cols, _result_layers(result))
            device_type = page.device_type
            sink = self._error_sink()

            board_name = (board_dims_source or {}).get("name")

            # When this send's render began: a failure copies the board's H12
            # code only if H12 recorded it since (never a stale cause).
            send_started: list[float] = []

            def _record(outcome: str) -> None:
                # Per-page send history (H9b): what this page's sends did.
                record_send(
                    active_page_id,
                    outcome=outcome,
                    via="auto",
                    board_id=board_id,
                    board_name=board_name,
                    service=self,
                    started_at=send_started[-1] if send_started else None,
                )

            def _after_page_send(success: bool, was_sent: bool, exc: Exception | None) -> bool:
                if exc is not None:
                    _record("failed")
                    return self._send_exception_fallout(rt, board_id, exc, sink)
                if success:
                    # A note-array send dropped by NOTE_ARRAY_MIN_SEND_INTERVAL
                    # reports success with was_sent=False, exactly like an
                    # unchanged-content skip — but the content never reached the
                    # board. Caching it here would strand the board on the
                    # previous frame permanently, because no later tick
                    # re-attempts unchanged content (issue #1794). Keep the
                    # silence latch (#1817) either way, then leave the dedupe
                    # cache clear so the next tick retries.
                    rt.last_silence_mode_active = silence_mode_active
                    if getattr(client, "last_send_throttled", False) is True:
                        logger.warning(
                            "Board %s: send throttled and did not reach the board; "
                            "leaving dedupe cache clear so the next tick retries",
                            board_id,
                        )
                        return False
                    if getattr(client, "last_send_preempted", False) is True:
                        # Cancelled by a newer write before anything landed:
                        # the board does not show this page. Leave the cache
                        # clear, so the next pass sends it unless the newer
                        # write already put it there (then the driver's own
                        # dedupe answers "unchanged").
                        logger.info("Board %s: page send was preempted; leaving dedupe cache clear", board_id)
                        return False
                    rt.last_active_page_content = current_content
                    rt.last_active_page_id = active_page_id
                    # Same arming as the unchanged-content branch (#1883): the
                    # content now in the dedupe cache is what these inputs
                    # render to.
                    rt.last_render = (fingerprint, current_content, active_page_id) if fingerprint else None
                    # The engine just painted the page over whatever was on the
                    # board, so any out-of-band content is gone (issue #1831).
                    rt.content_delivered()
                    if was_sent:
                        _record("sent")
                        logger.info(f"Board {board_id}: active page sent: {active_page_id}")
                        # Every hardware board is polled now (issue #1945), so
                        # each one's read cache must catch up with its own
                        # send, or the out-of-sync banner would flash after
                        # every page change on board 2. A virtual board shows
                        # exactly what was sent; there is nothing to read back.
                        if getattr(client, "is_virtual", False) is not True:
                            self.request_board_refresh(board_id)
                    else:
                        logger.debug("Active page unchanged at board level")
                    return was_sent
                message = f"Failed to send active page to board: {active_page_id}"
                # An output plugin's driver says why (timed out, breaker
                # open, raised); every other driver keeps today's message.
                reason = write_failure_reason(client)
                if reason:
                    message = f"{message} ({reason})"
                self._record_send_error_to(rt, board_id, message, sink)
                _record("failed")
                logger.error(f"Board {board_id}: failed to send active page: {active_page_id}")
                return False

            return self._dispatch_send(
                rt,
                board_id,
                key=send_key,
                send=lambda: (
                    send_started.append(time.time()),
                    client.render(
                        board_array,
                        strategy=strategy,
                        step_interval_ms=interval_ms,
                        step_size=step_size,
                        device_type=device_type,
                        **rich,
                    ),
                )[1],
                on_complete=_after_page_send,
                wait=wait,
                sink=sink,
            )

        except Exception as e:
            self._record_send_error(rt, board_id, str(e) or e.__class__.__name__)
            logger.error(f"Error checking active page for board {board_id}: {e}")
            return False

    def _send_native_reference(
        self, rt, board_id, reference_id, collection, page_service, *, board, contexts, wait, adopt_snapshot=None
    ) -> bool:
        """Render the complete snapshot before queuing one native reconciliation."""
        if rt.native_reference_id != reference_id:
            rt.native_selection = None
            if rt.silence_queued_shown is None:
                rt.last_active_page_id = None
        rt.native_reference_id = reference_id
        page_ids = list(collection.page_ids) if collection is not None else [reference_id]
        if not page_ids:
            self._record_send_error(rt, board_id, f"Native collection is empty: {reference_id}")
            return False
        duration = collection.time.interval_seconds * 1000 if collection is not None else 0
        source = board if board is not None else self._board_dict_for(board_id)
        entries = []
        rendered = {}
        content_keys = {}
        # Even direct callers share member dependencies during this pass.
        contexts = contexts if contexts is not None else {}
        for page_id in page_ids:
            if page_id in rendered:
                entries.append(rendered[page_id])
                continue
            page = page_service.get_page(page_id)
            if page is None or (source is not None and not pages_compatible_with_board(page, source)):
                self._record_send_error(rt, board_id, f"Native playlist page missing or incompatible: {page_id}")
                return False
            result = page_service.preview_page(
                page_id, force_refresh=True, contexts=contexts, **_extended_kw(rt.client)
            )
            if result is None or not result.available:
                reason = getattr(result, "error", None) or f"Failed to render native playlist page: {page_id}"
                self._record_send_error(rt, board_id, reason)
                return False
            dims = dimensions_of(page)
            codes, rich = _project(rt.client, result.formatted, dims.rows, dims.cols, _result_layers(result))
            entry = NativePlaylistEntry(page_id, rich.get("cells") or cells_from_codes(codes), duration)
            rendered[page_id] = entry
            content_keys[page_id] = _content_key(result)
            entries.append(entry)
        playlist = NativePlaylist(str(board_id), reference_id, tuple(entries))
        shown = rt.silence_queued_shown
        if shown is not None:
            if not wait and self._send_in_flight(rt, ("trigger", shown)):
                return False
            rt.silence_queued_shown = None
            if rt.last_active_page_content == shown and rt.last_active_page_id == "__trigger__":
                # Adopt this snapshot as the source baseline for the message
                # just delivered. It persists until that source changes.
                rt.native_playlist = playlist
                rt.native_selection = None
                rt.last_active_page_id = None
                rt.showing_out_of_band = True
                return False
        claim = self._claim_adoption(rt, adopt_snapshot, wait=wait)
        if claim is _SUPERSEDED:
            return False
        if claim is not None and claim.ref == reference_id:
            rt.native_playlist = playlist
            rt.native_reference_id = reference_id
            rt.native_selection = None
            rt.last_active_page_id = None
            return False
        # An out-of-band manual write persists until the source content changes,
        # like the normal page-content dedupe. Reconciliation must not undo it.
        if rt.showing_out_of_band and playlist == rt.native_playlist:
            return False
        # Content keys include canvas bitmap bytes as well as markup text.
        key = (
            "native_playlist",
            reference_id,
            tuple((e.page_id, e.duration_ms, content_keys[e.page_id]) for e in entries),
        )
        if not wait and self._send_in_flight(rt, key):
            return False
        client = rt.client
        sink = self._error_sink()
        outcome = None

        def send():
            nonlocal outcome
            outcome = client.sync_native_playlist(playlist, with_outcome=True)
            return outcome.success, outcome.was_sent

        def completed(success, was_sent, exc):
            if exc is not None:
                return self._send_exception_fallout(rt, board_id, exc, sink)
            if success and outcome is not None and not outcome.throttled and not outcome.superseded:
                selection = (
                    rt.native_selection
                    if rt.native_playlist is not None and rt.native_playlist.reference_id == reference_id
                    else None
                )
                rt.content_delivered()
                rt.native_playlist = playlist
                rt.native_reference_id = reference_id
                rt.native_selection = selection
                rt.last_active_page_content = None
                members = {entry.page_id for entry in playlist.entries}
                rt.last_active_page_id = (
                    selection.page_id if selection is not None and selection.page_id in members else None
                )
                return was_sent
            if not success:
                rt.native_selection = None
                rt.last_active_page_id = None
                reason = write_failure_reason(client)
                self._record_send_error_to(
                    rt,
                    board_id,
                    f"Failed to synchronize native playlist: {reference_id}" + (f" ({reason})" if reason else ""),
                    sink,
                )
            return False

        return self._dispatch_send(
            rt,
            board_id,
            key=key,
            send=send,
            on_complete=completed,
            wait=wait,
            sink=sink,
        )

    def _freeze_native_playlist(self, rt, board_id, *, wait) -> bool:
        """Retire owned rotation with a still of the last confirmed selection.

        A foreign/unknown selection stays untouched: freezing foreign firmware
        rotation would require changing global device settings.
        """
        from .markup import tokens_to_codes

        if rt.showing_out_of_band:
            rt.snoozing_message_sent = True
            return False
        selected = rt.native_selection.page_id if rt.native_selection is not None else None
        entry = next((e for e in rt.native_playlist.entries if e.page_id == selected), None)
        if entry is None:
            rt.snoozing_message_sent = True
            return False
        client = rt.client
        sink = self._error_sink()
        outcome = None

        def send():
            nonlocal outcome
            outcome = client.render(
                [tokens_to_codes(row) for row in entry.cells], cells=entry.cells, force=True, with_outcome=True
            )
            return outcome.success, outcome.was_sent

        def completed(success, was_sent, exc):
            if exc is not None:
                return self._send_exception_fallout(rt, board_id, exc, sink)
            if success and outcome is not None and not outcome.throttled and not outcome.superseded:
                rt.content_delivered()
                rt.last_active_page_id = selected
                rt.last_active_page_content = None
                rt.snoozing_message_sent = True
                return was_sent
            if not success:
                self._record_send_error_to(rt, board_id, "Failed to freeze native playlist", sink)
            return False

        return self._dispatch_send(
            rt,
            board_id,
            key=("native_freeze", selected),
            send=send,
            on_complete=completed,
            wait=wait,
            sink=sink,
        )

    # ------------------------------------------------------------------ #
    # Temporary override helpers
    # ------------------------------------------------------------------ #

    @staticmethod
    def _page_from_inline_override(override) -> "Page":
        """Build the in-memory Page for a one-off (inline) override.

        Nothing here is persisted: the Page exists only so the override's
        content goes through the same template render path a saved page uses
        (issue #1787). Bad line_metadata is dropped rather than raised — a
        one-off with unusable metadata should still reach the board.
        """
        line_metadata = None
        if override.line_metadata:
            try:
                line_metadata = [LineMetadata(**m) for m in override.line_metadata]
            except (TypeError, ValueError) as e:
                logger.warning(f"Ignoring invalid line_metadata on one-off override: {e}")

        return Page(
            id=ADHOC_PAGE_ID,
            name="One-off",
            type="template",
            template=override.template,
            line_metadata=line_metadata,
            device_type=override.device_type or DEFAULT_DEVICE_TYPE,
            notes_wide=override.notes_wide or 1,
            notes_tall=override.notes_tall or 1,
            grid_rows=getattr(override, "grid_rows", None),
            grid_cols=getattr(override, "grid_cols", None),
        )

    def _send_blank_board(self, rt: BoardRuntime | None = None, *, wait: bool = True) -> bool:
        """Send a fully blank board when a temporary override expires with revert_mode='blank'."""
        rt = rt if rt is not None else self._ensure_primary_runtime()
        if rt is None or rt.client is None:
            logger.warning("Board client not initialized")
            return False

        geometry = self._runtime_geometry(rt)
        device_type = geometry.device_type
        dims = resolve_dimensions(*geometry)
        board_array = [[BoardChars.SPACE] * dims.cols for _ in range(dims.rows)]

        settings_service = get_settings_service()
        system_transition = settings_service.get_transition_settings(rt.board_id)

        client = rt.client
        sink = self._error_sink()

        def _after_blank_send(success: bool, was_sent: bool, exc: Exception | None) -> bool:
            if exc is not None:
                return self._send_exception_fallout(rt, rt.board_id, exc, sink)
            if success:
                rt.last_active_page_content = None
                rt.last_active_page_id = None
                # Engine-owned write: the board no longer shows out-of-band
                # content (issue #1831).
                rt.content_delivered()
                logger.info("Temporary override expired (blank) - board cleared")
                if was_sent:
                    self.request_board_refresh()
            else:
                logger.error("Failed to send blank board after temporary override expiry")
            return success

        return self._dispatch_send(
            rt,
            rt.board_id,
            key=("blank",),
            send=lambda: client.render(
                board_array,
                strategy=system_transition.strategy,
                step_interval_ms=system_transition.step_interval_ms,
                step_size=system_transition.step_size,
                device_type=device_type,
            ),
            on_complete=_after_blank_send,
            wait=wait,
            sink=sink,
        )

    # ------------------------------------------------------------------ #
    # Silence-mode helpers
    # ------------------------------------------------------------------ #

    def _runtime_geometry(self, rt: BoardRuntime | None) -> Geometry:
        """Geometry of the board *rt* drives (the primary when it has no id).

        Out-of-band sends (blank-on-expiry, trigger content) are sized to the
        board they land on. They used to take a flagship-or-Note type from the
        first board, so a note-array or panel board got a 6x22 grid.
        """
        board_id = getattr(rt, "board_id", None) if rt is not None else None
        return self._silence_geometry(self._board_dict_for(board_id), is_primary=True)

    def _silence_baseline(self, key: str, board_id=None) -> bool:
        """What the boundary detector last knew about one board's silence.

        Prefers the detector's own snapshot, then the board runtime's
        ``last_silence_mode_active`` latch — the flag
        ``check_and_send_for_board`` writes on *every* exit path, including the
        pause short-circuit and every render failure (issue #1740). Without the
        latch fallback, an install that boots **inside** its silence window
        reports a boundary on the detector's very first pass and forces one
        spurious extra update, because the initial
        ``check_and_send_active_page()`` has already handled it.
        """
        if key in self._last_silence_snapshot:
            return self._last_silence_snapshot[key]
        # Runtimes are keyed by the raw board id, which is not always a string
        # (the primary fallback key, or a test double).
        rt = self.runtimes.get(board_id if board_id is not None else key)
        return bool(rt.last_silence_mode_active) if rt is not None else False

    def _silence_state_changed(self) -> bool:
        """True when any board's silence state flipped since the last check.

        Backs the ``run()`` loop's 1-second boundary detector. Silence windows
        are per board (issue #1788), so watching only the primary would leave a
        secondary board's transition waiting for the next poll tick.

        Records the new snapshot, so a change is reported exactly once — a
        board the drive path never touches (a disabled secondary, say) must not
        re-trigger a forced update every second for the whole window.
        """
        snapshot: dict[str, bool] = {}
        try:
            board_ids = [b.get("id") for b in (get_settings_service().get_board_settings().boards or []) if b.get("id")]
        except Exception as e:
            logger.debug(f"Silence boundary check failed to read boards: {e}")
            board_ids = []
        if not board_ids:
            board_ids = [self._primary_board_id]

        for board_id in board_ids:
            key = str(board_id)
            try:
                snapshot[key] = bool(Config.is_silence_mode_active(board_id))
            except Exception as e:
                logger.debug(f"Silence boundary check failed for board {board_id}: {e}")
                snapshot[key] = self._silence_baseline(key, board_id)

        baselines = {str(bid): self._silence_baseline(str(bid), bid) for bid in board_ids}
        changed = any(active != baselines[bid] for bid, active in snapshot.items())
        if changed:
            logger.debug(
                "Silence boundary crossed (now=%s, was=%s) - forcing immediate update",
                snapshot,
                self._last_silence_snapshot,
            )
        self._last_silence_snapshot = snapshot
        return changed

    def _silence_geometry(self, board: dict | None, *, is_primary: bool) -> Geometry:
        """Resolve the :class:`Geometry` for a board's silence display.

        Secondary boards carry their own settings dict. The primary is driven
        with ``board=None``, so its geometry comes from the first configured
        board — including its note-array grid, which the old primary path
        hardcoded to 1x1 (issue #1788).
        """
        if board is None and is_primary:
            try:
                boards = get_settings_service().get_board_settings().boards or []
                if boards and isinstance(boards[0], dict):
                    board = boards[0]
            except Exception as e:
                logger.warning("Could not determine device type from board settings: %s", e)
        if not isinstance(board, dict):
            return Geometry(DEFAULT_DEVICE_TYPE)
        geometry = geometry_of(board)
        try:
            resolve_dimensions(*geometry)
        except ValueError:
            return Geometry(DEFAULT_DEVICE_TYPE)
        return geometry

    def _build_silence_indicator_array(
        self,
        device_type: str,
        notes_wide: int = 1,
        notes_tall: int = 1,
        silence_config: dict | None = None,
        *,
        grid_rows: int | None = None,
        grid_cols: int | None = None,
    ):
        """Build a clean board array with the silence indicator text centered.

        Sized via resolve_dimensions so it fits the Note (15 cols), the
        Flagship (22 cols), and any note-array or panel grid without overlaying content.

        ``silence_config`` is the target board's resolved silence settings
        (issue #1788); omitted falls back to the install-wide values.
        """
        if silence_config is None:
            silence_config = Config.silence_config_for()
        dims = resolve_dimensions(device_type, notes_wide, notes_tall, grid_rows, grid_cols)
        board_array = [[BoardChars.SPACE] * dims.cols for _ in range(dims.rows)]

        indicator = silence_config["indicator_text"]
        # Truncate to fit if a future device is narrower.
        text = indicator[: dims.cols]

        position = silence_config["indicator_position"]
        if position == "top-left":
            row, start_col = 0, 0
        elif position == "top-right":
            row, start_col = 0, max(0, dims.cols - len(text))
        elif position == "bottom-left":
            row, start_col = dims.rows - 1, 0
        elif position == "bottom-right":
            row, start_col = dims.rows - 1, max(0, dims.cols - len(text))
        else:  # center (default)
            row = dims.rows // 2
            start_col = max(0, (dims.cols - len(text)) // 2)
        for i, char in enumerate(text):
            char_code = BoardChars.get_char_code(char)
            if char_code is not None:
                board_array[row][start_col + i] = char_code
        return board_array

    def _send_silence_indicator(
        self,
        page_device_type: str,
        rt: BoardRuntime | None = None,
        notes_wide: int = 1,
        notes_tall: int = 1,
        silence_config: dict | None = None,
        *,
        grid_rows: int | None = None,
        grid_cols: int | None = None,
        wait: bool = True,
    ) -> bool:
        """Send a clean indicator-only board sized for the device."""
        rt = rt if rt is not None else self._ensure_primary_runtime()
        if rt is None or rt.client is None:
            logger.warning("Board client not initialized")
            return False

        # ``snoozing_message_sent`` latches only when the worker completes
        # the send, so an engine pass during a slow indicator delivery must
        # not enqueue it again (issue #1755). Engine passes only — a direct
        # wait=True caller re-sends exactly as the inline render did.
        if not wait and self._send_in_flight(rt, ("silence",)):
            logger.debug("Board %s: silence send already in flight, skipping re-enqueue", rt.board_id)
            return False

        # Every caller now resolves the TARGET BOARD's geometry via
        # _silence_geometry (issue #1788), so it is used verbatim. The old
        # primary-only override collapsed a note-array primary down to
        # "flagship".
        device_type = page_device_type
        logger.info(f"⏸️  Entering silence mode (indicator) - displaying indicator for {device_type}")

        settings_service = get_settings_service()
        system_transition = settings_service.get_transition_settings(rt.board_id)
        board_array = self._build_silence_indicator_array(
            device_type, notes_wide, notes_tall, silence_config, grid_rows=grid_rows, grid_cols=grid_cols
        )

        client = rt.client
        sink = self._error_sink()

        def _after_indicator_send(success: bool, was_sent: bool, exc: Exception | None) -> bool:
            if exc is not None:
                return self._send_exception_fallout(rt, rt.board_id, exc, sink)
            if success:
                rt.last_active_page_content = "snoozing"
                rt.last_active_page_id = "__silence__"
                # Engine-owned write (issue #1831).
                rt.content_delivered()
                rt.last_silence_mode_active = True
                rt.snoozing_message_sent = True
                logger.info("🔇 Silence mode active - further updates blocked until silence ends")
                return was_sent

            logger.error("Failed to send silence indicator to board")
            return False

        return self._dispatch_send(
            rt,
            rt.board_id,
            key=("silence",),
            send=lambda: client.render(
                board_array,
                strategy=system_transition.strategy,
                step_interval_ms=system_transition.step_interval_ms,
                step_size=system_transition.step_size,
                device_type=device_type,
            ),
            on_complete=_after_indicator_send,
            wait=wait,
            sink=sink,
        )

    def _send_silence_page(
        self,
        rt: BoardRuntime | None = None,
        silence_config: dict | None = None,
        device_type: str | None = None,
        notes_wide: int = 1,
        notes_tall: int = 1,
        *,
        grid_rows: int | None = None,
        grid_cols: int | None = None,
        board: dict | None = None,
        contexts: dict[str, dict] | None = None,
        wait: bool = True,
    ) -> bool:
        """Render the target board's silence page once and freeze it there.

        Variables in the page are rendered with the values present at the
        moment silence begins; the board is not refreshed afterwards.

        The array is sized to the **board**, never to the page's own declared
        device type (issue #1788): a 22x6 Flagship page used to be handed to a
        15x3 Note client verbatim. ``device_type``/``notes_wide``/``notes_tall``
        come from :meth:`_silence_geometry`; omitted, they fall back to the
        primary board's geometry. That same geometry sizes the SNOOZING
        indicator this method falls back to.

        ``board`` is the destination board dict, used to gate the page against
        the board's geometry (issue #1748). ``None`` means "cannot validate,
        don't block", matching the normal send path.
        """
        rt = rt if rt is not None else self._ensure_primary_runtime()
        if rt is None or rt.client is None:
            logger.warning("Board client not initialized")
            return False

        # Same in-flight guard as the indicator (issue #1755): the snoozing
        # latch is written by the worker, so an engine pass during a slow
        # silence delivery must not enqueue the page again.
        if not wait and self._send_in_flight(rt, ("silence",)):
            logger.debug("Board %s: silence send already in flight, skipping re-enqueue", rt.board_id)
            return False

        if silence_config is None:
            silence_config = Config.silence_config_for(rt.board_id)
        if device_type is None:
            device_type, notes_wide, notes_tall, grid_rows, grid_cols = self._silence_geometry(None, is_primary=True)

        page_id = silence_config["page_id"]
        page_service = get_page_service()
        page = page_service.get_page(page_id) if page_id else None

        if not page:
            logger.warning(
                "Silence mode 'page' selected but page %r not found - falling back to indicator",
                page_id,
            )
            return self._send_silence_indicator(
                device_type, rt, notes_wide, notes_tall, silence_config, grid_rows=grid_rows, grid_cols=grid_cols
            )

        # --- Silence-page geometry gate (issue #1748) ---
        # The silence page id is per-board config, but the page it names is
        # global, so a flagship silence page would be pushed at a Note board
        # - the same page-vs-board mismatch this issue fixes on the normal send
        # path, reached through a different door. Fall back to the board-sized
        # SNOOZING indicator (as this method already does for a missing or
        # unrenderable page) so the board still shows that it is snoozing,
        # rather than showing a cropped page or nothing at all.
        if board is not None and not pages_compatible_with_board(page, board):
            logger.warning(
                "Board %s: silence page %s size %s does not match board size %s - using indicator instead",
                rt.board_id or "(default)",
                page.id,
                size_key(*geometry_of(page)),
                _board_size_key(board),
            )
            return self._send_silence_indicator(
                device_type, rt, notes_wide, notes_tall, silence_config, grid_rows=grid_rows, grid_cols=grid_cols
            )

        logger.info(f"⏸️  Entering silence mode (page) - displaying {page.id}")

        result = page_service.preview_page(page.id, force_refresh=True, contexts=contexts, **_extended_kw(rt.client))
        if not result or not result.available:
            logger.warning("Silence page %s could not be rendered - falling back to indicator", page.id)
            return self._send_silence_indicator(
                device_type, rt, notes_wide, notes_tall, silence_config, grid_rows=grid_rows, grid_cols=grid_cols
            )

        settings_service = get_settings_service()
        resolved = page_transition(
            settings_service.get_transition_settings(rt.board_id), page, runs=_driver_runs(rt.client)
        )
        strategy, interval_ms, step_size = resolved.strategy, resolved.step_interval_ms, resolved.step_size

        dims = resolve_dimensions(device_type, notes_wide, notes_tall, grid_rows, grid_cols)
        client = rt.client
        board_array, rich = _project(client, result.formatted, dims.rows, dims.cols, _result_layers(result))
        sink = self._error_sink()
        formatted = _content_key(result)
        page_ref = page.id

        def _after_silence_page_send(success: bool, was_sent: bool, exc: Exception | None) -> bool:
            if exc is not None:
                return self._send_exception_fallout(rt, rt.board_id, exc, sink)
            if success:
                rt.last_active_page_content = formatted
                rt.last_active_page_id = f"__silence_page__:{page_ref}"
                # Engine-owned write (issue #1831).
                rt.content_delivered()
                rt.last_silence_mode_active = True
                rt.snoozing_message_sent = True
                logger.info("🔇 Silence page sent - further updates blocked until silence ends")
                return was_sent

            logger.error("Failed to send silence page to board")
            return False

        return self._dispatch_send(
            rt,
            rt.board_id,
            key=("silence",),
            send=lambda: client.render(
                board_array,
                strategy=strategy,
                step_interval_ms=interval_ms,
                step_size=step_size,
                device_type=device_type,
                **rich,
            ),
            on_complete=_after_silence_page_send,
            wait=wait,
            sink=sink,
        )

    def _check_trigger_override(self) -> str | None:
        """The trigger-input stage: evaluate trigger plugins, return override content.

        Evaluates ``check_triggers()`` for every enabled trigger-capable
        plugin via the TriggerService and resolves the highest-priority
        active trigger to board content (the plugin's configured
        trigger_page_id rendered with the trigger's data, else its built-in
        formatted display). ``check_triggers()`` reads the plugin's own
        cached fetch data — kept fresh because #1751 unions trigger plugins
        into every engine fetch — so this stage itself fetches nothing.

        Returns:
            Formatted text content from the highest-priority active trigger,
            or None if no triggers are active.
        """
        try:
            from .plugins.registry import get_plugin_registry

            registry = get_plugin_registry()
            trigger_service = get_trigger_service()

            # Evaluate triggers for all enabled trigger-capable plugins
            for _plugin_id, plugin in registry.trigger_plugins.items():
                trigger_service.check_plugin_triggers(plugin)

            active = trigger_service.get_active_trigger()
            if active is None:
                return None

            # If the plugin has a trigger_page_id configured, render that page
            # with the trigger's data as template context instead of the hard-coded display.
            plugin = registry.get_plugin(active.plugin_id)
            if plugin:
                trigger_page_id = plugin.config.get("trigger_page_id")
                if trigger_page_id:
                    from .pages.service import get_page_service

                    page_service = get_page_service()
                    page = page_service.get_page(trigger_page_id)
                    if page and page.type == "template":
                        context = {active.plugin_id: active.data} if active.data else None
                        result = page_service.render_page(page, context=context)
                        if result.available and result.formatted:
                            return result.formatted

            # Fall back to the plugin's built-in formatted display
            if active.formatted_lines:
                return "\n".join(active.formatted_lines)
            if active.message:
                return active.message
            return None
        except Exception as e:
            logger.error(f"Error checking triggers: {e}")
            return None

    @staticmethod
    def _discard_held_send(board_id, why: str) -> None:
        """Drop the send held during silence for *board_id*, saying why (#1944)."""
        from src import silence_queue

        if silence_queue.discard(board_id):
            logger.info("Discarding message held during silence: board %s %s", board_id, why)

    def _held_send_content(self, held, rt: BoardRuntime) -> str | None:
        """The board text a held send paints now, or ``None`` when it cannot render.

        A held page or display is an intent: it is rendered fresh here, so the
        morning shows the morning's data. Text is word-wrapped to this
        board's geometry and character set (it used to be painted unwrapped,
        so everything past the first row was cut off).
        """
        from .board_chars import characters_to_message
        from .outputs.cells import charset_extended_markup
        from .text_to_board import wrap_message_text

        if held.kind == "text":
            dims = resolve_dimensions(*self._runtime_geometry(rt))
            return wrap_message_text(
                str(held.payload),
                rows=dims.rows,
                cols=dims.cols,
                extended_markup=charset_extended_markup(output_character_set(rt.client)),
            )
        if held.kind == "lines":
            return "\n".join(str(line) for line in held.payload)
        if held.kind == "grid":
            characters = (held.payload or {}).get("characters") if isinstance(held.payload, dict) else None
            return characters_to_message(characters) if characters else None
        if held.kind == "page":
            result = get_page_service().preview_page(str(held.payload), force_refresh=True)
            return result.formatted if result is not None and result.available else None
        if held.kind == "display":
            from .displays.service import get_display_service

            result = get_display_service().get_display(str(held.payload))
            return result.formatted if result is not None and result.available else None
        return None

    def _deliver_held_send(self, held, rt: BoardRuntime, *, wait: bool = True) -> bool:
        """Paint the send held during silence; forget it only once it lands."""
        from src import silence_queue

        board_id = held.board_id
        try:
            content = self._held_send_content(held, rt)
        except Exception as e:
            logger.warning("Could not render the %s held during silence for board %s: %s", held.kind, board_id, e)
            content = None
        if content is None:
            logger.warning(
                "Discarding message held during silence: board %s's %s %r can no longer be rendered",
                board_id,
                held.kind,
                held.payload,
            )
            silence_queue.discard(board_id)
            return False
        if content == rt.last_active_page_content:
            # Already on the board: nothing left to deliver.
            silence_queue.discard(board_id)
            return False
        logger.info("Showing message held during silence on board %s", board_id)
        # The adoption block in the page pass matches on this exact string.
        rt.silence_queued_shown = content
        return self._send_trigger_content(content, rt, wait=wait, on_success=lambda: silence_queue.discard(board_id))

    def _send_trigger_content(
        self,
        content: str,
        rt: BoardRuntime | None = None,
        *,
        wait: bool = True,
        on_success=None,
    ) -> bool:
        """Send trigger content to the board (primary board).

        Returns True if the content was sent successfully. ``on_success``
        runs once the send reports success (the held-send delivery uses it
        to forget the entry only when it actually landed).
        """
        rt = rt if rt is not None else self._ensure_primary_runtime()
        if rt is None or rt.client is None:
            logger.warning("Board client not initialized")
            return False

        if content == rt.last_active_page_content:
            logger.debug("Trigger content unchanged, skipping send")
            return False

        # In-flight half of the dedupe above (issue #1755): the cache is only
        # written when the worker finishes, so engine passes must not enqueue
        # the same trigger frame again while it is still being delivered.
        if not wait and self._send_in_flight(rt, ("trigger", content)):
            logger.debug("Trigger content already in flight, skipping re-enqueue")
            return False

        logger.info("Sending triggered message to board")
        settings_service = get_settings_service()
        system_transition = settings_service.get_transition_settings(rt.board_id)

        geometry = self._runtime_geometry(rt)
        device_type = geometry.device_type
        dims = resolve_dimensions(*geometry)
        client = rt.client
        board_array, rich = _project(client, content, dims.rows, dims.cols)
        sink = self._error_sink()

        def _after_trigger_send(success: bool, was_sent: bool, exc: Exception | None) -> bool:
            if exc is not None:
                return self._send_exception_fallout(rt, rt.board_id, exc, sink)
            if success:
                rt.last_active_page_content = content
                rt.last_active_page_id = "__trigger__"
                # Engine-owned write (issue #1831).
                rt.content_delivered()
                if on_success is not None:
                    on_success()
                if was_sent:
                    logger.info("Triggered message sent to board")
                return was_sent
            logger.error("Failed to send triggered message to board")
            return False

        return self._dispatch_send(
            rt,
            rt.board_id,
            key=("trigger", content),
            send=lambda: client.render(
                board_array,
                strategy=system_transition.strategy,
                step_interval_ms=system_transition.step_interval_ms,
                step_size=system_transition.step_size,
                device_type=device_type,
                **rich,
            ),
            on_complete=_after_trigger_send,
            wait=wait,
            sink=sink,
        )

    def _get_active_ref_id(self, board_id: str | None = None) -> str | None:
        """Return the raw active-page/collection reference (before collection resolution)."""
        if board_id is None:
            board_id = self._get_first_board_id()
        return _schedule_or_manual_ref(board_id, self.runtime_for(board_id))[0]

    def _boards_due_for_refresh(self, now: float) -> set[str]:
        """Evaluate every board's live interval without sharing cadence gates."""
        settings = get_settings_service()
        due = set()
        for rt in self.runtimes.values():
            try:
                interval = settings.get_polling_interval(board_id=rt.board_id)
            except ValueError:
                continue  # settings removal can precede runtime teardown
            if rt.last_refresh_at is None or now - rt.last_refresh_at >= interval:
                due.add(rt.board_id)
                rt.last_refresh_at = now
        return due

    def run(self):
        """Run the main service loop."""
        self.running = True

        if not self.vb_client and not self.initialize():
            logger.error("Initialization failed")
            return

        schedule.clear()

        settings_service = get_settings_service()

        # Engine passes are fire-and-forget (issue #1755): the tick only
        # enqueues each board's send on its worker, so one board's long
        # transition cannot stall the other boards, the 1 Hz silence
        # detector, or collection rotation.
        def engine_pass(board_ids=None) -> bool:
            if board_ids is None:
                return self.check_and_send_active_page(wait=False)
            return self.check_and_send_active_page(wait=False, board_ids=board_ids)

        logger.info("Sending initial active page...")
        engine_pass()
        started = time.time()
        for rt in self.runtimes.values():
            rt.last_refresh_at = started

        logger.info("Service started, waiting for scheduled updates...")
        try:
            while self.running:
                schedule.run_pending()
                refresh_due = self._boards_due_for_refresh(time.time())
                if refresh_due:
                    engine_pass(refresh_due)

                # A cheap silence-boundary check each second catches a
                # transition promptly even when a board's content refresh
                # interval is long. Windows are per board
                # (issue #1788), so ANY board flipping forces the update.
                if self._silence_state_changed():
                    engine_pass()

                # When a collection is active, poll at its mode-specific cadence:
                # time-mode aligns with the next page boundary; variable-mode uses
                # the configured poll_seconds. Each board owns its gate so a
                # secondary collection never depends on the primary selection.
                now = time.time()
                self._ensure_primary_runtime()
                collection_due = set()
                generation = get_collection_service().generation
                for rt in list(self.runtimes.values()):
                    board_id = self._get_first_board_id() if rt is self._primary_runtime() else rt.board_id
                    if rt.collection_generation != generation:
                        # An accepted edit may shorten the cadence while the
                        # old deadline is still far in the future. Checked
                        # only when a collection changed, not on every tick
                        # (schedule evaluation for every board at 1 Hz).
                        rt.collection_generation = generation
                        try:
                            if settings_service.is_paused(board_id=board_id) is not True:
                                ref_id = self._get_active_ref_id(board_id)
                                if ref_id and is_collection_id(ref_id):
                                    secs = get_collection_service().seconds_until_next_check(ref_id, now)
                                    if secs is not None:
                                        rt.next_collection_check = min(rt.next_collection_check, now + max(1, secs))
                        except Exception:
                            logger.exception("Board %s: could not refresh the collection deadline", board_id)
                    if now < rt.next_collection_check:
                        continue
                    try:
                        rt.next_collection_check = now + settings_service.get_polling_interval(board_id=board_id)
                    except ValueError:
                        continue  # removed while runtime workers stop
                    if settings_service.is_paused(board_id=board_id) is True:
                        continue
                    ref_id = self._get_active_ref_id(board_id)
                    if ref_id and is_collection_id(ref_id):
                        secs = get_collection_service().seconds_until_next_check(ref_id, now)
                        if secs is not None:
                            collection_due.add(board_id)
                            rt.next_collection_check = now + max(1, secs)
                # Coalesce coincident boundaries into one shared-context pass.
                if collection_due:
                    engine_pass(collection_due)
                time.sleep(1)
                # A page change woke the engine: its pass runs on this step.
                if self.take_wake():
                    engine_pass()
        except KeyboardInterrupt:
            logger.info("Keyboard interrupt received")
        finally:
            logger.info("Service stopped")


def main():
    """Main entry point (standalone mode only, not used under uvicorn)."""
    service = DisplayService()
    signal.signal(signal.SIGINT, lambda s, f: _stop_service(service))
    signal.signal(signal.SIGTERM, lambda s, f: _stop_service(service))
    service.run()


def _stop_service(service):
    logger.info("Received shutdown signal, stopping gracefully...")
    service.running = False


# Aliases for the display service class
FiestaBoardDisplayService = DisplayService
# Backward compatibility alias
FiestaboardDisplayService = DisplayService


if __name__ == "__main__":
    main()
