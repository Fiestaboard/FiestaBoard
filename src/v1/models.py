"""Wire models unique to the ``/v1`` surface.

v1 is an adapter, so most of it reuses the models the domains already
publish — ``Page``, ``ScheduleEntry``/``ScheduleResponse``, ``Collection``,
``PluginDetail``, ``TemplateRenderResponse``, ``HealthResponse``,
``StatusResponse``. What lives here is only the genuinely new shapes: the
merged board view, the one message body that replaced five write endpoints,
and the two merged catalogues.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StrictBool, StrictInt, model_validator

from src.canvas.schemas import CanvasLayerModel
from src.outputs.drawing import BoardDrawing, DrawingFeatures  # noqa: F401 - re-exported (H3's home)
from src.outputs.health import HealthSummary

#: Highest valid flap code. 0-71 covers blank, the alphabet, digits,
#: punctuation and the eight colour tiles.
MAX_CHARACTER_CODE = 71

#: One flap. ``StrictInt`` because ``isinstance(True, int)`` is true, and a
#: JSON ``true`` silently filling a board with code 1 is exactly the hole the
#: debug endpoint's hand-rolled check left open (#1887 review).
FlapCode = Annotated[StrictInt, Field(ge=0, le=MAX_CHARACTER_CODE)]

#: Revert behaviour when a timed message expires, mirroring
#: ``VALID_REVERT_MODES`` in :mod:`src.settings.service`.
RevertMode = Literal["schedule", "page", "blank"]


class BoardSummary(BaseModel):
    """One board, as a consumer needs to see it.

    A deliberate projection, not the stored entry: ``GET /settings/board``
    serves connection credentials (masked) and per-tile wiring, none of which
    a consumer writing to a board has any use for.
    """

    id: str = Field(description="The board's stable id. Usable anywhere {board} appears in a v1 path.")
    name: str = Field(description="Human-readable board name, as set in Settings.")
    device_type: str = Field(description='Board hardware: "flagship", "note", or "note_array".')
    rows: int = Field(description="Grid height in flaps.")
    cols: int = Field(description="Grid width in flaps.")
    is_primary: bool = Field(description='True for the board that the alias "primary" resolves to.')
    paused: bool = Field(description="While true, FiestaBoard writes nothing to this board from any code path.")
    schedule_enabled: bool = Field(description="Whether this board follows its schedule rather than a fixed page.")
    auto_restore: bool = Field(
        description=(
            "Whether FiestaBoard puts this board's content back when another app overwrites it. "
            "Detected by reading the board back, or by a device that reports another client wrote it."
        ),
    )
    output: str = Field(
        description=(
            'The output that drives this board: "vestaboard" (a Vestaboard, local or cloud) or "fiestapanel" '
            "(a FiestaPanel TV). More outputs may appear as they are installed."
        )
    )
    device_model: str | None = Field(
        default=None,
        description=(
            'The FiestaUI device model the board is drawn as (e.g. "vestaboard_flagship", "divoom_pixoo64"). '
            "Null when it is not known (a FiestaPanel, for now)."
        ),
    )
    charset: str | None = Field(
        default=None,
        description=(
            'The character set the board draws with, a FiestaUI id (e.g. "vestaboard_v1", "led_3x5"). '
            "Null when it is not known."
        ),
    )


class BoardListResponse(BaseModel):
    """``GET /v1/boards``."""

    boards: list[BoardSummary]
    total: int


ChangeReason = Literal["override_ends", "schedule", "silence_starts", "silence_ends", "collection"]


class UpcomingChange(BaseModel):
    """One predicted change on a board (``BoardDetail.upcoming_changes``)."""

    at: str = Field(description="When it happens (ISO 8601 UTC, whole seconds).")
    reason: ChangeReason = Field(description="Why, as in ``next_change_reason``.")
    page_id: str | None = Field(
        default=None,
        description="The page or collection in force after it, when the hub can know it.",
    )


class BoardDetail(BoardSummary):
    """One board plus what is on it right now.

    The merge named in the design: ``GET /board/current-message`` (what the
    flaps show), ``GET /settings/active-page`` (the sticky manual selection)
    and ``GET /schedules/active/page`` (what the schedule says) answered as
    one document, because "what is this board doing" is one question.
    """

    characters: list[list[int]] | None = Field(
        default=None,
        description="The flap codes currently on the board, or null if nothing has been sent to it yet.",
    )
    text: str | None = Field(
        default=None,
        description="``characters`` decoded back to text, for reading. Null when ``characters`` is null.",
    )
    expected_characters: list[list[int]] | None = Field(
        default=None,
        description=(
            "The flap grid FiestaBoard last sent to this board. When it differs from ``characters`` the board "
            "has drifted from what was sent — a flap that did not turn, or something else writing to the board. "
            "Null until this instance has sent anything."
        ),
    )
    read_at: str | None = Field(
        default=None,
        description="When ``characters`` was read from the board (ISO 8601). Null for a live read.",
    )
    active_page_id: str | None = Field(
        default=None,
        description="The page or collection pinned to this board by hand, if any.",
    )
    scheduled_page_id: str | None = Field(
        default=None,
        description="The page the schedule selects for right now. Null when scheduling is off or nothing matches.",
    )
    resolved_page_id: str | None = Field(
        default=None,
        description="The page actually being displayed, with any collection resolved to a member page.",
    )
    resolved_next_check_seconds: int | None = Field(
        default=None,
        description=(
            "Seconds until ``resolved_page_id`` may change on its own, when it came from a collection that "
            "rotates. Poll again after this long rather than on a guessed timer. Null for a plain page and for "
            "a collection that cannot rotate."
        ),
    )
    source: Literal["override", "manual", "schedule", "none"] = Field(
        description=(
            "Where ``resolved_page_id`` came from, by the display engine's own order: a running timed message "
            "(``override``; ``resolved_page_id`` is null for composed text), the schedule while Schedule Mode is "
            "on, else the page pinned by hand (``manual``)."
        ),
    )
    default_page_id: str | None = Field(
        default=None,
        description="The page shown when the schedule has a gap.",
    )
    override_expires_at: str | None = Field(
        default=None,
        description=(
            "When this board's active timed message expires (ISO 8601), or null if none is running. "
            "Null after expiry even while the display engine still has a pending revert."
        ),
    )
    next_change_at: str | None = Field(
        default=None,
        description=(
            "When this board is next expected to change (ISO 8601 UTC, whole seconds): its override ends, its "
            "schedule hands over to a different page, its quiet hours start or end, or the collection showing "
            "rotates. Null when paused or when nothing changes within 8 days. Plugin triggers are never "
            "predicted."
        ),
    )
    next_change_reason: Literal["override_ends", "schedule", "silence_starts", "silence_ends", "collection"] | None = (
        Field(default=None, description="Why next_change_at is when it is. Null exactly when next_change_at is.")
    )
    next_page_id: str | None = Field(
        default=None,
        description=(
            "The page or collection in force after next_change_at, when the hub can know it; null when it "
            "cannot (a collection rotation, a blank revert, a quiet-hours indicator)."
        ),
    )
    schedule_next_change_at: str | None = Field(
        default=None,
        description=(
            "When this board's schedule next hands over to a different page (ISO 8601 UTC, whole seconds), "
            "as if no override were running and ignoring quiet hours. Unlike next_change_at it stays known "
            "while an override runs, so a replacing override can hold until it. Null in manual mode, while "
            "paused, or when nothing changes within 8 days."
        ),
    )
    schedule_next_page_id: str | None = Field(
        default=None,
        description="The page or collection the schedule names after schedule_next_change_at; null in a gap.",
    )
    upcoming_changes: list[UpcomingChange] = Field(
        default_factory=list,
        description=(
            "Up to three predicted changes, earliest first. The first is next_change_at; each later one follows "
            "the hub's rules from the one before: quiet hours starting and ending, and the schedule's hand-overs "
            "outside them (a hand-over inside quiet hours is not shown on the board, so it is not listed). A running "
            "override's own collection rotation ends the list, as does the 8-day horizon. Empty when "
            "next_change_at is null."
        ),
    )
    override_page_id: str | None = Field(
        default=None,
        description=(
            "The page or collection this board's active override shows, or null for a composed message or "
            "when no override is running."
        ),
    )
    override_started_at: str | None = Field(
        default=None,
        description=(
            "When this board's active override began (ISO 8601), or null if none is running. A replaced "
            "override has a new value, so it identifies one run (for a Live Activity or Live Update). "
            "Null after expiry even while the display engine still has a pending revert."
        ),
    )
    health: HealthSummary = Field(
        default_factory=HealthSummary,
        description=(
            "When the hub last reached this board (last_connected_at, latency_ms), when a frame last landed "
            "(last_update_at), and the last failed contact (last_error_at, last_error); these survive a hub restart. "
            "reachable says whether this hub process last reached the board or failed to, and breaker_open whether "
            "writes are held back after repeated failures."
        ),
    )
    drawing: BoardDrawing = Field(
        description=(
            "What this board's display can draw (lowercase, colored text, highlights, tiles, icons, any color, "
            "solid shapes, pixel canvases), with the color model, LED text face, icon names and pixel size an "
            "editor's tools need."
        ),
    )
    layers: list[CanvasLayerModel] | None = Field(
        default=None,
        description=(
            "A pixel-matrix board only: the page's pixel canvases on the frame it shows, drawn over "
            "``characters`` (``{x, y, width, height, rgba}``, rgba base64 RGBA; ``[]`` for none). Null on any "
            "other board."
        ),
    )


class BoardUpdate(BaseModel):
    """``PATCH /v1/boards/{board}`` — every field optional, only what you send is applied."""

    name: str | None = Field(default=None, min_length=1, max_length=100, description="Rename the board.")
    paused: StrictBool | None = Field(
        default=None,
        description="Pause or resume the board. While paused nothing is written to it from any code path.",
    )
    schedule_enabled: StrictBool | None = Field(
        default=None,
        description="Turn this board's schedule on or off.",
    )
    auto_restore: StrictBool | None = Field(
        default=None,
        description=(
            "Turn off to let another app keep this board after it overwrites FiestaBoard's content; "
            "on (the default) puts the content back."
        ),
    )
    default_page_id: str | None = Field(
        default=None,
        description="Page shown when the schedule has a gap. Send null to clear it.",
    )


class TransitionOverride(BaseModel):
    """Per-send transition animation, overriding the install's settings."""

    strategy: str | None = Field(default=None, description='Transition strategy name, e.g. "instant" or "wipe".')
    interval_ms: int | None = Field(default=None, ge=0, le=5000, description="Milliseconds between animation steps.")
    step_size: int | None = Field(default=None, ge=1, description="Flaps advanced per animation step.")


IfPaused = Literal["reject", "preview"]


class MessageRequest(BaseModel):
    """``POST /v1/boards/{board}/message`` — the front door.

    Exactly one of ``text``, ``lines``, ``characters``, ``page_id``,
    ``fill``, ``plugin_id`` or ``template`` says *what* to show. Everything else says how
    long and how.
    """

    text: str | None = Field(
        default=None,
        description="Plain text, word-wrapped to the board. Colour and character markers ({red}, {63}) work here.",
    )
    lines: list[str] | None = Field(
        default=None,
        description="One string per board row, laid out without re-wrapping across rows.",
    )
    characters: list[list[FlapCode]] | None = Field(
        default=None,
        description="A raw flap grid, sized exactly to the board. Codes are 0-71.",
    )
    page_id: str | None = Field(
        default=None,
        description="Render a saved page (or collection) and send the result.",
    )
    fill: FlapCode | None = Field(
        default=None,
        description="Fill the whole board with one flap code (0-71). 0 blanks it.",
    )
    plugin_id: str | None = Field(
        default=None,
        description=(
            "Plugin content: fetch this plugin's live data, format it the way the plugin displays itself, "
            "and send the result (#2072)."
        ),
    )
    template: list[str] | None = Field(
        default=None,
        description=(
            "Plugin content: one template line per board row, with plugin variables such as "
            "`{{weather.temperature}}` filled in from live plugin data before sending (#2072)."
        ),
    )

    duration_minutes: int | None = Field(
        default=None,
        ge=1,
        le=480,
        description=(
            "Show this for N minutes, then revert. Omit for a message that stays until something else replaces it."
        ),
    )
    revert_mode: RevertMode | None = Field(
        default=None,
        description='What to show when a timed message expires. Requires duration_minutes. Defaults to "schedule".',
    )
    revert_page_id: str | None = Field(
        default=None,
        description='The page to revert to. Required when revert_mode is "page".',
    )
    transition: TransitionOverride | None = Field(
        default=None,
        description="Override the board's own transition animation for this one send.",
    )
    force: StrictBool = Field(
        default=False,
        description=(
            "Send even when the board already shows this exact content, which is normally skipped. "
            "Does not override silence; that is `override_silence`."
        ),
    )
    override_silence: StrictBool = Field(
        default=False,
        description=(
            "Write even while the board is silenced. Default false: a silenced board answers 409, or 202 with "
            "`held: true` when its silence schedule holds messages until silence ends. Never overrides pause."
        ),
    )
    if_paused: IfPaused = Field(
        default="reject",
        description=(
            'What to do when the board is paused. "reject" (the default) answers 409. "preview" answers 200 with '
            "`sent: false`, a `reason`, and the grid that would have been shown, without writing anything."
        ),
    )

    @model_validator(mode="after")
    def _exactly_one_content_field(self) -> MessageRequest:
        supplied = [
            name
            for name, value in (
                ("text", self.text),
                ("lines", self.lines),
                ("characters", self.characters),
                ("page_id", self.page_id),
                ("fill", self.fill),
                ("plugin_id", self.plugin_id),
                ("template", self.template),
            )
            if value is not None
        ]
        if len(supplied) != 1:
            raise ValueError(
                "Supply exactly one of text, lines, characters, page_id, fill, plugin_id or template "
                f"(got {', '.join(supplied) if supplied else 'none'})"
            )
        return self


class MessageResponse(BaseModel):
    """What a v1 board write actually did.

    ``sent`` is the honest answer, not an acknowledgement: it is false when
    the install's output target is UI-only, when the board already showed
    this exact content, and when a timed message was queued for the display
    loop rather than written on the spot. ``reason`` names which.
    """

    sent: bool = Field(description="True only when flaps were written to the physical board by this request.")
    board_id: str = Field(description="The board this went to, with the 'primary' alias already resolved.")
    characters: list[list[int]] = Field(description="The flap grid this request produced, sent or not.")
    text: str = Field(description="``characters`` decoded back to text, for logs and confirmations.")
    expires_at: str | None = Field(
        default=None,
        description="When a timed message reverts (ISO 8601). Null for a message with no duration.",
    )
    reason: str | None = Field(
        default=None,
        description="Why nothing was written, when sent is false. Null when sent is true.",
    )
    silenced: bool = Field(
        default=False,
        description="True when the board's silence window kept this write off the board.",
    )
    held: bool = Field(
        default=False,
        description="True when the write is held and will be shown when silence ends (HTTP 202).",
    )


class FailedRegion(BaseModel):
    """A rectangle of flaps that did not take a write, in board cells (0-based)."""

    row: int = Field(description="First row of the rectangle.")
    col: int = Field(description="First column of the rectangle.")
    rows: int = Field(description="Height in rows.")
    cols: int = Field(description="Width in columns.")


class PartialWriteDetail(BaseModel):
    """Why a write left the board half-updated."""

    message: str = Field(description="What happened, in a sentence a person can act on.")
    partial: Literal[True] = Field(
        description="Always true: part of the board shows the new content and part still shows the old."
    )
    failed_regions: list[FailedRegion] = Field(
        description="The cells that did not update — for a local note array, each failed Note's 3×15 tile."
    )


class PartialWriteError(BaseModel):
    """The 502 a board write answers when only part of the board updated.

    A local note array is several devices; one tile can fail while the rest
    take their slice. That is neither a success nor a write that changed
    nothing, so the body says exactly which cells did not update. Sending
    the same content again retries only those.
    """

    detail: PartialWriteDetail


class ActivePageRequest(BaseModel):
    """``PUT /v1/boards/{board}/active-page``."""

    page_id: str | None = Field(
        description="Page or collection to pin to this board. Send null to unpin and fall back to the schedule.",
    )
    override_silence: StrictBool = Field(
        default=False,
        description=(
            "Show the page now even while the board is silenced. Default false: the page is pinned and appears "
            "when silence ends."
        ),
    )


class ActivePageResponse(BaseModel):
    """The result of pinning a page to a board."""

    board_id: str
    page_id: str | None = Field(description="What is now pinned. Null means nothing is.")
    sent: bool = Field(description="Whether the new page reached the board immediately.")
    silenced: bool = Field(
        default=False,
        description="True when the board's silence window held the immediate send. The page shows when it ends.",
    )
    reason: str | None = Field(
        default=None,
        description="Why nothing was written although nothing failed (e.g. silence). Null when sent is true.",
    )
    error: str | None = Field(
        default=None,
        description=(
            "Why the page did not reach the board, when ``sent`` is false. The selection is stored either way, "
            "so a 200 here is not on its own proof that anything was displayed (#1791)."
        ),
    )
    warnings: list[str] = Field(
        default_factory=list,
        description="Non-fatal problems, e.g. collection members that do not fit this board.",
    )


class RestoreResponse(BaseModel):
    """The result of restoring what a board should show (#2354).

    Three different things, kept apart on purpose: what FiestaBoard intends
    the board to show (``page_id``), whether that was written (``sent``), and
    what the device actually displays — which no supported board reports back,
    so ``device_observed`` is always false.
    """

    board_id: str = Field(description="The board, with the 'primary' alias already resolved.")
    page_id: str | None = Field(
        default=None,
        description=(
            "The page pinned to this board, if any. A schedule or timed message may take precedence over it; "
            "restore shows whichever the display loop would."
        ),
    )
    sent: bool = Field(description="True when the board accepted the write. Not proof of what it displays.")
    reason: str | None = Field(
        default=None,
        description="Why nothing was written, when sent is false. Null when sent is true.",
    )
    device_observed: bool = Field(
        default=False,
        description=(
            "Always false: no supported board can read back what it displays, so a successful restore confirms "
            "the write was accepted, not that the pixels or flaps changed."
        ),
    )


class PluginEntry(BaseModel):
    """One plugin in the merged catalogue.

    ``GET /plugins`` and ``GET /displays`` are the same registry listing seen
    twice — ``/displays`` is a four-field projection of it. v1 publishes one
    catalogue, with the display projection's ``available`` folded in.
    """

    id: str = Field(description="Plugin id. Usable anywhere {plugin} appears in a v1 path.")
    name: str
    version: str
    description: str = ""
    author: str = ""
    category: str | None = None
    plugin_type: str = Field(default="data", description='"data" for a content source, "transition" for an animation.')
    icon: str | None = None
    enabled: bool = Field(description="Whether this plugin runs and contributes template variables.")
    configured: bool = Field(description="Whether its required settings have been filled in.")


class PluginListResponse(BaseModel):
    """``GET /v1/plugins``."""

    plugins: list[PluginEntry]
    total: int
    enabled_count: int


class PluginUpdate(BaseModel):
    """``PATCH /v1/plugins/{plugin}``.

    Collapses ``POST /plugins/{plugin_id}/enable``,
    ``POST /plugins/{plugin_id}/disable`` and ``PUT /plugins/{plugin_id}/config``
    into one call. ``config`` stays a free-form map on purpose: a typed body would
    reject the ``"***"`` sentinel the API serves in place of a stored secret,
    which is what a client round-trips when it edits one field of a form.
    """

    enabled: StrictBool | None = Field(default=None, description="Enable or disable the plugin.")
    config: dict[str, Any] | None = Field(
        default=None,
        description='Replace the plugin\'s settings. Send "***" for a secret you do not want to change.',
    )


class PluginData(BaseModel):
    """``GET /v1/plugins/{plugin}/data`` — the merge of the raw and formatted reads."""

    plugin_id: str
    available: bool = Field(description="False when the plugin is disabled, unconfigured, or its fetch failed.")
    data: dict[str, Any] | None = Field(default=None, description="The plugin's own variable payload.")
    lines: list[str] = Field(
        default_factory=list,
        description="The plugin's board-ready lines, as GET /displays/{type} served them.",
    )
    text: str = Field(default="", description="``lines`` joined with newlines.")
    error: str | None = Field(default=None, description="Why the data is unavailable, when it is.")


class DisabledPluginSample(BaseModel):
    """One installed-but-off plugin in ``GET /v1/variables``' ``disabled_plugins``."""

    name: str = Field(description="The plugin's display name, e.g. 'Date & Time'.")
    examples: dict[str, str] = Field(
        default_factory=dict, description="Declared example value per scalar field, for Sample previews."
    )


class VariableCatalog(BaseModel):
    """``GET /v1/variables`` — every name a template may use, from both sources.

    Merges ``GET /templates/variables`` (the engine's vocabulary plus the
    static colour, symbol and filter tables) with ``GET
    /plugins/variables/all`` (what installed plugins contribute). They were
    two endpoints answering one question.
    """

    variables: dict[str, list[str]] = Field(description="Variable names grouped by their source namespace.")
    max_lengths: dict[str, int] = Field(description="Longest value each variable can render to, for layout.")
    variable_metadata: dict[str, Any] = Field(default_factory=dict, description="Per-variable descriptions and types.")
    variable_groups: dict[str, Any] = Field(default_factory=dict, description="Display grouping for editors.")
    colors: dict[str, int] = Field(description='Colour names to flap codes, e.g. {"red": 63}.')
    symbols: list[str] = Field(description="Symbol names usable as {sun}, {star} and so on.")
    filters: list[str] = Field(description="Filters usable after a variable, e.g. {{x|pad:5}}.")
    formatting: dict[str, Any] = Field(description="Layout helpers such as fill_space.")
    syntax_examples: dict[str, str] = Field(description="Worked examples of the template syntax.")
    plugin_system_enabled: bool = Field(description="False when the plugin subsystem is unavailable on this install.")
    disabled_plugins: dict[str, DisabledPluginSample] = Field(
        default_factory=dict,
        description=(
            "Installed plugins that are switched off, with their declared example values. Not part of "
            "`variables`: a template that reads one renders `???` until it is turned on."
        ),
    )


class RenderRequest(BaseModel):
    """``POST /v1/render`` — render a template without saving or sending it."""

    template: str | list[str] = Field(
        description="A template string, or one string per board row. A list is padded to the board's height.",
    )
    line_metadata: list[dict[str, Any]] | None = Field(
        default=None,
        description="Per-line alignment and wrap options, one entry per line.",
    )


class InstallSettings(BaseModel):
    """``GET /v1/install`` — the settings that belong to the install, not to any one board."""

    schedule_enabled: bool = Field(
        description=(
            "Whether the install follows its schedule. On an install with boards this is the primary board's "
            "value; on an install with no boards configured yet it is the install-wide flag."
        ),
    )
    default_page_id: str | None = Field(
        default=None,
        description=(
            "The install-wide page shown when the schedule has a gap. A board's own ``default_page_id`` "
            "(``PATCH /v1/boards/{board}``) takes precedence over it for that board."
        ),
    )


class InstallUpdate(BaseModel):
    """``PATCH /v1/install`` — every field optional, only what you send is applied."""

    schedule_enabled: StrictBool | None = Field(
        default=None,
        description="Turn the install's schedule on or off.",
    )
    default_page_id: str | None = Field(
        default=None,
        description="Install-wide page shown when the schedule has a gap. Send null to clear it.",
    )
