"""Request and response models for the ``/settings`` router.

Written by the Phase 2 conventions pass (Task 8). Every ``/settings`` route
declares one of these as its ``response_model``, and every route with a body
takes one instead of a bare ``dict`` — the two rules the conventions ratchet
(``tests/test_api_conventions_ratchet.py``) enforces.

Two conventions carry real weight here and are easy to undo by accident:

**``StrictBool``, never ``bool``.** Pydantic's default (lax) mode coerces
``"yes"``, ``1``, ``"on"`` and ``"true"`` to ``True``. Three endpoints used to
hand-roll ``isinstance(x, bool)`` precisely to refuse those; replacing that
check with a plain ``bool`` field would silently *loosen* the contract while
looking like a conventions win. ``tests/test_settings_contract.py`` pins each
of them with a truthy-string case.

**Partial updates use ``exclude_unset``.** Several setters distinguish "field
omitted" from "field set to null" — ``PUT /settings/transitions`` clears a
strategy with an explicit ``null`` and leaves it alone when the key is absent.
Those handlers read ``request.model_dump(exclude_unset=True)`` rather than the
full dump, so an unset optional field never overwrites stored state with
``None``.
"""

from __future__ import annotations

import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, field_validator

from src.api_deprecation import FLAT_BOARD_FIELDS_NOTE
from src.config import SilenceMode
from src.devices import MAX_TRANSITION_STEP_INTERVAL_MS, DeviceType, HardwareDeviceType
from src.settings.service import (
    BOARD_ANIMATIONS_VALUES,
    BOARD_FLAP_SPEED_VALUES,
    SITE_ANIMATIONS_VALUES,
    VALID_OUTPUT_TARGETS,
    SettingsRestoreNotice,
)

# ---------------------------------------------------------------------------
# MQTT
# ---------------------------------------------------------------------------


class MqttSettingsResponse(BaseModel):
    """MQTT integration settings, password masked."""

    enabled: bool
    broker_host: str
    broker_port: int
    username: str
    password: str
    external_url: str


class MqttSettingsUpdate(BaseModel):
    """Partial MQTT update: omitted fields keep their stored value."""

    enabled: StrictBool | None = None
    broker_host: str | None = None
    broker_port: int | None = Field(default=None, ge=1, le=65535)
    username: str | None = None
    password: str | None = None
    #: Empty clears the "Visit" link; anything else must be an http(s) URL.
    external_url: str | None = Field(default=None, max_length=2048)

    @field_validator("external_url")
    @classmethod
    def _external_url_is_http(cls, value: str | None) -> str | None:
        # Write-side only: MqttSettingsResponse stays unconstrained, so a value
        # stored before this check keeps loading (QA A8).
        if not value:
            return value
        from urllib.parse import urlsplit

        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.hostname or any(c.isspace() for c in value):
            raise ValueError("external_url must be an http:// or https:// URL")
        return value


# ---------------------------------------------------------------------------
# AI providers
# ---------------------------------------------------------------------------


#: How the in-app chat handles destructive tools (#2021). ``ask`` pauses on
#: every one; ``auto`` runs them without asking. The system tier (restart,
#: shutdown, update) asks in both modes.
AiApprovalMode = Literal["ask", "auto"]


#: Bounds for the per-turn caps below; mirrors ``MIN_TURN_CAP`` /
#: ``MAX_TURN_CAP`` in src/ai/agent.py.
AI_TURN_CAP_MIN = 1
AI_TURN_CAP_MAX = 10_000


class AiProvidersResponse(BaseModel):
    """AI provider configuration with every ``api_key`` masked."""

    enabled: bool
    #: Capability, not configuration: native TV requires board context and
    #: the restricted tool catalog before it can offer chat.
    tv_chat_supported: Literal[True] = True
    providers: list[dict[str, Any]]
    default_provider_id: str | None = None
    approval_mode: AiApprovalMode = "ask"
    #: Per-turn runaway caps. ``None`` means the install has no
    #: opinion and the agent's own defaults apply, so the UI can show the
    #: effective number without this block having to restate it.
    max_model_calls: int | None = None
    max_tool_calls: int | None = None


class AiProvidersUpdate(BaseModel):
    """Partial AI-provider update.

    ``providers`` entries stay untyped on purpose: a provider is a BYO-LLM
    endpoint description whose accepted fields are the provider's, not ours,
    and the config manager owns their validation. This is a *response*-shaped
    passthrough, not a bare ``dict`` body parameter — the model still pins
    which top-level keys exist.
    """

    enabled: StrictBool | None = None
    providers: list[dict[str, Any]] | None = None
    default_provider_id: str | None = None
    approval_mode: AiApprovalMode | None = None
    #: Per-turn runaway caps. Bounded here rather than only clamped
    #: in the config manager so a bad value is a 422 the caller can see
    #: instead of a silent adjustment. ``StrictInt`` for the same reason
    #: ``enabled`` is a ``StrictBool``: a JSON ``"40"`` where a number belongs
    #: is a caller bug, and lax coercion would hide it.
    max_model_calls: StrictInt | None = Field(default=None, ge=AI_TURN_CAP_MIN, le=AI_TURN_CAP_MAX)
    max_tool_calls: StrictInt | None = Field(default=None, ge=AI_TURN_CAP_MIN, le=AI_TURN_CAP_MAX)


class AiTestRequest(BaseModel):
    """Smoke-test one provider, optionally an unsaved draft from the UI."""

    provider_id: str | None = None
    model: str | None = None
    provider: dict[str, Any] | None = None


class AiModel(BaseModel):
    """One model a provider offers."""

    id: str
    name: str


class AiModelsResponse(BaseModel):
    """The models a configured provider offers, as it reported them."""

    models: list[AiModel]


class AiTestResponse(BaseModel):
    """Verdict of a provider smoke test.

    ``ok`` false at HTTP 200 is the documented probe exception
    (API_CONVENTIONS.md, "Probe endpoints"): the caller asked for a verdict
    about a third-party endpoint it named, "your key was rejected" is the
    payload rather than a transport failure, and the verdict arrives as this
    declared model rather than an ad-hoc dict. Anything the server rejects
    *before* probing (no providers configured, unknown provider id) is a real
    4xx.
    """

    ok: bool
    message: str
    model_used: str | None = None


# ---------------------------------------------------------------------------
# Transitions
# ---------------------------------------------------------------------------


class TransitionSettings(BaseModel):
    """Board transition animation settings."""

    strategy: str | None = None
    step_interval_ms: int | None = None
    step_size: int | None = None


class TransitionSettingsResponse(TransitionSettings):
    """Transition settings plus the strategies this install can offer."""

    available_strategies: list[str]


class TransitionSettingsUpdate(BaseModel):
    """Partial transition update.

    An explicit ``null`` clears a field; an omitted key leaves it alone. The
    handler tells the two apart with ``exclude_unset``. The bounds are a
    display's (``src.devices.TRANSITION_SPEED_BOUNDS``), the interval's the
    same as a page's.
    """

    strategy: str | None = None
    step_interval_ms: int | None = Field(default=None, ge=0, le=MAX_TRANSITION_STEP_INTERVAL_MS)
    step_size: int | None = Field(default=None, ge=1)


# ---------------------------------------------------------------------------
# Output target
# ---------------------------------------------------------------------------


class OutputSettings(BaseModel):
    """Where rendered content is sent."""

    target: str


class OutputSettingsResponse(OutputSettings):
    """Output target plus the targets this install can offer."""

    effective_target: str
    available_targets: list[str]


class OutputSettingsUpdate(BaseModel):
    """Set the output target.

    The vocabulary is published (derived from ``VALID_OUTPUT_TARGETS``) but
    the field stays ``str``: ``SettingsService.set_output_target`` already
    refuses an unknown target, and the handler turns that into a 400 whose
    detail names the valid set. Moving the verdict to Pydantic would trade
    that message for a generic 422 and change a recorded status code for no
    gain — the defect here was the missing *documentation*, not a missing
    check.
    """

    target: str = Field(json_schema_extra={"enum": VALID_OUTPUT_TARGETS})


# ---------------------------------------------------------------------------
# Active page
# ---------------------------------------------------------------------------


class ActivePageResponse(BaseModel):
    """The active page selection, with the collection member it resolves to."""

    page_id: str | None = None
    resolved_page_id: str | None = None
    resolved_next_check_seconds: int | None = None
    board_id: str | None = None


class SetActivePageRequest(BaseModel):
    """Select the active page (or ``null`` to clear it)."""

    page_id: str | None = None
    board_id: str | None = None
    #: Show the page now even while the board is silenced (issue #1943).
    #: Default false: during silence the selection is saved and the page
    #: appears when silence ends.
    override_silence: bool = False


class SetActivePageResponse(BaseModel):
    """Result of selecting an active page.

    The selection is persisted whether or not the immediate send succeeded;
    ``sent_to_board`` and ``error`` report the send half. ``warnings`` is
    always present — it used to be omitted when empty, which made "no
    warnings" and "this build does not report warnings" indistinguishable.
    """

    page_id: str | None = None
    sent_to_board: bool
    paused: bool
    #: True when the board's silence window held the immediate send (#1943).
    #: Reported independently of ``paused``: a silenced, paused board says both.
    silenced: bool = False
    board_id: str | None = None
    error: str | None = None
    warnings: list[str] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Temporary override
# ---------------------------------------------------------------------------


class TemporaryOverrideResponse(BaseModel):
    """The active temporary override, or every field nulled when there is none."""

    undo_supported: bool = Field(default=True, description="Supports opt-in cancel receipts and atomic Undo v1.")

    active: bool
    page_id: str | None = None
    expires_at: str | None = None
    remaining_seconds: float | None = None
    revert_mode: str | None = None
    revert_page_id: str | None = None
    template: list[str] | None = None
    line_metadata: list[dict[str, Any]] | None = None
    device_type: str | None = None
    notes_wide: int | None = None
    notes_tall: int | None = None
    grid_rows: int | None = None
    grid_cols: int | None = None
    board_id: str | None = Field(default=None, description="The display this override belongs to (H1).")
    started_at: str | None = Field(
        default=None,
        description=(
            "When this override run began (ISO 8601 UTC, microseconds, like expires_at); a replaced override has a "
            "new one. Panel status reports the same instant in whole seconds: compare parsed instants, not strings."
        ),
    )


class TemporaryOverrideList(BaseModel):
    """Every display's live override (H1), one entry per display that has one."""

    overrides: list[TemporaryOverrideResponse]


class TemporaryOverrideRequest(BaseModel):
    """Activate an override from a saved page or from inline content."""

    page_id: str | None = None
    template: list[Any] | None = None
    line_metadata: list[Any] | None = None
    device_type: DeviceType | None = None
    notes_wide: Any | None = None
    notes_tall: Any | None = None
    grid_rows: Any | None = None
    grid_cols: Any | None = None
    duration_minutes: Any | None = None
    revert_mode: str = "schedule"
    revert_page_id: str | None = None
    board_id: str | None = Field(
        default=None, description="The display to override. Omit for the primary display (H1)."
    )


class ClearTemporaryOverrideResponse(BaseModel):
    """What the cancelled override was going to revert to."""

    revert_mode: str | None = None
    undo_token: str | None = None
    undo_expires_at: str | None = None


class UndoTemporaryOverrideRequest(BaseModel):
    model_config = {"extra": "forbid"}
    board_id: str = Field(min_length=1)
    undo_token: str = Field(min_length=1, max_length=128)


# ---------------------------------------------------------------------------
# Downgrade bridge notice (output-plugins plan D8)
# ---------------------------------------------------------------------------


class SettingsRestoreNoticeResponse(BaseModel):
    """``GET``/``DELETE /settings/restore-notice``.

    ``notice`` is set when this build booted by restoring its own pre-upgrade
    settings snapshot over a file a newer version wrote, and stays set until
    the user dismisses it. Null otherwise — and always null after a dismiss.
    """

    notice: SettingsRestoreNotice | None = None


# ---------------------------------------------------------------------------
# Polling
# ---------------------------------------------------------------------------


class PollingSettings(BaseModel):
    """How often FiestaBoard polls its own state and the board's."""

    interval_seconds: int
    board_read_interval_local: int
    board_read_interval_cloud: int


class PollingSettingsResponse(PollingSettings):
    """Polling settings plus whether the change needs a container restart."""

    requires_restart: bool


class PollingSettingsUpdate(BaseModel):
    """Partial polling update: only the intervals present are changed."""

    interval_seconds: int | None = None
    board_read_interval_local: int | None = None
    board_read_interval_cloud: int | None = None
    board_id: str | None = None


# ---------------------------------------------------------------------------
# Boards
# ---------------------------------------------------------------------------


class BoardSettingsResponse(BaseModel):
    """Board settings: the install's board colour, its boards, its device types.

    Board entries stay ``dict`` because a board carries per-tile credential
    sub-objects and mode-dependent fields; typing them is
    ``src/devices.py::BoardInstance``'s job and a separate slice. This is a
    response body, not a request body — the ``typed_body`` rule does not
    apply, and the ratchet checks that distinction.
    """

    board_type: str | None = None
    boards: list[dict[str, Any]] = Field(description=f"The boards, as stored. {FLAT_BOARD_FIELDS_NOTE}")
    devices: list[str]


class RetargetedPage(BaseModel):
    """A page moved onto a board's new grid when the board was resized in place
    (an LED board's text size switch): it was sized exactly for the old grid
    and no other board still has that size."""

    page_id: str
    page_name: str
    from_size: str = Field(description="The page's size key before, e.g. `panel:10x16`.")
    to_size: str = Field(description="The page's size key now, e.g. `panel:8x10`.")


class IncompatibleBoardReference(BaseModel):
    """A schedule entry or active page whose page no longer fits a resized board.

    Warn-only, exactly like ``PATCH /panels/{id}`` after a re-fit: the
    reference is left in place and the caller decides what to do.
    """

    board_id: str
    board_name: str
    page_id: str
    page_name: str
    surface: str
    schedule_id: str | None = None


class BoardSettingsUpdateResponse(BoardSettingsResponse):
    """``PUT /settings/board``: the board settings, plus what a resize moved.

    A board whose grid changed in the save (an LED board's text size: a
    Pixoo is 10 x 16 in the small face and 8 x 10 in the large one) has its
    pages sized for the old grid moved onto the new one
    (``retarget``), unless another board still has that size; the
    references to pages that still do not fit are reported
    (``incompatible_references``). Both are null unless ``boards`` was saved.
    """

    retargeted_pages: list[RetargetedPage] | None = None
    incompatible_references: list[IncompatibleBoardReference] | None = None


class BoardSettingsUpdate(BaseModel):
    """Update the board colour, the device list, or the whole boards array.

    Exactly one is acted on per call, in the order ``devices``, ``boards``,
    ``board_type`` — preserved from the pre-conversion handler.
    """

    board_type: str | None = None
    devices: list[str] | None = None
    boards: list[dict[str, Any]] | None = None


class AddBoardRequest(BaseModel):
    """Add a board instance. Only ``device_type`` is required.

    ``extra="allow"`` keeps the pre-conversion behaviour of forwarding any
    board field the caller supplies (``tiles``, ``code62_glyph``, future
    fields) to ``BoardInstance.from_dict``, which owns the real validation.
    """

    model_config = ConfigDict(extra="allow")

    #: ``DeviceType``, not ``str``: BoardInstance.__post_init__ rewrites an
    #: unknown device_type to "flagship", so ``{"device_type": "bogus"}``
    #: created a flagship board and answered 201. The vocabulary is now in
    #: the schema and the coercion is unreachable from here. Hardware shapes
    #: only: a "panel" board is FiestaPanel's virtual grid, created by
    #: POST /panels and sized from its TV.
    device_type: HardwareDeviceType
    name: str | None = None


class BoardPauseRequest(BaseModel):
    """Pause or resume one board.

    ``StrictBool``: ``{"paused": "yes"}`` must be a 422, not a paused board.
    """

    paused: StrictBool


class BoardPauseResponse(BaseModel):
    """The board's new pause state, plus the board settings it now lives in."""

    board_id: str
    paused: bool
    board_settings: BoardSettingsResponse


class DetectBoardSizeResponse(BaseModel):
    """A board's device type and grid, classified from its live layout."""

    device_type: DeviceType
    rows: int
    cols: int
    notes_wide: int | None = None
    notes_tall: int | None = None
    matched_preset: str | None = None
    source: Literal["detected", "configured"] = "detected"


class BoardIdentifyRequest(BaseModel):
    """Request body for the local note-array identify flash.

    ``target: "tile"`` identifies one slot (``row``/``col`` required unless
    the credential override is supplied); ``target: "all"`` flashes every
    configured tile at once. The optional ``host``/``port``/``local_api_key``
    override lets the assign dialog identify a board BEFORE its tile is
    saved — in that case ``row``/``col`` name the slot being assigned.
    """

    target: str = "tile"
    row: int | None = None
    col: int | None = None
    host: str | None = None
    port: int | None = None
    local_api_key: str | None = None


class BoardIdentifyTileResult(BaseModel):
    """Whether one tile accepted its identify pattern."""

    row: int
    col: int
    success: bool


class BoardIdentifyResponse(BaseModel):
    """Per-tile outcome of an identify flash."""

    board_id: str
    results: list[BoardIdentifyTileResult]


# ---------------------------------------------------------------------------
# Display / location
# ---------------------------------------------------------------------------


class DisplaySettingsResponse(BaseModel):
    """Web-UI display preferences (never the physical board's pacing)."""

    reduce_motion: bool
    board_animations: str
    site_animations: str
    board_flap_speed: str | int


class DisplaySettingsUpdate(BaseModel):
    """Partial display update: only the preferences present are changed."""

    reduce_motion: StrictBool | None = None
    board_animations: str | None = None
    site_animations: str | None = None
    board_flap_speed: str | int | None = None

    # The service coerces anything unrecognised to a default, which is right
    # for values read back from disk but turned a typo on write into a silent
    # 200 that stored something else (QA C11). The write model refuses them.
    @field_validator("board_animations", "site_animations")
    @classmethod
    def _known_animation_mode(cls, value: str | None, info: Any) -> str | None:
        allowed = BOARD_ANIMATIONS_VALUES if info.field_name == "board_animations" else SITE_ANIMATIONS_VALUES
        if value is not None and value.strip().lower() not in allowed:
            raise ValueError(f"{info.field_name} must be one of: {', '.join(allowed)}")
        return value

    @field_validator("board_flap_speed", mode="before")
    @classmethod
    def _known_flap_speed(cls, value: Any) -> Any:
        if value is None:
            return value
        if isinstance(value, bool):
            raise ValueError("board_flap_speed must be a preset name or a millisecond count")
        if isinstance(value, (int, float)) and math.isfinite(value):
            return value
        if isinstance(value, str):
            name = value.strip().lower()
            if name in BOARD_FLAP_SPEED_VALUES:
                return value
            try:
                if math.isfinite(float(name)):
                    return value
            except ValueError:
                pass
        raise ValueError(
            f"board_flap_speed must be one of: {', '.join(BOARD_FLAP_SPEED_VALUES)}, or a millisecond count"
        )


class LocationSettingsResponse(BaseModel):
    """Coordinates used for sunrise/sunset schedules."""

    latitude: float | None = None
    longitude: float | None = None


class LocationSettingsUpdate(BaseModel):
    """Partial location update: an explicit ``null`` clears a coordinate."""

    latitude: float | None = None
    longitude: float | None = None


class SunTimesResponse(BaseModel):
    """Sunrise/sunset for one date, or nulls when they cannot be computed."""

    sunrise: str | None = None
    sunset: str | None = None
    location_configured: bool


class SunTimesForDay(BaseModel):
    """Sunrise and sunset as HH:MM strings."""

    sunrise: str
    sunset: str


class SunTimesWeekResponse(BaseModel):
    """Sunrise/sunset for each day of a week, keyed by ISO date."""

    location_configured: bool
    dates: dict[str, SunTimesForDay]


# ---------------------------------------------------------------------------
# Beta (deprecated alias of the plugin flags, until v11)
# ---------------------------------------------------------------------------


class BetaSettings(BaseModel):
    """The two plugin flags, as ``/settings/beta`` still reports them."""

    transition_plugins_enabled: bool
    output_plugins_enabled: bool = Field(
        default=True,
        deprecated=True,
        description="Always true: display plugins need no opt-in since settings v7. Removed in v11.",
    )


class BetaSettingsResponse(BaseModel):
    """``GET``/``PUT /settings/beta``: deprecated, read ``/settings/plugins``."""

    settings: BetaSettings


class BetaSettingsUpdate(BaseModel):
    """Partial update of the two plugin flags through the deprecated alias.

    Any other key is ignored — ``https_enabled`` (removed in v5) and
    ``auto_update`` (never a beta flag) included — so an old client gets a
    200 and no change. ``output_plugins_enabled`` is accepted and ignored
    too (settings v7: display plugins need no opt-in).
    """

    transition_plugins_enabled: StrictBool | None = None
    output_plugins_enabled: StrictBool | None = Field(
        default=None,
        deprecated=True,
        description="Ignored: display plugins need no opt-in since settings v7. Removed in v11.",
    )


# ---------------------------------------------------------------------------
# Setup wizard
# ---------------------------------------------------------------------------


class WizardStateBody(BaseModel):
    """``GET``/``PUT /settings/wizard``: how the setup wizard ended.

    ``completed`` or ``skipped`` keeps the wizard away for good (first run is
    "no board has a usable output AND the wizard was neither completed nor
    skipped"); ``null`` is "never ended" — what a reset leaves.
    """

    model_config = ConfigDict(extra="forbid")

    state: Literal["completed", "skipped"] | None


# ---------------------------------------------------------------------------
# Plugin settings
# ---------------------------------------------------------------------------


class PluginSettingsResponse(BaseModel):
    """Plugin-system settings.

    ``transition_plugins_enabled`` was a ``/settings/beta`` flag until
    settings v6. ``output_plugins_enabled`` was the display-plugin opt-in
    until settings v7; it is kept on the wire, always true, until v11.
    """

    auto_update: bool
    transition_plugins_enabled: bool = False
    output_plugins_enabled: bool = Field(
        default=True,
        deprecated=True,
        description="Always true: display plugins need no opt-in since settings v7. Removed in v11.",
    )


class PluginSettingsUpdate(BaseModel):
    """Partial plugin-settings update.

    ``StrictBool``: the pre-conversion handler passed the raw body through to
    ``bool(...)``, so ``{"auto_update": "yes"}`` silently enabled background
    plugin updates.
    """

    auto_update: StrictBool | None = None
    transition_plugins_enabled: StrictBool | None = None
    #: Accepted (an old client may still send it) and ignored.
    output_plugins_enabled: StrictBool | None = Field(
        default=None,
        deprecated=True,
        description="Ignored: display plugins need no opt-in since settings v7. Removed in v11.",
    )


# ---------------------------------------------------------------------------
# Silence schedule
# ---------------------------------------------------------------------------


# Runtime silence evaluation consumes HH:MM with an explicit UTC offset.
# Bare HH:MM values are accepted only by the legacy config migration.
SilenceTime = Annotated[
    str,
    Field(
        pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9][+-]([01][0-9]|2[0-3]):[0-5][0-9]$",
        description="Time in HH:MM±HH:MM format, for example 04:00+00:00 or 20:00-08:00",
    ),
]


class SilenceScheduleRequest(BaseModel):
    """Update the silence ("snooze") window, install-wide or for one board."""

    enabled: bool
    start_time: SilenceTime
    end_time: SilenceTime
    # An unknown mode used to be coerced to "freeze" and answered 200, so a
    # client asking for "indicater" got a frozen board and no signal.
    mode: SilenceMode | None = None  # omitted → "freeze"
    page_id: str | None = None  # Page id to display when mode == "page"
    indicator_text: str | None = None  # Custom text to display when mode == "indicator"
    indicator_position: str | None = None  # Position: center, top-left, top-right, bottom-left, bottom-right
    # Issue #1944: when the window ends, show the last message that was
    # blocked during it. Opt-in. Omitted (None) → keep the stored value, so a
    # client that does not know the key never turns it off by saving.
    show_queued_on_exit: bool | None = None
    # Board to target (issue #1788). Omitted → the install-wide schedule.
    # Deliberately in the BODY, not the URL, so the endpoint path is unchanged.
    board_id: str | None = None


class SilenceScheduleResponse(BaseModel):
    """The resolved silence configuration and the layer it was written to."""

    config: dict[str, Any]
    board_id: str | None = None


# ---------------------------------------------------------------------------
# HDMI kiosk
# ---------------------------------------------------------------------------


class HdmiKioskStatusResponse(BaseModel):
    """FiestaPi HDMI kiosk status.

    ``enabled`` is always present — ``null`` where the platform cannot report
    one (no sidecar, not a FiestaPi) rather than absent, so a client can tell
    "off" from "unknown" without inspecting which keys arrived.
    """

    model_config = ConfigDict(extra="allow")

    supported: bool
    status: str
    enabled: bool | None = None


class HdmiKioskRequest(BaseModel):
    """Enable or disable the HDMI kiosk.

    ``StrictBool``: ``{"enabled": "yes"}`` must not install a kiosk.
    """

    enabled: StrictBool


class HdmiKioskActionResponse(BaseModel):
    """The sidecar's answer to an enable/disable request.

    ``extra="allow"`` because the sidecar owns this payload and adds fields
    on its own release cadence; ``status`` is the only key FiestaBoard
    guarantees.
    """

    model_config = ConfigDict(extra="allow")

    status: str
    action: str | None = None


# ---------------------------------------------------------------------------
# GET /settings/all
# ---------------------------------------------------------------------------


class ServiceStatus(BaseModel):
    """Whether the display service is running."""

    running: bool


class SilenceScheduleBlock(BaseModel):
    """The silence-schedule feature block as ``/settings/all`` reports it."""

    config: dict[str, Any]


class ScheduleBehaviourBlock(BaseModel):
    """Global schedule behaviour, as served inside ``/settings/all``.

    Mirrors ``ScheduleBehaviorResponse`` from the schedules domain; declared
    here so ``AllSettingsResponse`` stays fully typed without importing a
    router-owned model across domains.
    """

    defer_on_reenable: bool = False


class AllSettingsResponse(BaseModel):
    """Everything the settings page loads, in one request.

    ``general`` stays a ``dict``: it is the config manager's block, owned by
    the (unconverted) ``/config`` domain, and typing it here would fork the
    definition. It becomes a model when that domain converts.
    """

    general: dict[str, Any]
    silence_schedule: SilenceScheduleBlock
    polling: PollingSettings
    transitions: TransitionSettingsResponse
    output: OutputSettings
    board: BoardSettingsResponse
    mqtt: MqttSettingsResponse
    display: DisplaySettingsResponse
    location: LocationSettingsResponse
    plugins: PluginSettingsResponse
    schedule: ScheduleBehaviourBlock
    status: ServiceStatus


# ---------------------------------------------------------------------------
# Shared ``responses=`` declarations
# ---------------------------------------------------------------------------
#
# The conventions ratchet requires every route to declare the 4xx it can
# actually answer. These are the shared descriptions so a reader sees the same
# wording for the same failure across the domain.
#
# There is deliberately no ``ERROR_422``. There used to be — seven routes
# declared ``{422: {"description": "Validation error"}}``, which is worse
# than declaring nothing: a hand-written 422 entry *replaces* the
# ``HTTPValidationError`` body FastAPI publishes automatically, so the schema
# announced a 422 with an empty body and a consumer learned nothing about it.
# Validation errors are FastAPI's own contract (API_CONVENTIONS.md, "Typed
# request models"); let it declare them.

ERROR_400 = {400: {"description": "Invalid request"}}
ERROR_404 = {404: {"description": "Not found"}}
ERROR_409 = {409: {"description": "Conflict"}}
ERROR_500 = {500: {"description": "Server error"}}
ERROR_502 = {502: {"description": "Upstream (board or sidecar) error"}}
