"""Wire models for the service surface (Phase 2, Task 8)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from src.outputs.health import HealthSummary


class ApiInfoResponse(BaseModel):
    """``GET /`` — what this server is, for a human poking at the root."""

    name: str
    version: str
    status: str


class HealthResponse(BaseModel):
    """``GET|HEAD /health`` — the liveness probe nginx, Docker and the boot
    gate all use."""

    status: str
    service_running: bool
    version: str
    #: Store files that were unusable at startup and moved aside as
    #: ``<name>.corrupt-<ts>`` (``src/storage/corrupt.py``), until
    #: ``store_quarantine_notice.json`` is removed from the data directory.
    quarantined_stores: list[str] = []


class DiscoverResponse(BaseModel):
    """``GET /discover`` — what fiestaboard.app/find reads to recognise this
    server as a FiestaBoard while it looks around the visitor's network."""

    #: Always ``"FiestaBoard"``; the find page ignores anything else.
    product: str
    version: str
    #: Random and stable per install, so the find page can tell that two
    #: addresses reach the same board. Empty if it could not be stored.
    id: str
    #: The install's friendly name (``general.instance_name``). Empty when
    #: none is set, and always empty while sign-in is required, so an
    #: unauthenticated caller learns nothing ``/health`` does not tell them.
    name: str


class OutputStatusSummary(BaseModel):
    """A board's connection summary, as its output reads the board's
    settings: what the board card's Connected / Not configured badge shows."""

    state: Literal["connected", "not_configured"] = Field(
        description="connected: the board has the details its output needs; not_configured: it does not."
    )
    message: str = Field(default="", description="The output's own words about it, if any.")


class BoardStatus(BaseModel):
    """Per-board runtime state (issue #1244)."""

    configured: bool
    paused: bool
    active_page_id: str | None = None
    #: Why this board failed to get a client at startup, if it did (#1749).
    error: str | None = None
    #: The board's connection summary from its output (plan D13), or None
    #: when the output has nothing to say (a FiestaPanel is always connected).
    output_status: OutputStatusSummary | None = None
    #: When the hub last reached the board, how fast, and the last failure
    #: (H12). All null until the first contact since the hub started.
    health: HealthSummary = HealthSummary()


class StatusResponse(BaseModel):
    """``GET /v1/status`` — the display loop's state plus a per-board breakdown."""

    running: bool
    initialized: bool
    config_summary: dict[str, Any]
    boards: dict[str, BoardStatus] = {}


class ServiceStateResponse(BaseModel):
    """``POST /start`` / ``POST /stop`` — the loop's state after the call.

    ``running`` is the state the caller asked about; ``changed`` says whether
    this request is what put it there, which is what the old
    ``"already_running"`` / ``"not_running"`` status words encoded.
    """

    running: bool
    changed: bool
    message: str


class RefreshRequest(BaseModel):
    """Optional body of ``POST /refresh``.

    ``board_id`` may also arrive as a query parameter; the query wins when
    both are present, which is what the pre-conversion handler did.
    """

    board_id: str | None = None


class RefreshResponse(BaseModel):
    """``POST /refresh`` — what the refresh pass did."""

    message: str
    #: The board that was refreshed; null means "every board, primary first".
    board_id: str | None = None
    #: Whether anything was actually written to a board (unchanged content
    #: and a UI-only output target both leave this False).
    sent: bool


class HeldSendSummary(BaseModel):
    """What a board is holding until silence ends (issue #1944)."""

    #: ``text`` | ``lines`` | ``grid`` | ``page`` | ``display``.
    kind: str
    #: A short human preview (at most 40 characters).
    preview: str
    #: ISO-8601 instant it was held.
    queued_at: str


class SilenceStatusResponse(BaseModel):
    """``GET /silence-status`` — the resolved silence window for one board."""

    enabled: bool
    active: bool
    start_time_utc: str
    end_time_utc: str
    current_time_utc: str
    next_change_utc: str
    #: Wall-clock seconds until the next active/inactive transition; null when
    #: silence is disabled and there is no transition to count down to.
    seconds_until_next_change: int | None = None
    mode: str | None = None
    page_id: str | None = None
    indicator_text: str | None = None
    indicator_position: str | None = None
    #: The board this window describes. Null only when no board is configured.
    board_id: str | None = None
    #: ISO-8601 instant of the next change (now + ``seconds_until_next_change``)
    #: — while ``active``, when silence ends. Null when silence is disabled.
    #: The UI formats it in the viewer's local time (issue #1943).
    ends_at_utc: str | None = None
    #: The board's resolved ``show_queued_on_exit``: a send refused during
    #: silence is held and shown when it ends (issue #1944).
    holds_blocked_sends: bool = False
    #: The send held for this board, if any.
    held: HeldSendSummary | None = None


class SilenceQueueDiscardResponse(BaseModel):
    """``DELETE /silence-queue`` — whether a held send was discarded."""

    board_id: str
    discarded: bool
