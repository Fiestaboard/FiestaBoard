"""FastAPI router for the ``/settings`` endpoints.

Handlers were moved here verbatim from ``src/api_server.py`` (Phase 2, Task 8).
The move is deliberately behaviour-preserving: the only edits to a handler body
are the ones the relocation forces (``@app`` → ``@router``, relative imports
re-anchored from ``src`` to ``src.settings``, and the two module globals that
must now be read back out of ``api_server`` at call time).

**Collaborator resolution.** ``/settings`` is the widest domain in the app and
its handlers reach 25 collaborators that still live in ``src/api_server.py``
(``get_service``, ``_require_board``, ``_apply_mqtt_config``, ...) or that other, not-yet-converted routers still
resolve through ``api_server`` (``get_settings_service`` alone is patched at
160 sites). Per ``docs/internal/reference/API_CONVENTIONS.md`` ("during
extraction, moved handlers resolve api_server-patched names at call time") and
the Phase 2 plan's addendum 3 ("a shared accessor cannot be deleted until its
last consumer converts"), those names are resolved through :func:`_api` on
every call. The thin shims below keep the moved handler bodies byte-identical
to what they were in ``api_server``; they are the seam to retire once the
remaining domains convert.

Collaborators that already have a canonical home *and* are not patched through
``src.api_server`` anywhere in the suite (``classify_dimensions``,
``run_board_send``, ``VALID_STRATEGIES``, ``VALID_OUTPUT_TARGETS``,
``reinitialize_board_clients``, ``resolve_active_page_id`` /
``resolve_next_check_seconds``) are imported normally at module import time —
the same way ``src/panels/routes.py`` and ``src/schedules/routes.py`` bind
them.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
from datetime import UTC

import requests
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from src.api_deprecation import deprecation_notice, flat_board_fields_notice
from src.api_errors import errors, internal_error
from src.auth import phone_policy
from src.board_send_executor import run_board_send
from src.collections.service import resolve_active_page_id, resolve_next_check_seconds
from src.devices import classify_dimensions, geometry_of
from src.display_runtime import reinitialize_board_clients, release_board_frames
from src.outputs.cells import project_for_output
from src.outputs.display_profile import render_kw
from src.outputs.transitions import driver_runs_strategy

from .models import (
    ERROR_400,
    ERROR_404,
    ERROR_409,
    ERROR_500,
    ERROR_502,
    ActivePageResponse,
    AddBoardRequest,
    AiModelsResponse,
    AiProvidersResponse,
    AiProvidersUpdate,
    AiTestRequest,
    AiTestResponse,
    AllSettingsResponse,
    BetaSettingsResponse,
    BetaSettingsUpdate,
    BoardIdentifyRequest,
    BoardIdentifyResponse,
    BoardPauseRequest,
    BoardPauseResponse,
    BoardSettingsResponse,
    BoardSettingsUpdate,
    BoardSettingsUpdateResponse,
    ClearTemporaryOverrideResponse,
    DetectBoardSizeResponse,
    DisplaySettingsResponse,
    DisplaySettingsUpdate,
    HdmiKioskActionResponse,
    HdmiKioskRequest,
    HdmiKioskStatusResponse,
    LocationSettingsResponse,
    LocationSettingsUpdate,
    MqttSettingsResponse,
    MqttSettingsUpdate,
    OutputSettings,
    OutputSettingsResponse,
    OutputSettingsUpdate,
    PluginSettingsResponse,
    PluginSettingsUpdate,
    PollingSettings,
    PollingSettingsResponse,
    PollingSettingsUpdate,
    SetActivePageRequest,
    SetActivePageResponse,
    SettingsRestoreNoticeResponse,
    SilenceScheduleRequest,
    SilenceScheduleResponse,
    SunTimesResponse,
    SunTimesWeekResponse,
    TemporaryOverrideList,
    TemporaryOverrideRequest,
    TemporaryOverrideResponse,
    TransitionSettings,
    TransitionSettingsResponse,
    TransitionSettingsUpdate,
    UndoTemporaryOverrideRequest,
    WizardStateBody,
)
from .service import VALID_OUTPUT_TARGETS, VALID_STRATEGIES, BoardNotFoundError, page_transition
from .service import temporary_override_payload as _temporary_override_payload

logger = logging.getLogger(__name__)

router = APIRouter(tags=["settings"])


def _api(name: str):
    """Resolve *name* from ``src.api_server`` at call time.

    Import-time resolution would both create a cycle (``api_server`` imports
    this module to mount the router) and freeze the binding, breaking the
    ``patch("src.api_server.<name>")`` seams the existing suite relies on.
    """
    import src.api_server as api_server

    return getattr(api_server, name)


def _seam(name: str):
    """Build a call-time passthrough to ``src.api_server.<name>``."""

    def _call(*args, **kwargs):
        return _api(name)(*args, **kwargs)

    _call.__name__ = name
    _call.__qualname__ = name
    _call.__doc__ = f"Call-time seam for ``src.api_server.{name}`` (see module docstring)."
    return _call


# Service accessors other routers still resolve through ``api_server``.
get_settings_service = _seam("get_settings_service")
get_config_manager = _seam("get_config_manager")
get_page_service = _seam("get_page_service")
get_collection_service = _seam("get_collection_service")
get_panel_service = _seam("get_panel_service")
get_service = _seam("get_service")

# Helpers whose only home is ``api_server`` today.
_require_board = _seam("_require_board")
_board_is_paused = _seam("_board_is_paused")
silence_verdict = _seam("silence_verdict")
_board_dims = _seam("_board_dims")
_apply_mqtt_config = _seam("_apply_mqtt_config")


# fiestaupdater sidecar probes. These resolve against their canonical home,
# ``src/system/update_service``, not through ``api_server``: the system slice
# retired that re-export and asserts its absence
# (``tests/test_system_seams.py``). Still resolved at call time, because the
# suite patches ``src.system.update_service.<name>``.
def _updater_seam(name: str):
    """Build a call-time passthrough to ``src.system.update_service.<name>``."""

    def _call(*args, **kwargs):
        from src.system import update_service

        return getattr(update_service, name)(*args, **kwargs)

    _call.__name__ = name
    _call.__qualname__ = name
    _call.__doc__ = f"Call-time seam for ``src.system.update_service.{name}``."
    return _call


_updater_url = _updater_seam("_updater_url")
_updater_token = _updater_seam("_updater_token")
_updater_probe = _updater_seam("_updater_probe")
_fiestaboard_profile = _updater_seam("_fiestaboard_profile")

# Domain helpers with canonical homes that the suite still patches on
# ``api_server``.
check_ref_board_compatibility = _seam("check_ref_board_compatibility")
is_collection_id = _seam("is_collection_id")
resolve_dimensions = _seam("resolve_dimensions")
text_to_board_array = _seam("text_to_board_array")


def _live_board_driver(board_id: str):
    """The board's LIVE driver (``DisplayService.runtime_for``), or ``None``."""
    service = get_service()
    rt = service.runtime_for(board_id) if service is not None else None
    return rt.client if rt is not None else None


def _invalidate_board_content(board_id: str) -> None:
    """Have the display loop re-send *board_id*'s content (after an
    out-of-band write such as an identify flash)."""
    service = get_service()
    if service is not None:
        service.invalidate_board_content(board_id)


@router.get("/settings/mqtt", response_model=MqttSettingsResponse)
async def get_mqtt_settings():
    """Return current MQTT integration settings (password masked)."""
    from .service import get_settings_service

    s = get_settings_service().get_mqtt_settings()
    return s.to_dict(mask_secrets=True)


@router.put("/settings/mqtt", response_model=MqttSettingsResponse)
async def update_mqtt_settings(request: MqttSettingsUpdate):
    """Save MQTT settings and immediately apply them.

    Enables or disables the live MQTT client based on the *enabled* flag.
    Supply only the fields you want to change; omitted fields keep their current
    values.  Password is only updated when a non-empty, non-masked value is sent.
    """
    from .service import get_settings_service

    svc = get_settings_service()
    updated = svc.set_mqtt_settings(request.model_dump(exclude_unset=True))
    _apply_mqtt_config(updated)
    return updated.to_dict(mask_secrets=True)


@router.get("/settings/ai", response_model=AiProvidersResponse)
async def get_ai_settings(request: Request = None):
    """Return AI provider configuration with each provider's api_key masked.

    A phone also reads every custom header value masked (H21d).
    """
    cm = get_config_manager()
    block = cm.get_ai_providers_masked()
    if phone_policy.is_phone(request):
        block = phone_policy.mask_provider_headers(block)
    return {**block, "tv_chat_supported": True}


@router.put("/settings/ai", response_model=AiProvidersResponse, responses=errors(400))
async def update_ai_settings(request: AiProvidersUpdate, http_request: Request = None):
    """Update AI provider configuration.

    Body may include any of:
    - ``enabled`` (bool)
    - ``providers`` (list of provider objects: ``id``, ``name``,
      ``base_url``, ``api_key``, ``models``, ``default_model``,
      ``headers``)
    - ``default_provider_id``

    Providers whose ``api_key`` field is the mask placeholder (``"***"``)
    keep their existing key on update, matching the rest of FiestaBoard's
    masked-secret pattern.
    """
    cm = get_config_manager()
    before = cm.get_ai_providers()
    changes = request.model_dump(exclude_unset=True)
    if phone_policy.is_phone(http_request) and isinstance(changes.get("providers"), list):
        # H21d: a phone that moves a provider to another endpoint types its key again.
        try:
            needs_key = phone_policy.prepare_provider_update(changes["providers"], before.get("providers") or [])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None
        if needs_key is not None:
            return JSONResponse(
                phone_policy.key_required_body(
                    f"Enter the API key for {needs_key!r} again: its address or protocol changed."
                ),
                status_code=400,
            )
    try:
        updated = cm.set_ai_providers(changes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    # A provider that was signed in and is now gone (or back on an API key)
    # leaves no tokens behind.
    from src.ai.sign_in import forget_removed_providers

    forget_removed_providers(before, cm.get_ai_providers())
    return updated


@router.get(
    "/settings/ai/providers/{provider_id}/models",
    response_model=AiModelsResponse,
    responses={**ERROR_404, **ERROR_502},
)
async def list_ai_provider_models(provider_id: str):
    """The models a configured provider offers (``GET {base_url}/models``).

    Uses the provider's sign-in token or API key, so a signed-in ChatGPT
    provider lists the models its subscription can use. 404 for an unknown
    provider; 502 when the provider cannot be asked, refuses, or the sign-in
    must be redone (``detail`` says which).
    """
    from src.ai import generator
    from src.ai.generator import AIGenerationError

    provider = get_config_manager().get_ai_provider(provider_id)
    if provider is None:
        raise HTTPException(status_code=404, detail=f"AI provider {provider_id!r} not found.")
    try:
        models = await generator.list_models(provider)
    except AIGenerationError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"models": models}


@router.post(
    "/settings/ai/test",
    response_model=AiTestResponse,
    responses={**ERROR_400, **ERROR_404},
)
async def test_ai_provider(request: AiTestRequest, http_request: Request = None):
    """Send a tiny smoke-test request to a configured provider.

    Body: ``{provider_id?: str, model?: str, provider?: dict}``. When
    ``provider`` is supplied, its fields override the persisted config so
    unsaved drafts in the settings UI can be tested without saving first.
    A masked ``api_key`` (``"***"``) is resolved to the stored key by
    ``provider_id``. Otherwise the persisted provider is loaded by id.
    """
    provider_id = request.provider_id
    model = request.model
    draft = request.provider

    cm = get_config_manager()

    if isinstance(draft, dict) and phone_policy.is_phone(http_request) and phone_policy.draft_needs_key(draft):
        # H21d: a phone tests an unsaved draft only with its own key typed in,
        # so no stored key or header is ever sent to the draft's endpoint.
        return JSONResponse(
            phone_policy.key_required_body("Enter the API key to test an unsaved provider."), status_code=400
        )

    if isinstance(draft, dict):
        from src.config_manager import restore_ai_provider_headers

        provider = copy.deepcopy(draft)
        if not provider.get("id") and provider_id:
            provider["id"] = provider_id
        if provider.get("api_key") == "***":
            stored_id = provider.get("id") or provider_id
            stored = cm.get_ai_provider(stored_id) if stored_id else None
            provider["api_key"] = (stored or {}).get("api_key", "")
        try:
            restore_ai_provider_headers(provider, cm.get_ai_providers().get("providers", []))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    else:
        block = cm.get_ai_providers()
        if not block.get("providers"):
            raise HTTPException(
                status_code=400,
                detail="No AI providers are configured.",
            )
        if provider_id:
            provider = cm.get_ai_provider(provider_id)
            if provider is None:
                raise HTTPException(
                    status_code=404,
                    detail=f"AI provider {provider_id!r} not found.",
                )
        else:
            default_id = block.get("default_provider_id")
            provider = (cm.get_ai_provider(default_id) if default_id else None) or block["providers"][0]

    from src.ai.generator import test_provider as ai_test_provider

    result = await ai_test_provider(provider, model=model)
    return result


@router.put(
    "/settings/silence-schedule",
    response_model=SilenceScheduleResponse,
    responses={**ERROR_400, **ERROR_404, **ERROR_500},
)
async def update_silence_schedule(request: SilenceScheduleRequest):
    """
    Update the silence schedule configuration.

    `silence_schedule` is a system feature (not a plugin). Times must be in
    UTC ISO format (e.g. "04:00+00:00"); the UI converts local time to UTC
    before calling this endpoint.

    `mode` selects what happens while silence is active:
      - "indicator" (default) - show a clean "SNOOZING" message sized to the device
      - "freeze" - leave whatever is on the board, stop sending updates
      - "page" - display the page identified by `page_id` and freeze it

    `board_id` (optional, issue #1788) targets one board: the write lands in
    `features.silence_schedule.by_board[board_id]` and the install-wide layer
    is left alone. Omitted → the install-wide layer is written, which is what
    every board without its own override resolves to.
    """
    config_manager = get_config_manager()

    board_id = request.board_id
    if board_id is not None:
        _require_board(board_id)

    # Validate mode and page_id together
    mode = request.mode if request.mode in ("indicator", "freeze", "page") else "freeze"
    page_id: str | None = None
    if mode == "page":
        if not request.page_id:
            raise HTTPException(
                status_code=400,
                detail="page_id is required when mode is 'page'",
            )
        page_id = request.page_id
        # The page the board goes to when the window opens must exist: a
        # ref to nothing stored with a 200 (walk S-f). Same 400 schedules
        # give an unknown page (QA B7). A remembered choice outside page mode
        # (below) is not checked, so a page deleted since never blocks saving
        # the times.
        if is_collection_id(page_id):
            if not get_collection_service().get_collection(page_id):
                raise HTTPException(status_code=400, detail=f"Collection not found: {page_id}")
        elif not get_page_service().get_page(page_id):
            raise HTTPException(status_code=400, detail=f"Page not found: {page_id}")
    elif request.page_id:
        # Preserve a previously selected page even when mode is not "page",
        # so the user can toggle back without losing their choice.
        page_id = request.page_id

    # Normalize indicator_text: uppercase, strip, fallback to "SNOOZING"
    indicator_text_raw = request.indicator_text
    if isinstance(indicator_text_raw, str) and indicator_text_raw.strip():
        indicator_text = indicator_text_raw.strip().upper()
    else:
        indicator_text = "SNOOZING"

    # Normalize indicator_position
    _valid_positions = ("center", "top-left", "top-right", "bottom-left", "bottom-right")
    indicator_position = request.indicator_position if request.indicator_position in _valid_positions else "center"

    # Enforce page<->board size compatibility (issue #1788, mirroring #1245's
    # rule on PUT /settings/active-page). Without this a 22x6 Flagship page
    # could be selected as the silence page of a 15x3 Note board. There is no
    # board to validate against on an install-wide write.
    if board_id is not None and page_id:
        compat = check_ref_board_compatibility(page_id, board_id)
        if not compat.ok:
            raise HTTPException(status_code=400, detail=compat.error)

    # Omitted show_queued_on_exit keeps the effective stored value (#1944):
    # the board's own entry, else the install-wide value it resolves to. An
    # install-wide write reads the single board's resolved value BEFORE the
    # prune below drops the board layer that holds it.
    show_queued_on_exit = request.show_queued_on_exit
    if show_queued_on_exit is None:
        from src.config import resolve_silence_schedule

        carry_board = board_id
        if carry_board is None:
            try:
                stored_boards = get_settings_service().get_board_settings().boards or []
            except Exception:  # pragma: no cover - defensive
                stored_boards = []
            if len(stored_boards) == 1 and isinstance(stored_boards[0], dict):
                carry_board = stored_boards[0].get("id")
        feature = config_manager.get_feature("silence_schedule")
        show_queued_on_exit = resolve_silence_schedule(feature, carry_board)["show_queued_on_exit"]

    updated = {
        "enabled": request.enabled,
        "start_time": request.start_time,
        "end_time": request.end_time,
        "mode": mode,
        "page_id": page_id,
        "indicator_text": indicator_text,
        "indicator_position": indicator_position,
        "show_queued_on_exit": show_queued_on_exit,
    }

    if board_id is not None:
        success = config_manager.set_silence_schedule_for_board(board_id, updated)
    else:
        success = config_manager.set_feature("silence_schedule", updated)
        # The engine resolves silence per board on every install
        # (``check_and_send_for_board(primary_id, ...)``), so an install-wide
        # write that leaves a board-scoped copy in place is shadowed key by
        # key: the user turns silence off, the API says 200, and the board
        # keeps snoozing at the old time. On a single-board install there is
        # no meaningful difference between "the install default" and "this
        # board", so drop the override rather than let it win (issue #1788
        # review). Multi-board installs are untouched — there the overrides
        # are the whole point.
        if success:
            try:
                boards = get_settings_service().get_board_settings().boards or []
            except Exception:  # pragma: no cover - defensive: never fail the save
                boards = []
            if len(boards) == 1 and isinstance(boards[0], dict) and boards[0].get("id"):
                config_manager.prune_silence_schedule_for_board(str(boards[0]["id"]))
    if not success:
        raise HTTPException(
            status_code=500,
            detail="Failed to persist silence schedule configuration",
        )

    logger.info(
        "Silence schedule updated for board=%s: enabled=%s, start=%s, end=%s, mode=%s, page_id=%s, "
        "indicator_text=%s, indicator_position=%s, show_queued_on_exit=%s",
        board_id or "(install-wide)",
        request.enabled,
        request.start_time,
        request.end_time,
        mode,
        page_id,
        indicator_text,
        indicator_position,
        show_queued_on_exit,
    )

    if board_id is not None:
        from src.config import resolve_silence_schedule

        config = resolve_silence_schedule(config_manager.get_feature("silence_schedule"), board_id)
    else:
        config = config_manager.get_feature("silence_schedule") or updated

    return {
        "config": config,
        "board_id": board_id,
    }


#: A display's transition is saved with its board (settings v6).
_TRANSITIONS_SUCCESSOR = "/api/settings/board"
#: The beta flags moved into the plugin settings (settings v6).
_BETA_SUCCESSOR = "/api/settings/plugins"


@router.get(
    "/settings/transitions",
    response_model=TransitionSettingsResponse,
    deprecated=True,
    dependencies=[deprecation_notice(successor=_TRANSITIONS_SUCCESSOR)],
)
async def get_transition_settings():
    """The FIRST display's transition. Deprecated: removed in v11.

    Settings v6 gives every display its own transition (the board's
    ``transition``, ``transition_step_interval_ms`` and
    ``transition_step_size`` in ``GET /settings/board``); there is no
    install-wide one any more.
    """
    settings_service = get_settings_service()
    transition = settings_service.get_transition_settings()
    return {
        "strategy": transition.strategy,
        "step_interval_ms": transition.step_interval_ms,
        "step_size": transition.step_size,
        "available_strategies": VALID_STRATEGIES,
    }


@router.put(
    "/settings/transitions",
    response_model=TransitionSettings,
    responses={**ERROR_400},
    deprecated=True,
    dependencies=[deprecation_notice(successor=_TRANSITIONS_SUCCESSOR)],
)
async def update_transition_settings(request: TransitionSettingsUpdate):
    """
    Set the FIRST display's transition. Deprecated: removed in v11; set a
    display's own through ``PUT /settings/board`` instead.

    Body can include:
    - strategy: One of column, reverse-column, edges-to-center, row, diagonal, random,
                "plugin:<id>" to drive a transition plugin, or null for none.
    - step_interval_ms: Delay between animation steps (ms), or null for default
    - step_size: How many columns/rows animate at once, or null for default

    An explicit ``null`` clears a field; an omitted key leaves it alone.
    """
    settings_service = get_settings_service()

    # ... is the service's "not provided" sentinel; exclude_unset is what
    # keeps "omitted" distinguishable from an explicit null.
    provided = request.model_dump(exclude_unset=True)

    try:
        transition = settings_service.update_transition_settings(
            strategy=provided.get("strategy", ...),
            step_interval_ms=provided.get("step_interval_ms", ...),
            step_size=provided.get("step_size", ...),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    return transition.to_dict()


@router.get("/settings/output", response_model=OutputSettingsResponse)
async def get_output_settings():
    """Get current output target settings."""
    settings_service = get_settings_service()
    output = settings_service.get_output_settings()
    return {"target": output.target, "effective_target": output.target, "available_targets": VALID_OUTPUT_TARGETS}


@router.put("/settings/output", response_model=OutputSettings, responses={**ERROR_400})
async def update_output_settings(request: OutputSettingsUpdate):
    """
    Update output target settings.

    Body should include:
    - target: One of "ui", "board", or "both"
    """
    settings_service = get_settings_service()

    try:
        output = settings_service.set_output_target(request.target)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    # Switching away from "ui" must resync the hardware (issue #1748). While
    # target was "ui" the display loop short-circuited before rendering, so
    # every board's content cache still holds whatever was last actually sent.
    # Without this the next poll sees "content unchanged, skipping send" and
    # the board stays stale until the content happens to change. The target is
    # a global setting, so every board is invalidated, not just the primary.
    svc = get_service()
    runtimes = getattr(svc, "runtimes", None) if svc else None
    # Only a real mapping is iterated (a Mock from an older fixture is not).
    if isinstance(runtimes, dict):
        for board_id in list(runtimes):
            try:
                svc.invalidate_board_content(board_id)
            except Exception as e:  # never fail the settings write on a cache reset
                logger.debug("Could not invalidate board %s after output-target change: %s", board_id, e)

    return output.to_dict()


@router.get("/settings/active-page", response_model=ActivePageResponse)
async def get_active_page(board_id: str | None = None):
    """Get the currently active page ID.

    Args:
        board_id: Optional board to read (query param). Omitted → primary
            board, legacy behavior (issue #1244).
    """
    settings_service = get_settings_service()
    if board_id is not None:
        page_id = settings_service.get_active_page_id(board_id=board_id)
    else:
        page_id = settings_service.get_active_page_id()
    return {
        "page_id": page_id,
        "resolved_page_id": resolve_active_page_id(page_id, get_collection_service, board_id=board_id),
        "resolved_next_check_seconds": resolve_next_check_seconds(page_id, get_collection_service, board_id=board_id),
        "board_id": board_id,
    }


@router.put(
    "/settings/active-page",
    response_model=SetActivePageResponse,
    responses={**ERROR_400, **ERROR_404, **ERROR_502},
)
async def set_active_page(request: SetActivePageRequest):
    """
    Set the active page ID.

    Body should include:
    - page_id: Page ID to set as active, or null to clear
    - board_id: Optional board to target. Omitted → primary board,
      legacy behavior (issue #1244).

    - override_silence: Show the page now even while the board is silenced
      (issue #1943). Default false.

    When a page is set, it will be immediately rendered and sent to the board.
    During silence the immediate send is held unless override_silence is
    true; the page appears when silence ends.

    Response: ``sent_to_board`` reports whether content actually reached the
    board, and ``error`` carries the render/send failure reason (null when the
    send succeeded or was skipped benignly — silenced or paused board, UI-only
    output, unchanged content). ``silenced`` and ``paused`` are reported
    independently. The page selection itself is persisted either way.
    """
    settings_service = get_settings_service()
    page_service = get_page_service()
    service = get_service()

    page_id = request.page_id
    board_id = request.board_id
    board = None
    if board_id is not None:
        board = _require_board(board_id)
    collection_service = get_collection_service()

    # Validate page or collection exists if not clearing
    page = None
    render_page_id = page_id
    if page_id is not None:
        if is_collection_id(page_id):
            collection = collection_service.get_collection(page_id)
            if not collection:
                raise HTTPException(status_code=404, detail=f"Collection not found: {page_id}")
            render_page_id = collection_service.resolve_page_id(page_id)
            if render_page_id:
                page = page_service.get_page(render_page_id)
        else:
            page = page_service.get_page(page_id)
            if not page:
                raise HTTPException(status_code=404, detail=f"Page not found: {page_id}")

    # Enforce page<->board size compatibility (issue #1245). Collections are
    # allowed when at least one member fits (non-fitting members become
    # warnings); plain pages must match the board size exactly.
    compat_warnings: list[str] = []
    if page_id is not None:
        compat = check_ref_board_compatibility(page_id, board_id)
        if not compat.ok:
            raise HTTPException(status_code=400, detail=compat.error)
        compat_warnings = compat.warnings

    # Everything from the trigger dismissal through the board send blocks:
    # disk writes, a plugin-fan-out render, then the board network call plus
    # an up-to-seconds transition animation. It runs as one worker-thread
    # unit so the event loop keeps serving requests (#1826). The settings
    # write itself is not internally locked yet — per-store locking is
    # Track A2's job (#1848).
    def _work() -> tuple[bool, bool, bool, str | None]:
        # Dismiss any active plugin triggers so the user's explicit page change
        # actually sticks. Without this, a plugin re-emitting the same trigger
        # every display loop tick (e.g. calendar_sub during a countdown window)
        # would silently overwrite the user's selection. See issue #856.
        if _api("PLUGIN_SYSTEM_AVAILABLE"):
            from src.triggers.service import get_trigger_service

            get_trigger_service().dismiss_active_for_user_override()

        # Set the active page (stores the collection ID or page ID as-is).
        # An explicit board_id targets that board's slot; omitted keeps the
        # legacy primary-board call (issue #1244).
        if board_id is not None:
            settings_service.set_active_page_id(page_id, board_id=board_id)
        else:
            settings_service.set_active_page_id(page_id)

        # Resolve the client for the immediate send: explicit board_id routes to
        # that board's client, omitted keeps the legacy primary-client path.
        send_client = None
        if service:
            send_client = service.get_board_client(board_id) if board_id is not None else service.vb_client

        # Immediately send to board if a page is set. The page selection is
        # persisted either way; a failed render/send is a partial failure that
        # must be reported, not silently swallowed (issue #1791).
        sent_to_board = False
        paused = False
        silenced = False
        send_error: str | None = None
        if render_page_id and page and send_client and settings_service.should_send_to_board():
            # Silence holds the immediate send unless the caller explicitly
            # overrides it (issue #1943). The selection is persisted above, and
            # the engine repaints the saved page when the window ends.
            silenced = silence_verdict(
                board_id, override_silence=request.override_silence, what="active-page send"
            ).silenced
            # Skip immediate send when the board is paused (issue #970). The
            # active-page selection is still persisted so it takes effect when
            # the user later resumes the board. Evaluated separately from
            # silence (not an elif) so both flags are reported truthfully.
            if _board_is_paused(board_id):
                logger.info("Board is paused - skipping immediate active-page send")
                paused = True
            # Mixed collections are valid, but the selected member may be one
            # of their warned-about misfits. The engine skips it too.
            fits = not is_collection_id(page_id) or check_ref_board_compatibility(render_page_id, board_id).ok
            if not silenced and not paused and fits:
                result = page_service.preview_page(render_page_id, force_refresh=True, **render_kw(send_client))
                if result and result.available:
                    resolved = page_transition(
                        settings_service.get_transition_settings(board_id or settings_service.get_primary_board_id()),
                        page,
                        runs=lambda s: driver_runs_strategy(send_client, s),
                    )
                    strategy, interval_ms, step_size = (
                        resolved.strategy,
                        resolved.step_interval_ms,
                        resolved.step_size,
                    )

                    # Size the grid to the explicit target board when given
                    # (issue #1244); otherwise keep the page's device type.
                    if board is not None:
                        dims = _board_dims(board)
                    else:
                        dims = resolve_dimensions(*geometry_of(page))
                    board_array, rich = project_for_output(
                        send_client,
                        result.formatted,
                        dims.rows,
                        dims.cols,
                        flap=text_to_board_array,
                        layers=result.layers,
                    )
                    # render() serializes concurrent senders via the client's
                    # per-board send lock, so worker threads can't interleave.
                    success, was_sent = send_client.render(
                        board_array,
                        strategy=strategy,
                        step_interval_ms=interval_ms,
                        step_size=step_size,
                        device_type=(board.get("device_type") if board is not None else page.device_type),
                        **rich,
                    )
                    sent_to_board = was_sent
                    if was_sent and request.override_silence:
                        # A newer explicit write beats a message held during
                        # silence (issue #1944).
                        from src import silence_queue

                        silence_queue.discard(board_id or settings_service.get_primary_board_id())
                    if not success:
                        send_error = f"Failed to send page to board: {page_id}"
                        logger.warning(f"Failed to send active page to board: {page_id}")
                    elif was_sent and getattr(send_client, "is_virtual", False) is not True:
                        # Every hardware board's state is polled (issue #1945):
                        # catch THIS board's read cache up with its own send,
                        # or its out-of-sync banner flashes until the next poll.
                        service.request_board_refresh(board_id)
                else:
                    # A network/plugin failure surfaces here as an unavailable
                    # render — report it instead of skipping silently (#1791).
                    render_error = getattr(result, "error", None) if result else None
                    send_error = render_error or f"Failed to render page: {render_page_id}"
                    logger.warning(f"Active page set but render unavailable, not sent: {render_page_id}")
        return sent_to_board, paused, silenced, send_error

    sent_to_board, paused, silenced, send_error = await run_board_send(_work)
    # The engine catches every board up now (it records what the board shows,
    # and sends where the immediate send above could not), not a poll tick later.
    if service is not None:
        service.wake()

    # The page selection itself was persisted; a render/send problem is
    # reported via error + sent_to_board=False, the same partial-failure
    # contract page-builder already consumes. ``warnings`` is always present
    # (empty list, not absent) so "no warnings" and "this build does not
    # report warnings" are distinguishable.
    return {
        "page_id": page_id,
        "sent_to_board": sent_to_board,
        "paused": paused,
        "silenced": silenced,
        "board_id": board_id,
        "error": send_error,
        "warnings": compat_warnings,
    }


#: Longest accepted template line and line_metadata document for an override
#: (security F1 on #2451): far beyond any board row, small enough that one
#: request cannot park a megabyte per display in settings.json.
MAX_OVERRIDE_LINE_CHARS = 2048
MAX_OVERRIDE_METADATA_BYTES = 8192


def _known_board(settings_service, board_id: str | None) -> str | None:
    """The real id of the display *board_id* names (``None`` means the primary), or None if no board has it.

    Only real board ids count: the store's internal ``__primary__`` key is an
    unknown board here, never another name for the primary.
    """
    if not board_id:
        return settings_service.get_primary_board_id()
    if any(b.get("id") == board_id for b in settings_service.get_board_settings().boards or []):
        return board_id
    return None


def _override_board(settings_service, board_id: str | None) -> str | None:
    """For a write: the real id of the display *board_id* names; 404 for an unknown id."""
    board = _known_board(settings_service, board_id)
    if board_id and board is None:
        raise HTTPException(status_code=404, detail=f"Board not found: {board_id}")
    return board


def _drop_board_cache(board_id: str | None) -> None:
    """Make *board_id*'s next pass re-render, so an override shows (or goes) now."""
    svc = get_service()
    if not svc:
        return
    runtime = svc.runtime_for(board_id)
    if runtime is not None:
        runtime.last_active_page_content = None
        # A manual write that ended the previous override may have left an
        # adoption pending; this override must be painted, not adopted.
        runtime.adopt_pending = None
    else:
        svc._last_active_page_content = None


@router.get("/settings/temporary-override", response_model=TemporaryOverrideResponse, responses={**ERROR_404})
async def get_temporary_override(board_id: str | None = None):
    """Get one display's temporary override status (``board_id``; omit for the primary display).

    A read, so an unknown ``board_id`` falls back to "no override" rather than
    404 (API_CONVENTIONS: writes 404, reads fall back): a poll racing a
    display's deletion gets the correct answer for a display that is gone.

    An expired override reports ``active: false`` and null ``started_at`` /
    ``expires_at`` even while its revert is pending. Polling never consumes
    that pending revert; the display engine handles it for this board.
    """
    settings_service = get_settings_service()
    board = _known_board(settings_service, board_id)
    if board_id and board is None:
        return _temporary_override_payload(None, board_id)
    return _temporary_override_payload(settings_service.get_temporary_override(board), board)


@router.get("/settings/temporary-overrides", response_model=TemporaryOverrideList)
async def list_temporary_overrides():
    """Every display's live temporary override, one entry per display that has one (H1).

    Expired overrides are omitted without consuming their pending reverts.
    Polling this list does not prevent the display engine from handling them.
    """
    settings_service = get_settings_service()
    return TemporaryOverrideList(
        overrides=[
            _temporary_override_payload(override, board_id)
            for board_id, override in settings_service.list_temporary_overrides().items()
        ]
    )


@router.post(
    "/settings/temporary-override",
    response_model=TemporaryOverrideResponse,
    responses={**ERROR_404},
)
async def set_temporary_override(request: TemporaryOverrideRequest):
    """
    Activate a temporary override, from a saved page or from inline content.

    Exactly one of ``page_id`` or ``template`` must be supplied.

    Body:
      - page_id (str): Page (or collection) to show during the override
      - template (list[str]): Inline one-off board content, never persisted as
        a Page (issue #1787)
      - line_metadata (list[dict], optional): Per-line alignment/wrap for the
        inline form
      - device_type (str, optional): Geometry the inline content was composed
        for ("flagship" | "note" | "note_array" | "panel"); defaults to flagship
      - notes_wide / notes_tall (int, optional): note_array geometry
      - grid_rows / grid_cols (int, required for "panel"): panel geometry
      - duration_minutes (int, optional): How long to show it (1–480). Omit for
        an indefinite override that lasts until the user cancels it.
      - revert_mode (str, optional): "schedule" | "blank" | "page" (default: "schedule")
      - revert_page_id (str, optional): Required when revert_mode is "page"
      - board_id (str, optional): The display to override; omit for the primary
        display. Each display has its own override (H1).

    Deliberately not guarded by silence or pause: a user-initiated override is
    meant to beat the silence schedule (issue #949).
    """
    from datetime import datetime, timedelta

    from src.devices import (
        ABSOLUTE_MIN_GRID_COLS,
        ABSOLUTE_MIN_GRID_ROWS,
        DEFAULT_DEVICE_TYPE,
        DEVICE_TYPES,
        MAX_GRID_COLS,
        MAX_GRID_ROWS,
        MAX_NOTES_PER_AXIS,
    )

    from .service import (
        TEMPORARY_OVERRIDE_DURATION_MAX,
        TEMPORARY_OVERRIDE_DURATION_MIN,
        VALID_REVERT_MODES,
        TemporaryOverride,
    )

    settings_service = get_settings_service()
    page_service = get_page_service()
    board = _override_board(settings_service, request.board_id)

    page_id = request.page_id
    template = request.template

    if page_id and template is not None:
        raise HTTPException(status_code=422, detail="Supply either page_id or template, not both")
    if not page_id and template is None:
        raise HTTPException(status_code=422, detail="Either page_id or template is required")

    device_type = None
    line_metadata = None
    notes_wide = None
    notes_tall = None
    grid_rows = None
    grid_cols = None

    if template is not None:
        # --- Inline (one-off) form ---
        if not isinstance(template, list) or not template:
            raise HTTPException(status_code=422, detail="template must be a non-empty list of strings")
        if not all(isinstance(line, str) for line in template):
            raise HTTPException(status_code=422, detail="template must contain only strings")
        if any(len(line) > MAX_OVERRIDE_LINE_CHARS for line in template):
            raise HTTPException(
                status_code=422, detail=f"each template line must be at most {MAX_OVERRIDE_LINE_CHARS} characters"
            )

        device_type = request.device_type or DEFAULT_DEVICE_TYPE
        if device_type not in DEVICE_TYPES:
            raise HTTPException(status_code=422, detail=f"device_type must be one of {list(DEVICE_TYPES)}")

        line_metadata = request.line_metadata
        if line_metadata is not None and (
            not isinstance(line_metadata, list) or not all(isinstance(m, dict) for m in line_metadata)
        ):
            raise HTTPException(status_code=422, detail="line_metadata must be a list of objects")
        if line_metadata is not None and len(json.dumps(line_metadata)) > MAX_OVERRIDE_METADATA_BYTES:
            raise HTTPException(
                status_code=422, detail=f"line_metadata must be at most {MAX_OVERRIDE_METADATA_BYTES} bytes"
            )

        for key, raw in (("notes_wide", request.notes_wide), ("notes_tall", request.notes_tall)):
            if raw is None:
                continue
            try:
                value = int(raw)
            except (TypeError, ValueError):
                raise HTTPException(status_code=422, detail=f"{key} must be an integer") from None
            if not (1 <= value <= MAX_NOTES_PER_AXIS):
                raise HTTPException(status_code=422, detail=f"{key} must be between 1 and {MAX_NOTES_PER_AXIS}")
            if key == "notes_wide":
                notes_wide = value
            else:
                notes_tall = value

        if device_type == "panel":
            for key, raw, low, high in (
                # Any grid a board can have, down to an LED board's 1x5.
                ("grid_rows", request.grid_rows, ABSOLUTE_MIN_GRID_ROWS, MAX_GRID_ROWS),
                ("grid_cols", request.grid_cols, ABSOLUTE_MIN_GRID_COLS, MAX_GRID_COLS),
            ):
                if raw is None:
                    raise HTTPException(status_code=422, detail=f"{key} is required for a panel")
                try:
                    value = int(raw)
                except (TypeError, ValueError):
                    raise HTTPException(status_code=422, detail=f"{key} must be an integer") from None
                if not (low <= value <= high):
                    raise HTTPException(status_code=422, detail=f"{key} must be between {low} and {high}")
                if key == "grid_rows":
                    grid_rows = value
                else:
                    grid_cols = value

        dims = resolve_dimensions(device_type, notes_wide or 1, notes_tall or 1, grid_rows, grid_cols)
        if len(template) > dims.rows:
            raise HTTPException(
                status_code=422,
                detail=f"template has {len(template)} lines but this board fits {dims.rows}",
            )
    else:
        # --- Saved page form (unchanged; collections are also valid) ---
        if not is_collection_id(page_id):
            if not page_service.get_page(page_id):
                raise HTTPException(status_code=404, detail=f"Page not found: {page_id}")
        else:
            collection_service = get_collection_service()
            if not collection_service.get_collection(page_id):
                raise HTTPException(status_code=404, detail=f"Collection not found: {page_id}")

    duration_minutes = request.duration_minutes
    expires_at = None
    if duration_minutes is not None:
        try:
            duration_minutes = int(duration_minutes)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="duration_minutes must be an integer") from None
        if not (TEMPORARY_OVERRIDE_DURATION_MIN <= duration_minutes <= TEMPORARY_OVERRIDE_DURATION_MAX):
            raise HTTPException(
                status_code=422,
                detail=f"duration_minutes must be between {TEMPORARY_OVERRIDE_DURATION_MIN} and {TEMPORARY_OVERRIDE_DURATION_MAX}",
            )
        expires_at = (datetime.now(UTC) + timedelta(minutes=duration_minutes)).isoformat()

    revert_mode = request.revert_mode
    if revert_mode not in VALID_REVERT_MODES:
        raise HTTPException(status_code=422, detail=f"revert_mode must be one of {VALID_REVERT_MODES}")

    revert_page_id = request.revert_page_id
    if revert_mode == "page":
        if not revert_page_id:
            raise HTTPException(status_code=422, detail="revert_page_id is required when revert_mode is 'page'")
        if not is_collection_id(revert_page_id):
            if not page_service.get_page(revert_page_id):
                raise HTTPException(status_code=404, detail=f"Revert page not found: {revert_page_id}")

    override = TemporaryOverride(
        page_id=page_id or None,
        expires_at=expires_at,
        revert_mode=revert_mode,
        revert_page_id=revert_page_id,
        template=template,
        line_metadata=line_metadata,
        device_type=device_type,
        notes_wide=notes_wide,
        notes_tall=notes_tall,
        grid_rows=grid_rows,
        grid_cols=grid_cols,
    )
    settings_service.set_temporary_override(override, board_id=board)

    # Clear that display's cache so its next pass sends the override immediately
    _drop_board_cache(board)

    return _temporary_override_payload(override, board)


@router.delete(
    "/settings/temporary-override",
    response_model=ClearTemporaryOverrideResponse,
    response_model_exclude_unset=True,
    responses={**ERROR_404},
)
async def clear_temporary_override(
    board_id: str | None = None, undo: bool = False, raw_request: Request = None, response: Response = None
):
    """Cancel atomically. Opt into a one-use, actor/display-bound 30s Undo receipt."""
    from contextlib import nullcontext

    from src.override_undo import actor_identity, content_owners

    settings_service = get_settings_service()
    with content_owners(settings_service) if undo else nullcontext(()) as revision:
        board = _override_board(settings_service, board_id)
        override, token, deadline = settings_service.cancel_temporary_override(
            board, actor=actor_identity(raw_request), undo=undo, content_revision=revision
        )
    _drop_board_cache(board)
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    result = {"revert_mode": override.revert_mode if override else None}
    if undo:
        result.update(undo_token=token, undo_expires_at=deadline)
    return result


@router.post(
    "/settings/temporary-override/undo",
    response_model=TemporaryOverrideResponse,
    responses=errors(404, 409),
)
async def undo_temporary_override(request: UndoTemporaryOverrideRequest, raw_request: Request, response: Response):
    """Consume server authority once; never accept a client payload or extend expiry.

    A stale/expired/used receipt or a mutation in progress returns409. Refresh
    state after failure; automatic mutation retries are not supported.
    """
    from src.override_undo import actor_identity, content_owners

    settings_service = get_settings_service()
    with content_owners(settings_service) as revision:
        board = _override_board(settings_service, request.board_id)
        try:
            override = settings_service.undo_temporary_override(
                board, request.undo_token, actor=actor_identity(raw_request), content_revision=revision
            )
        except ValueError as exc:
            logger.info("Temporary override Undo refused")
            raise HTTPException(status_code=409, detail=str(exc)) from None
    _drop_board_cache(board)
    response.headers["Cache-Control"] = "no-store"
    logger.info("Temporary override Undo restored")
    return _temporary_override_payload(override, board)


# ---------------------------------------------------------------------------
# Downgrade bridge notice (output-plugins plan D8)
# ---------------------------------------------------------------------------


@router.get("/settings/restore-notice", response_model=SettingsRestoreNoticeResponse)
async def get_settings_restore_notice():
    """Whether this boot restored the pre-upgrade settings snapshot.

    Set when a rollback found settings.json written by a newer FiestaBoard and
    stepped back onto ``settings.json.v{N}_backup``. The notice names the file
    the newer settings were moved to, so the web UI can tell the user where
    changes made since the upgrade went. Stays set until dismissed.
    """
    return SettingsRestoreNoticeResponse(notice=get_settings_service().get_restore_notice())


@router.delete(
    "/settings/restore-notice",
    response_model=SettingsRestoreNoticeResponse,
    responses=errors(500),
)
async def dismiss_settings_restore_notice():
    """Dismiss the restore notice. Idempotent; the set-aside file is kept.

    Raises:
        500 when the notice could not be removed from the data directory.
    """
    try:
        get_settings_service().dismiss_restore_notice()
    except OSError as e:
        logger.error(f"Could not dismiss the settings restore notice: {e}")
        raise HTTPException(status_code=500, detail="Could not dismiss the settings restore notice.") from e
    return SettingsRestoreNoticeResponse(notice=None)


@router.get("/settings/polling", response_model=PollingSettings, responses={**ERROR_404})
async def get_polling_settings(board_id: str | None = None):
    """Get one board's polling intervals; omitted id means primary."""
    settings_service = get_settings_service()
    try:
        polling = (
            settings_service.get_polling_settings(board_id=board_id)
            if board_id is not None
            else settings_service.get_polling_settings()
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return polling.to_dict()


@router.put("/settings/polling", response_model=PollingSettingsResponse, responses={**ERROR_400, **ERROR_404})
async def update_polling_settings(request: PollingSettingsUpdate):
    """
    Update polling interval settings.

    Accepted body fields:
    - board_id: The board to update (omitted means primary)
    - interval_seconds: How often FiestaBoard checks active page (10–3600)
    - board_read_interval_local: How often to read board state in local mode (min 20)
    - board_read_interval_cloud: How often to read board state in cloud mode (min 20)

    Only the intervals present in the body are changed.
    """
    settings_service = get_settings_service()
    provided = request.model_dump(exclude_unset=True)
    board_id = provided.pop("board_id", None)
    try:
        if board_id is not None:
            settings_service.get_polling_settings(board_id=board_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    updates = {
        ("polling_interval_seconds" if key == "interval_seconds" else key): value for key, value in provided.items()
    }
    try:
        polling = settings_service.update_polling_settings(updates, board_id=board_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    return {**polling.to_dict(), "requires_restart": False}


@router.get("/settings/board", response_model=BoardSettingsResponse, dependencies=[flat_board_fields_notice()])
async def get_board_settings():
    """Get current board settings (display type, boards array, devices)."""
    settings_service = get_settings_service()
    board = settings_service.get_board_settings()
    return board.to_dict()


@router.put(
    "/settings/board",
    response_model=BoardSettingsUpdateResponse,
    responses={**ERROR_400},
    dependencies=[flat_board_fields_notice()],
)
async def update_board_settings(request: BoardSettingsUpdate, http_request: Request = None):
    """
    Update board settings.

    Body may include:
    - board_type: "black", "white", or null for default
    - devices: list of device types (e.g. ["flagship", "note"]) for backward compatibility
    - boards: full list of board instance dicts

    Exactly one is acted on per call, in the order devices, boards,
    board_type — unchanged from before the conventions pass. The list-shape
    checks the handler used to hand-roll are now the request model's job, so
    a non-list `devices` is a 422 rather than a 400.

    A `boards` save that resizes a board in place (an LED board's text size
    moves a Pixoo between 10 x 16 and 8 x 10) drops the board's old-shape
    frames before its client is rebuilt, moves an output-plugin board's
    pages sized for the old grid onto the new one (`retargeted_pages`), and
    reports the references that still do not fit (`incompatible_references`).
    """
    settings_service = get_settings_service()
    provided = request.model_dump(exclude_unset=True)

    try:
        if "devices" in provided:
            board = settings_service.set_devices(provided["devices"])
            reinitialize_board_clients()
            return board.to_dict()
        if "boards" in provided:
            before = [dict(b) for b in (settings_service.get_board_settings().boards or []) if isinstance(b, dict)]
            if phone_policy.is_phone(http_request):
                from .phone_displays import first_board_needing_key

                needs_key = first_board_needing_key(provided["boards"], before)
                if needs_key is not None:
                    return JSONResponse(
                        phone_policy.key_required_body(
                            f"Enter the key for display {needs_key!r} again: its connection settings changed."
                        ),
                        status_code=400,
                    )
            _check_board_entries(provided["boards"], before)
            board = settings_service.set_boards(provided["boards"])
            resized = _resized_boards(before, board.boards)
            # Drop each resized board's old-shape frames BEFORE rebuilding
            # its client (as PATCH /panels does on a re-fit): the stale frame
            # must never be drawn, or transitioned from, on the new grid.
            for _old, new in resized:
                release_board_frames(new.get("id"))
            reinitialize_board_clients()
            return {**board.to_dict(), **_follow_resized_boards(resized, board.boards)}
        if "board_type" in provided:
            board = settings_service.set_board_type(provided["board_type"])
            return board.to_dict()
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e

    raise HTTPException(
        status_code=400,
        detail="One of board_type, devices, or boards is required",
    )


def _check_board_entries(boards: list[dict], before: list[dict]) -> None:
    """422 for a board entry whose identity fields are malformed.

    ``device_type: 12345`` and ``name: null`` used to be accepted, and then
    every GET /v1/boards/{id} answered 500. Checks only fields that are new or
    differ from the stored board, so a client echoing every board back can
    still save around an older odd record. A trimmed name is written back.
    """
    from src.outputs.registry import output_registry

    stored = {b.get("id"): b for b in before}
    errors: list[dict] = []

    def fail(index: int, field: str, msg: str) -> None:
        errors.append({"loc": ("body", "boards", index, field), "msg": msg, "type": "value_error"})

    for index, entry in enumerate(boards):
        existing = stored.get(entry.get("id")) or {}
        changed = [f for f in ("device_type", "name", "output") if f in entry and entry[f] != existing.get(f)]
        if "device_type" in changed and not (isinstance(entry["device_type"], str) and entry["device_type"].strip()):
            fail(index, "device_type", "device_type must be a non-empty string")
        if "name" in changed:
            name = entry["name"]
            if not isinstance(name, str) or not name.strip():
                fail(index, "name", "name must be a non-empty string")
            else:
                entry["name"] = name.strip()
        if "output" in changed:
            output = entry["output"]
            if not isinstance(output, str):
                fail(index, "output", "output must be a string")
            elif output.strip() and output_registry().get(output.strip()) is None:
                fail(index, "output", f"output {output.strip()!r} is not installed")
    if errors:
        raise RequestValidationError(errors)


def _resized_boards(before: list[dict], after: list[dict]) -> list[tuple[dict, dict]]:
    """``(old, new)`` for each board kept across a save whose grid changed."""
    from src.devices import size_key

    old_by_id = {b.get("id"): b for b in before}
    resized = []
    for new in after:
        old = old_by_id.get(new.get("id"))
        if old is not None and size_key(*geometry_of(old)) != size_key(*geometry_of(new)):
            resized.append((old, dict(new)))
    return resized


def _follow_resized_boards(resized: list[tuple[dict, dict]], boards: list[dict]) -> dict[str, list[dict]]:
    """Retarget pages after a resize; the references that still do not fit.

    Only an output-plugin board's pages follow it: its grid is set by its
    device model and text size, which the user just chose. A Vestaboard or
    FiestaPanel resize stays warn-only (issue #1250), as it was.
    """
    from src.devices import BUILTIN_OUTPUT_IDS, size_key
    from src.outputs.registry import resolve_output_id
    from src.pages.retarget import add_resize, retarget_pages
    from src.pages.service import find_incompatible_board_references

    resizes: dict = {}
    for old, new in resized:
        if resolve_output_id(new) not in BUILTIN_OUTPUT_IDS:
            add_resize(resizes, old, new)
    moved = retarget_pages(resizes, {size_key(*geometry_of(b)) for b in boards}, allow_shrink=True) if resizes else []
    incompatible = [
        {"board_id": new.get("id") or "", "board_name": new.get("name") or "", **ref}
        for _old, new in resized
        for ref in find_incompatible_board_references(new)
    ]
    return {"retargeted_pages": moved, "incompatible_references": incompatible}


@router.post(
    "/settings/board/add",
    response_model=BoardSettingsResponse,
    status_code=201,
    responses={**ERROR_400},
    dependencies=[flat_board_fields_notice()],
)
async def add_board_instance(request: AddBoardRequest):
    """Add a new board instance. Body: device_type, optional name and other board fields.

    Answers 201 with the board settings the new board now lives in — a
    create, per the conventions doc. Unknown fields are forwarded to
    BoardInstance.from_dict as before (the request model allows extras), so
    a caller can still supply tiles, code62_glyph, and friends.
    """
    settings_service = get_settings_service()
    try:
        board = settings_service.add_board(request.model_dump(exclude_unset=True))
        reinitialize_board_clients()
        return board.to_dict()
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.delete(
    "/settings/board/{board_id}",
    response_model=BoardSettingsResponse,
    responses={**ERROR_400, **ERROR_404, **ERROR_409},
    dependencies=[flat_board_fields_notice()],
)
async def remove_board_instance(board_id: str):
    """Remove a board instance by ID.

    A board still referenced by a FiestaPanel is removed by deleting the
    panel — pulling it out from under a live panel blanks the TV and
    orphans the panel, so that request is refused with a 409.
    """
    referencing_panel = next(
        (p for p in get_panel_service().list_panels() if p.board_id == board_id),
        None,
    )
    if referencing_panel is not None:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Board is in use by FiestaPanel '{referencing_panel.name}'. "
                "Delete the panel in Settings → FiestaPanel instead."
            ),
        )
    settings_service = get_settings_service()
    try:
        board = settings_service.remove_board(board_id)
    except BoardNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    reinitialize_board_clients()
    return board.to_dict()


@router.post(
    "/settings/board/{board_id}/pause",
    response_model=BoardPauseResponse,
    responses={**ERROR_404},
)
async def set_board_paused(board_id: str, request: BoardPauseRequest):
    """Pause or resume a board (issue #970).

    Body: ``{"paused": bool}``. When paused, FiestaBoard will not push
    anything to this board from any code path (polling loop, schedule,
    manual sends, plugin triggers, MQTT, debug, welcome, etc) until the
    board is resumed.

    ``paused`` is a ``StrictBool``. The handler used to hand-roll
    ``isinstance(x, bool)`` for exactly this reason: a plain ``bool`` field
    would coerce ``"yes"`` / ``1`` / ``"on"`` to True and silently stop the
    board.
    """
    _require_board(board_id)
    settings_service = get_settings_service()
    paused = settings_service.set_paused(request.paused, board_id=board_id)
    return {
        "board_id": board_id,
        "paused": paused,
        "board_settings": settings_service.get_board_settings().to_dict(),
    }


async def _legacy_board_action(board_id: str, action: str, inputs: dict):
    """Run the ``vestaboard`` output's board-settings *action* on saved board
    *board_id*, for the two legacy routes below (plan D8: they stay, pinned in
    ``tests/golden/api_routes.json``, and delegate). 404 for an unknown
    board; the action's refusals as their status and detail.
    """
    from src.devices import BoardInstance
    from src.outputs.actions import execute_action
    from src.outputs.hooks import OutputActionError
    from src.outputs.registry import output_registry, resolve_output_id

    boards = get_settings_service().get_board_settings().boards or []
    stored = next((b for b in boards if b.get("id") == board_id), None)
    if stored is None:
        raise HTTPException(status_code=404, detail=f"Board {board_id} not found")
    definition = output_registry().get(resolve_output_id(stored))
    if definition is None:
        raise HTTPException(status_code=503, detail="The board's output is not installed.")
    try:
        return await execute_action(
            definition,
            action,
            board=BoardInstance.from_dict(stored).to_dict(),
            board_id=board_id,
            inputs=inputs,
            live_driver=_live_board_driver,
            invalidate=_invalidate_board_content,
        )
    except OutputActionError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/settings/board/{board_id}/detect-size",
    response_model=DetectBoardSizeResponse,
    responses={**ERROR_400, **ERROR_404},
)
async def detect_board_size(board_id: str):
    """Auto-detect a board's device type and dimensions from its live layout.

    Runs the saved board's output-defined ``detect_geometry`` action. An
    output without that action returns the board's configured grid, with
    ``source: configured``. Vestaboards read their current layout through
    the live driver's own transport and classify that grid.

    Returns ``device_type``, ``rows``, ``cols`` and — for note arrays —
    ``notes_wide``, ``notes_tall`` and ``matched_preset``, plus the geometry's
    ``source`` (``detected`` or ``configured``).

    Errors: 404 (unknown board), 400 (board not configured, or a local-mode
    note array, whose size its tile assignments define), 422 (board returned
    no layout, or an unclassifiable grid).
    """
    from src.devices import dimensions_of
    from src.outputs.registry import output_registry, resolve_output_id

    boards = get_settings_service().get_board_settings().boards or []
    board = next((item for item in boards if item.get("id") == board_id), None)
    if board is None:
        raise HTTPException(status_code=404, detail=f"Board {board_id} not found")
    definition = output_registry().get(resolve_output_id(board))
    if definition is None:
        raise HTTPException(status_code=503, detail="The board's output is not installed.")
    if not any(action.id == "detect_geometry" for action in definition.actions):
        dims = dimensions_of(board)
        return {
            "device_type": board["device_type"],
            "rows": dims.rows,
            "cols": dims.cols,
            "notes_wide": board.get("notes_wide"),
            "notes_tall": board.get("notes_tall"),
            "source": "configured",
        }
    outcome = await _legacy_board_action(board_id, "detect_geometry", {})
    if outcome.geometry is not None:
        return dict(outcome.geometry)
    rows, cols = outcome.detail.get("rows"), outcome.detail.get("cols")
    if rows is None or cols is None:
        raise HTTPException(
            status_code=422,
            detail=f"Board {board_id} returned no layout — board may be blank or unreachable",
        )
    try:
        classify_dimensions(rows, cols)
        reason = "not a Vestaboard size"
    except ValueError as exc:
        reason = str(exc)
    raise HTTPException(
        status_code=422,
        detail=f"Board {board_id} returned an unclassifiable grid ({rows}×{cols}): {reason}",
    )


@router.post(
    "/settings/board/{board_id}/identify",
    response_model=BoardIdentifyResponse,
    responses={**ERROR_400, **ERROR_404, **errors(503)},
)
async def identify_board_tiles(board_id: str, request: BoardIdentifyRequest):
    """Flash slot positions onto local note-array tiles (monitor-arrangement style).

    The ``vestaboard`` output's ``identify`` action: each targeted tile shows
    a 3×15 pattern labeling its slot so the user can see which physical board
    answers for which grid position. The real frame is restored
    automatically on the next display-loop cycle (the board's content dedupe
    and client caches are invalidated); on a paused board the pattern
    persists until the board is resumed.

    Saved tiles are flashed through the board's live driver, as a write of
    its runtime; an unsaved tile (the credential override) through a
    throwaway instance on a private runtime.

    Errors: 404 (unknown board), 400 (not a note array in local mode, bad
    target, or missing/unknown tile), 503 (the board has no live
    connection to flash its saved tiles through).
    """
    inputs = request.model_dump(exclude_none=True)
    outcome = await _legacy_board_action(board_id, "identify", inputs)
    return {"board_id": board_id, "results": list(outcome.detail.get("results", []))}


@router.get("/settings/wizard", response_model=WizardStateBody, responses={**ERROR_400})
async def get_wizard_state():
    """How the setup wizard ended on this install: ``completed``, ``skipped`` or ``null``."""
    return WizardStateBody(state=get_settings_service().get_wizard_state())


@router.put("/settings/wizard", response_model=WizardStateBody, responses={**ERROR_400})
async def set_wizard_state(request: WizardStateBody):
    """Record how the setup wizard ended (plan D18).

    ``completed`` or ``skipped`` keeps the wizard away from every browser:
    first run is "no board has a usable output AND the wizard was neither
    completed nor skipped". ``null`` clears it.
    """
    try:
        settings = get_settings_service().set_wizard_state(request.state)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    return WizardStateBody(state=settings.state)


@router.get("/settings/display", response_model=DisplaySettingsResponse)
async def get_display_settings():
    """Get current web UI display settings."""
    settings_service = get_settings_service()
    return settings_service.get_display_settings().to_dict()


@router.put("/settings/display", response_model=DisplaySettingsResponse, responses={**ERROR_400})
async def update_display_settings(request: DisplaySettingsUpdate):
    """
    Update web UI display settings.

    Body may include:
    - reduce_motion: bool — force reduced-motion CSS behaviour in the UI
    - board_animations: "on" | "desktop" | "off" — control split-flap board
      animation. "desktop" disables it on mobile screens only.
    - site_animations: "on" | "off" — control general UI transitions/hovers.
    - board_flap_speed: "hardware" | "quick" | "standard" | "relaxed", or a
      raw millisecond count clamped to [8, 2000] — how fast a tile flips one
      character in the ON-SCREEN board preview. Default "standard" (80ms).
      This is not the physical board: pacing for the hardware lives in
      /settings/transitions (step_interval_ms / step_size).
    """
    settings_service = get_settings_service()
    display = settings_service.update_display_settings(request.model_dump(exclude_unset=True))
    return display.to_dict()


@router.get("/settings/location", response_model=LocationSettingsResponse)
async def get_location_settings():
    """Get current location settings for sun-based schedules (sunrise/sunset)."""
    settings_service = get_settings_service()
    return settings_service.get_location_settings().to_dict()


@router.put("/settings/location", response_model=LocationSettingsResponse, responses={**ERROR_400})
async def update_location_settings(request: LocationSettingsUpdate):
    """
    Update location settings for sun-based schedules.

    Body may include:
    - latitude: float | null — Location latitude (-90 to 90)
    - longitude: float | null — Location longitude (-180 to 180)
    """
    settings_service = get_settings_service()
    location = settings_service.update_location_settings(request.model_dump(exclude_unset=True))
    return location.to_dict()


@router.get("/settings/location/sun-times", response_model=SunTimesResponse, responses={**ERROR_400})
async def get_location_sun_times(date: str | None = None):
    """
    Get sunrise and sunset times for the configured location on a given date.

    Query params:
    - date: ISO date string (YYYY-MM-DD); defaults to today in the configured timezone.

    Returns sunrise and sunset as HH:MM strings, or null values if location is not
    configured or sun times cannot be computed (e.g. polar day/night).
    """
    from datetime import date as date_cls

    from src.schedules.sun_times import (
        get_effective_timezone,
        get_sun_times,
        get_today_in_timezone,
    )

    settings_service = get_settings_service()
    location = settings_service.get_location_settings()

    if location.latitude is None or location.longitude is None:
        return {"sunrise": None, "sunset": None, "location_configured": False}

    timezone_str = get_effective_timezone()

    if date:
        try:
            target_date = date_cls.fromisoformat(date)
        except ValueError:
            from fastapi import HTTPException

            raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.") from None
    else:
        target_date = get_today_in_timezone(timezone_str)

    times = get_sun_times(location.latitude, location.longitude, target_date, timezone_str)
    if times is None:
        return {"sunrise": None, "sunset": None, "location_configured": True}

    return {
        "sunrise": times["sunrise"].strftime("%H:%M"),
        "sunset": times["sunset"].strftime("%H:%M"),
        "location_configured": True,
    }


@router.get(
    "/settings/location/sun-times-week",
    response_model=SunTimesWeekResponse,
    responses={**ERROR_400},
)
async def get_location_sun_times_week(week_start: str):
    """
    Get sunrise and sunset times for each day of a 7-day week.

    Query params:
    - week_start: ISO date string (YYYY-MM-DD) for the first day of the week.

    Returns a map of date strings to { sunrise, sunset } HH:MM values.
    """
    from datetime import date as date_cls
    from datetime import timedelta

    from src.schedules.sun_times import get_effective_timezone, get_sun_times

    settings_service = get_settings_service()
    location = settings_service.get_location_settings()

    if location.latitude is None or location.longitude is None:
        return {"location_configured": False, "dates": {}}

    timezone_str = get_effective_timezone()

    try:
        start = date_cls.fromisoformat(week_start)
    except ValueError:
        from fastapi import HTTPException

        raise HTTPException(status_code=400, detail="Invalid week_start format. Use YYYY-MM-DD.") from None

    result: dict = {}
    for i in range(7):
        day = start + timedelta(days=i)
        times = get_sun_times(location.latitude, location.longitude, day, timezone_str)
        if times:
            result[day.isoformat()] = {
                "sunrise": times["sunrise"].strftime("%H:%M"),
                "sunset": times["sunset"].strftime("%H:%M"),
            }

    return {"location_configured": True, "dates": result}


def _beta_view() -> dict:
    flags = get_settings_service().get_plugin_settings()
    return {
        "settings": {
            "transition_plugins_enabled": flags.transition_plugins_enabled,
            # Deprecated: display plugins need no opt-in since settings v7.
            "output_plugins_enabled": True,
        }
    }


@router.get(
    "/settings/beta",
    response_model=BetaSettingsResponse,
    deprecated=True,
    dependencies=[deprecation_notice(successor=_BETA_SUCCESSOR)],
)
async def get_beta_settings():
    """The two plugin flags. Deprecated: removed in v11, read
    ``GET /settings/plugins`` (settings v6 moved them there)."""
    return _beta_view()


@router.put(
    "/settings/beta",
    response_model=BetaSettingsResponse,
    responses={**ERROR_500},
    deprecated=True,
    dependencies=[deprecation_notice(successor=_BETA_SUCCESSOR)],
)
async def update_beta_settings(request: BetaSettingsUpdate):
    """Set the two plugin flags. Deprecated: removed in v11, write
    ``PUT /settings/plugins`` (settings v6 moved them there).

    Body may include ``transition_plugins_enabled``; any other key is
    ignored, ``output_plugins_enabled`` included (settings v7: display
    plugins need no opt-in, and it reads ``true``).
    """
    provided = {k: v for k, v in request.model_dump(exclude_unset=True).items() if v is not None}
    if provided:
        get_settings_service().update_plugin_settings(provided)
    return _beta_view()


@router.get("/settings/plugins", response_model=PluginSettingsResponse)
async def get_plugin_settings():
    """Get plugin system settings."""
    settings_service = get_settings_service()
    return settings_service.get_plugin_settings().to_dict()


@router.put("/settings/plugins", response_model=PluginSettingsResponse, responses={**ERROR_400})
async def update_plugin_settings(request: PluginSettingsUpdate):
    """Update plugin system settings.

    Body may include:
    - auto_update: bool — when true, plugins are updated automatically in the background.
    - transition_plugins_enabled: bool — let displays and pages use the
      experimental (deprecated) transition plugins. Takes effect at once.
    - output_plugins_enabled: deprecated and ignored (removed in v11).
      Display plugins need no opt-in since settings v7, and the field
      always reads ``true``.

    ``transition_plugins_enabled`` was ``PUT /settings/beta`` until
    settings v6.

    Every flag is a ``StrictBool``: ``"yes"`` is a 422, not a silent
    opt-in.
    """
    settings_service = get_settings_service()
    updated = settings_service.update_plugin_settings(request.model_dump(exclude_unset=True))
    return updated.to_dict()


@router.get("/settings/all", response_model=AllSettingsResponse)
async def get_all_settings():
    """
    Get all settings in a single request.

    Returns consolidated settings for the settings page including:
    - general config (timezone, etc.)
    - silence_schedule plugin config
    - polling interval settings
    - transitions: the first display's transition (deprecated, until v11)
    - output settings
    - board settings
    - mqtt integration settings
    - display settings
    - service status (running)
    """
    settings_service = get_settings_service()
    config_manager = get_config_manager()

    # Get silence schedule config (stored under features, not plugins)
    silence_feature = config_manager.get_feature("silence_schedule") or {}

    # Get all other settings
    general = config_manager.get_general()
    polling = settings_service.get_polling_settings()
    transitions = settings_service.get_transition_settings()
    output = settings_service.get_output_settings()
    board = settings_service.get_board_settings()
    mqtt = settings_service.get_mqtt_settings()
    display = settings_service.get_display_settings()
    location = settings_service.get_location_settings()
    plugins = settings_service.get_plugin_settings()
    schedule = settings_service.get_schedule_settings()

    return {
        "general": general,
        "silence_schedule": {"config": silence_feature},
        "polling": polling.to_dict(),
        "transitions": {**transitions.to_dict(), "available_strategies": VALID_STRATEGIES},
        "output": output.to_dict(),
        "board": board.to_dict(),
        "mqtt": mqtt.to_dict(mask_secrets=True),
        "display": display.to_dict(),
        "location": location.to_dict(),
        "plugins": plugins.to_dict(),
        "schedule": schedule.to_dict(),
        "status": {
            "running": _api("_service_running"),
        },
    }


def _hdmi_kiosk_supported() -> bool:
    """The in-app HDMI kiosk controls exist only on FiestaPi installs with a
    reachable fiestaupdater sidecar — the sidecar is the sole component that
    can mutate the host OS (via its Docker socket)."""
    return _fiestaboard_profile() == "pi" and _updater_probe()


@router.get("/settings/hdmi-kiosk", response_model=HdmiKioskStatusResponse)
async def get_hdmi_kiosk_status():
    """Status of the FiestaPi HDMI kiosk (Settings → FiestaPanel UI).

    ``enabled`` is always present — null where the platform cannot report one
    — so a client can tell "off" from "unknown" without inspecting which keys
    arrived.
    """
    if not _hdmi_kiosk_supported():
        return {"supported": False, "status": "unsupported", "enabled": None}
    status: dict = {"status": "unknown", "enabled": None}
    try:
        resp = await asyncio.to_thread(requests.get, f"{_updater_url()}/hdmi/status", timeout=3)
        if resp.status_code == 200:
            body = resp.json()
            if isinstance(body, dict):
                status = body
    except Exception as e:
        logger.debug("fiestaupdater /hdmi/status fetch failed: %s", e)
    return {"supported": True, **status}


@router.post(
    "/settings/hdmi-kiosk",
    response_model=HdmiKioskActionResponse,
    responses={**ERROR_400, **ERROR_409, **ERROR_502},
)
async def set_hdmi_kiosk(request: HdmiKioskRequest):
    """Enable or disable the HDMI kiosk on this FiestaPi.

    Proxies to the sidecar's fixed /hdmi/enable | /hdmi/disable verbs; the
    sidecar performs the host-side install through its Docker socket. Body:
    ``{"enabled": bool}``.

    ``enabled`` is a ``StrictBool``: the handler used to hand-roll
    ``isinstance(x, bool)`` so ``"yes"`` could not install a kiosk, and a
    plain ``bool`` field would have undone that.
    """
    if not _hdmi_kiosk_supported():
        raise HTTPException(
            status_code=400,
            detail="HDMI kiosk controls are only available on FiestaPi installs with the updater sidecar",
        )
    verb = "enable" if request.enabled else "disable"
    try:
        resp = await asyncio.to_thread(
            requests.post,
            f"{_updater_url()}/hdmi/{verb}",
            headers={"Authorization": f"Bearer {_updater_token()}"},
            timeout=10,
        )
    except Exception as e:
        raise internal_error(e, "Reaching the updater sidecar", status_code=502, logger=logger) from e
    if resp.status_code == 404:
        # Fleet sidecar predates the hdmi verbs. The Pi's boot service pulls
        # the newest sidecar image on every boot, so a reboot upgrades it.
        raise HTTPException(
            status_code=409,
            detail="The updater sidecar on this Pi is too old for HDMI controls — reboot the Pi to update it, then try again",
        )
    if resp.status_code not in (200, 202):
        raise HTTPException(status_code=502, detail=f"Updater sidecar error: {resp.status_code}")
    try:
        return resp.json()
    except Exception:
        return {"status": "queued", "action": f"hdmi_{verb}"}
