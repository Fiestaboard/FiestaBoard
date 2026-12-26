"""FastAPI router for the template variables / validation / render endpoints.

Handlers were moved here verbatim from ``src/api_server.py`` (Phase 2 slice 8,
Task 8) and the conventions pass was applied in the same commit.

Collaborators resolve from their canonical homes at **module import time**, so
this module never loads ``src.api_server``
(``tests/test_small_domains_decoupled.py`` asserts that in a fresh
interpreter). Tests that need to stub a collaborator patch it where this
module binds it — ``src.templates.routes.<name>`` — not
``src.api_server.<name>``.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, HTTPException

from src.api_deprecation import superseded_by_v1
from src.api_errors import errors
from src.board_guards import _board_is_paused, _find_board, _require_board, silence_verdict
from src.board_send_executor import run_board_preview
from src.devices import geometry_of, resolve_dimensions
from src.display_runtime import live_driver
from src.led.charsets import has_extended_markup, validate_message
from src.outputs.board_profile import board_character_set
from src.outputs.cells import extended_markup_kw, project_for_output
from src.outputs.display_profile import display_profile_for_board, display_profile_for_client
from src.plugins.registry import get_plugin_registry
from src.settings.service import get_settings_service
from src.text_to_board import text_to_board_array

from .debug import RenderDebug
from .diagnostics import LineReport, RenderReport
from .engine import get_template_engine
from .expressions import function_signatures
from .filters import TEMPLATE_FILTERS
from .models import (
    FormulaFunctionsResponse,
    TemplateRenderCheckedResponse,
    TemplateRenderLiveRequest,
    TemplateRenderLiveResponse,
    TemplateRenderRequest,
    TemplateValidateRequest,
    TemplateValidationResponse,
    TemplateVariablesResponse,
)
from .preview import Preview, PreviewError, hub_instant

logger = logging.getLogger(__name__)

router = APIRouter(tags=["templates"])

_LOG_EXCERPT_CHARS = 200


def _log_excerpt(template: object) -> str:
    """A bounded, escaped excerpt of a user template for the log.

    ``repr`` escapes newlines and control characters, so a template cannot
    forge log lines (QA C8), and the cut keeps a large template out of the log.
    """
    text = repr(template)
    if len(text) <= _LOG_EXCERPT_CHARS:
        return text
    return f"{text[:_LOG_EXCERPT_CHARS]}... ({len(text)} chars)"


# No 4xx of its own: it reads the in-process template engine and plugin
# registry, both of which always exist — an install with no plugins answers
# empty catalogs. See the declared_errors exception in
# tests/conventions_manifest.json.
@router.get(
    "/templates/variables",
    response_model=TemplateVariablesResponse,
    dependencies=[superseded_by_v1("GET /templates/variables")],
)
async def get_template_variables():
    """
    Get available template variables by source.

    Returns a dictionary mapping source names to available field names.
    Use these in templates as {{source.field}}, e.g., {{weather.temperature}}.
    Also includes rich metadata (descriptions, types, previews) and variable
    groups when declared by the plugin.
    """
    template_engine = get_template_engine()
    registry = get_plugin_registry()

    # ``get_all_variables_with_metadata`` builds a FETCH-ALL template context,
    # and ``get_available_variables`` can trigger an auto-discovery fetch, so
    # this route can block for the full context-build budget. It is an
    # ``async def``, which means that block would be the whole event loop.
    variables, max_lengths, metadata, groups = await asyncio.to_thread(
        lambda: (
            template_engine.get_available_variables(),
            template_engine.get_variable_max_lengths(),
            registry.get_all_variables_with_metadata(),
            registry.get_all_variable_groups(),
        )
    )

    return TemplateVariablesResponse.model_validate(
        {
            "variables": variables,
            "max_lengths": max_lengths,
            "variable_metadata": metadata,
            "variable_groups": groups,
            "colors": {
                "red": 63,
                "orange": 64,
                "yellow": 65,
                "green": 66,
                "blue": 67,
                "violet": 68,
                "white": 69,
                "black": 70,
            },
            "symbols": ["sun", "star", "cloud", "rain", "snow", "storm", "fog", "partly", "heart", "check", "x"],
            # From the one roster the engine, the MCP instructions and the chat
            # prompt all read, so the editor cannot advertise a different set
            # (this list used to omit the real ``zeropad:N``).
            "filters": [spelling for spelling, _summary in TEMPLATE_FILTERS],
            "formatting": {
                "fill_space": {
                    "syntax": "{{fill_space}}",
                    "description": "Expands to fill remaining space on the line. Use multiple for multi-column layouts.",
                },
                "fill_space_repeat": {
                    "syntax": "{{fill_space_repeat:pattern}}",
                    "description": "Fills remaining space with repeating colors or characters. Examples: {{fill_space_repeat:red}} or {{fill_space_repeat:-}}",
                },
            },
            "syntax_examples": {
                "variable": "{{weather.temperature}}",
                "variable_with_filter": "{{weather.temperature|pad:3}}",
                "color_inline": "{{red}} Warning {{red}}",
                "color_code": "{63}",
                "symbol": "{sun}",
                "wrap": "{{star_trek.quote|wrap}}",
                "fill_space": "Left{{fill_space}}Right",
                "fill_space_three_columns": "A{{fill_space}}B{{fill_space}}C",
            },
        }
    )


@router.post("/templates/validate", response_model=TemplateValidationResponse, responses=errors(422))
async def validate_template(request: TemplateValidateRequest):
    """
    Validate template syntax.

    Body should include:
    - template: Template string or list of lines to validate
    - board_id: Optional board to validate for; a board whose character set
      is rich measures line length in the tiles it draws (extended markup)
    - device_type / notes_wide / notes_tall / grid_rows / grid_cols: the
      geometry to validate at, as for ``POST /templates/render``
    - line_metadata: per-line ``{alignment, wrap}``; a wrapped line is never
      too long

    Every line is measured at the width the template renders at (#1176): the
    request's geometry, else the board's, else the Flagship's 22 columns.
    Returns the problems found and the ``rows`` / ``cols`` validated at.
    """
    from src.devices import DEFAULT_DEVICE_TYPE, board_context_for

    template = request.template
    line_metadata = request.line_metadata

    # Handle both string and list input. ``line_metadata`` has one entry per
    # list element; an element holding a newline is several lines to measure,
    # and each takes its element's entry so the elements after it keep theirs.
    rows_kw: dict = {}
    if isinstance(template, list):
        # Render keeps a list's first ``rows`` lines; validate flags the rest (H5).
        rows_kw = {"rows": None}
        if line_metadata is not None:
            line_metadata = [
                meta
                for index, element in enumerate(template)
                for meta in [line_metadata[index] if index < len(line_metadata) else {}] * (element.count("\n") + 1)
            ]
        template = "\n".join(template)

    check = _CharsetCheck(request.board_id)
    device_type, notes_wide, notes_tall, grid_rows, grid_cols = _render_geometry(request, check.board)
    dims = board_context_for(device_type or DEFAULT_DEVICE_TYPE, notes_wide, notes_tall, grid_rows, grid_cols)

    template_engine = get_template_engine()
    if rows_kw:
        rows_kw["rows"] = dims.rows
    # A formula is checked against the render's own data, which may fetch
    # plugin data: a worker thread, not the event loop (as render does).
    problems = await asyncio.to_thread(
        lambda: template_engine.validate_template(
            template, cols=dims.cols, line_metadata=line_metadata, **rows_kw, **check.render_kw
        )
    )

    return TemplateValidationResponse(
        valid=len(problems) == 0,
        errors=[
            {"line": e.line, "column": e.column, "message": e.message, "code": e.code, "max_length": e.max_length}
            for e in problems
        ],
        rows=dims.rows,
        cols=dims.cols,
    )


# No 4xx of its own: the function table is a module-level constant, so this
# route cannot fail on anything the caller controls. See the declared_errors
# exception in tests/conventions_manifest.json.
@router.get(
    "/templates/formula-functions",
    response_model=FormulaFunctionsResponse,
    dependencies=[superseded_by_v1("GET /templates/formula-functions")],
)
async def get_formula_functions():
    """
    Return metadata for every built-in formula function.

    Response shape:
      { "functions": { NAME: { "category": str, "signature": str, "summary": str } } }

    Intended for editor tooling (autocomplete, function picker).
    """
    return FormulaFunctionsResponse.model_validate({"functions": function_signatures()})


@router.post(
    "/templates/render",
    response_model=TemplateRenderCheckedResponse,
    # `charset` / `charset_issues` are set only for a board-targeted render,
    # so every other response is exactly what it always was.
    response_model_exclude_unset=True,
    responses=errors(400, 422),
)
async def render_template(request: TemplateRenderRequest):
    """
    Render a template with current data.

    ``request_seq``, when sent, comes back unchanged on every answer (the page
    editor drops answers to requests it has superseded). ``include_geometry``
    adds ``canvas_geometry`` for a pixel-matrix ``board_id`` with canvases.

    Body should include:
    - template: Template string or list of lines to render

    Optional ``board_id``: render for that board — with extended markup when
    its output's character set is rich — and report ``charset`` and
    ``charset_issues``, every cell of the result that set draws differently
    (FiestaUI ``validateMessage`` parity), for the editor's warnings.

    Useful for previewing template output before saving as a page.
    """
    response = await _render_template(request)
    if request.request_seq is not None:
        response.request_seq = request.request_seq
    return response


async def _render_template(request: TemplateRenderRequest) -> TemplateRenderCheckedResponse:
    """``POST /templates/render`` without the ``request_seq`` echo."""
    template = request.template
    check = _CharsetCheck(request.board_id)
    device_type, notes_wide, notes_tall, grid_rows, grid_cols = _render_geometry(request, check.board)

    # Row count must come from the same geometry ``render_lines`` renders at.
    # A ``DEVICE_DIMENSIONS`` lookup cannot: it has no ``note_array`` key, so
    # an array fell through to flagship's 6 rows on the blank path below while
    # the body rendered 3 rows of one note (issue #2032). ``board_context_for``
    # resolves every device type, arrays included, and falls back to the
    # default for an unknown one exactly as ``render_lines`` does.
    from src.devices import DEFAULT_DEVICE_TYPE, board_context_for

    dims = board_context_for(device_type or DEFAULT_DEVICE_TYPE, notes_wide, notes_tall, grid_rows, grid_cols)
    num_rows = dims.rows
    if request.debug is not None and dims.rows * dims.cols > 4096:
        raise HTTPException(status_code=400, detail="Debug allows at most 4096 board cells")
    inspection = (
        RenderDebug(trace=request.debug.trace, source_map=request.debug.source_map)
        if request.debug is not None
        else None
    )

    if request.canvases and request.preview is not None:
        raise HTTPException(
            status_code=422, detail="A preview is not available for a page with pixel canvases yet (H6)."
        )
    if request.canvases:
        return await render_template_with_canvases(
            request, check, (device_type, notes_wide, notes_tall, grid_rows, grid_cols)
        )

    # Early return for empty templates to avoid unnecessary processing
    blank = TemplateRenderCheckedResponse(
        rendered="\n".join([""] * num_rows), lines=[""] * num_rows, line_count=num_rows, **check.result(None)
    )
    if isinstance(template, list):
        if not template or all(not line.strip() for line in template):
            if inspection is not None:
                inspection.finish("", rows=num_rows, cols=dims.cols, extended_markup=True)
                empty_report = RenderReport(
                    lines=[
                        LineReport(
                            line=i + 1,
                            first_row=i + 1 if i < num_rows else None,
                            rows_wanted=1,
                            rows_shown=1 if i < num_rows else 0,
                            clip=None if i < num_rows else "beyond_board",
                        )
                        for i in range(len(template))
                    ]
                )
                return TemplateRenderCheckedResponse(
                    **blank.model_dump(exclude_unset=True),
                    diagnostics=empty_report.to_json(),
                    debug=inspection.to_json(),
                )
            return blank
    elif isinstance(template, str) and not template.strip():
        return blank

    template_engine = get_template_engine()
    line_metadata = request.line_metadata
    report = RenderReport() if request.diagnostics or inspection is not None else None
    preview = _preview(request.preview)

    try:
        # Rendering fetches plugin data, so it belongs on a worker thread, not
        # on the event loop. The engine's own fetch is demand-driven, so a
        # template naming four variables fetches four plugins, not every one.
        if isinstance(template, list):
            logger.debug("Rendering template lines: %s", _log_excerpt(template))
            rendered = await asyncio.to_thread(
                template_engine.render_lines,
                template,
                line_metadata=line_metadata,
                device_type=device_type,
                notes_wide=notes_wide,
                notes_tall=notes_tall,
                grid_rows=grid_rows,
                grid_cols=grid_cols,
                report=report,
                preview=preview,
                debug=inspection,
                **check.lines_kw,
            )
        else:
            logger.debug("Rendering template string: %s", _log_excerpt(template))
            rendered = await asyncio.to_thread(
                template_engine.render, template, report=report, preview=preview, **check.render_kw
            )

        lines = rendered.split("\n")
        return TemplateRenderCheckedResponse(
            rendered=rendered,
            lines=lines,
            line_count=len(lines),
            **check.result(rendered),
            **_diagnostics(report),
            **({"debug": inspection.to_json()} if inspection is not None else {}),
            **({"sources": preview.sources} if preview is not None else {}),
        )
    except PreviewError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except Exception as e:
        logger.error(f"Template rendering error: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=f"Template rendering failed: {str(e)}") from e


async def render_template_with_canvases(request: TemplateRenderRequest, check: _CharsetCheck, geometry: tuple):
    """``POST /templates/render`` for a template with pixel canvases (the page editor's preview).

    Renders exactly as the page would: an unsaved template page with these
    canvases through :meth:`PageService.render_page` — text flows around
    ``flow`` canvases, every covered cell is blank — and, for a pixel-matrix
    target board, the canvases' ``layers`` and ``canvas_issues``. An area
    that starts outside the grid is a 422, as it is on a page save.
    """
    from src.pages.service import draws_pixels

    # H5's line report, asked for: flow canvases count the cells a line skips
    # ("36 of 32 columns"), so the editor's overflow card can say so (LED-A).
    report = RenderReport() if request.diagnostics else None
    pixels = draws_pixels(check.display)
    stage = [] if request.include_geometry and pixels else None
    result = await _render_canvas_page(
        request, geometry, check.display, check.render_kw, report=report, canvas_geometry=stage
    )
    rendered = result.formatted
    lines = rendered.split("\n")
    extra: dict = {}
    if pixels:
        extra = {
            "layers": [layer.to_json() for layer in result.layers or ()],
            "canvas_issues": [issue.to_json() for issue in result.canvas_issues or ()],
        }
    if stage is not None:
        extra["canvas_geometry"] = stage
    return TemplateRenderCheckedResponse(
        rendered=rendered,
        lines=lines,
        line_count=len(lines),
        **check.result(rendered),
        **extra,
        **_diagnostics(report),
    )


async def _render_canvas_page(
    request, geometry, display, render_kw, report: RenderReport | None = None, canvas_geometry: list | None = None
):
    """Render an unsaved page through the same canvas layout as saved pages.

    Fills *report* (H5's line report) and *canvas_geometry* (the canvas
    stage's, see :mod:`src.canvas.stage`) when given.
    """
    from src.devices import DEFAULT_DEVICE_TYPE
    from src.pages.models import Page
    from src.pages.service import get_page_service

    device_type, notes_wide, notes_tall, grid_rows, grid_cols = geometry
    template = request.template if isinstance(request.template, list) else request.template.split("\n")
    try:
        page = Page(
            name="preview",
            type="template",
            template=template,
            line_metadata=request.line_metadata,
            device_type=device_type or DEFAULT_DEVICE_TYPE,
            notes_wide=notes_wide,
            notes_tall=notes_tall,
            grid_rows=grid_rows,
            grid_cols=grid_cols,
            canvases=request.canvases,
        )
    except ValueError as e:  # pydantic ValidationError included
        raise HTTPException(status_code=422, detail=str(e)) from e

    result = await asyncio.to_thread(
        get_page_service().render_page,
        page,
        display=display,
        report=report,
        canvas_geometry=canvas_geometry,
        **render_kw,
    )
    if not result.available:
        raise HTTPException(status_code=400, detail=f"Template rendering failed: {result.error}")
    return result


def _preview(model) -> Preview | None:
    """The request's ``preview`` for the engine, its ``at`` in the hub's timezone."""
    if model is None:
        return None
    return Preview(
        values=dict(model.values),
        missing=list(model.missing),
        at=hub_instant(model.at) if model.at is not None else None,
        data=model.data,
    )


def _diagnostics(report: RenderReport | None) -> dict:
    """The response's ``diagnostics`` when the request asked for it (H5);
    nothing otherwise, so a response without it is unchanged."""
    return {"diagnostics": report.to_json()} if report is not None else {}


def _render_geometry(request, board: dict | None) -> tuple:
    """``(device_type, notes_wide, notes_tall, grid_rows, grid_cols)`` to render at.

    The request's own geometry when it names a device type; otherwise the
    target board's grid — a render for a 10x16 panel is 10x16, not the
    Flagship default (the engine already sends the board's grid).
    """
    if request.device_type is None and board is not None:
        return tuple(geometry_of(board))
    return (request.device_type, request.notes_wide, request.notes_tall, request.grid_rows, request.grid_cols)


class _CharsetCheck:
    """A render targeted at a board: how to render, and what to report.

    Every render speaks extended markup (plan D19; split-flap boards too
    since the Task 12 flip, :func:`src.outputs.cells.charset_extended_markup`).
    No board named: no extra fields. A board named: its resolved character
    set (plan D17) decides the issues reported. The effective profile limits
    authoring to what its writer delivers, including integer-only viewers.
    A board whose set is unavailable reports ``charset: null``.
    """

    def __init__(self, board_id: str | None) -> None:
        self.targeted = board_id is not None
        board = _find_board(board_id) if board_id is not None else None
        #: The board named, when it exists.
        self.board = board
        #: What the board draws (its size and face included), for the
        #: plugins a board-sized render fetches; ``None`` with no board.
        self.display = display_profile_for_board(board) if board is not None else None
        # The model can describe an LED appearance while its output accepts
        # only integer character frames. Match the shared delivery profile.
        self.charset = (
            dict(self.display.character_set)
            if self.display is not None and self.display.character_set is not None
            else board_character_set(board)
            if board is not None
            else None
        )
        self.render_kw: dict = {"extended_markup": True} if has_extended_markup(self.charset) else {}

    @property
    def lines_kw(self) -> dict:
        """:attr:`render_kw` plus ``display``, for ``render_lines`` (which
        builds the plugins' :class:`~src.devices.BoardContext`)."""
        return {**self.render_kw, "display": self.display} if self.display is not None else dict(self.render_kw)

    def result(self, rendered: str | None) -> dict:
        if not self.targeted:
            return {}
        if self.charset is None:
            return {"charset": None, "charset_issues": None}
        issues = validate_message(rendered or "", self.charset).issues
        return {"charset": self.charset["id"], "charset_issues": [i.to_dict() for i in issues]}


@router.post("/templates/render/live", response_model=TemplateRenderLiveResponse, responses=errors(400, 404, 422))
async def render_template_live(request: TemplateRenderLiveRequest):
    """
    Render a template and send it to a board (live edit mode).

    Body should include:
    - template: Template string or list of lines to render
    - board_id: Optional board ID to target (defaults to first configured board)

    - override_silence: Send even while the board is silenced (default false)

    Returns the rendered result plus whether it was sent to the board. During
    silence the render is still returned (the editor preview keeps working)
    but nothing is written unless override_silence is true (issue #1943);
    ``silenced`` says so. Live output is never held for later.
    """
    template = request.template
    board_id = request.board_id

    template_engine = get_template_engine()
    settings_service = get_settings_service()
    line_metadata = request.line_metadata

    # The target board, resolved before rendering: a board whose output draws
    # a rich character set renders with its extended markup (plan D19), and
    # a request that names no geometry renders at the board's grid.
    # (An unknown board_id is a 404 only once there is something to send: a
    # blank template answers blank rows and touches no board.)
    board_settings = settings_service.get_board_settings()
    boards = board_settings.boards if board_settings else []
    target_board = None
    if board_id:
        target_board = _find_board(board_id)
    elif boards:
        target_board = boards[0]
    device_type, notes_wide, notes_tall, grid_rows, grid_cols = _render_geometry(request, target_board)

    # Same note-array-aware resolution as ``render_template`` above (#2032):
    # ``DEVICE_DIMENSIONS`` has no ``note_array`` key, so the blank path used
    # to answer flagship rows for an array.
    from src.devices import DEFAULT_DEVICE_TYPE, board_context_for

    dims = board_context_for(device_type or DEFAULT_DEVICE_TYPE, notes_wide, notes_tall, grid_rows, grid_cols)
    num_rows = dims.rows

    # A blank template answers blank rows and touches no board.
    if isinstance(template, list):
        blank = not template or all(not line.strip() for line in template)
    else:
        blank = not template.strip()
    if blank and request.canvases is None:
        return TemplateRenderLiveResponse(
            rendered="\n".join([""] * num_rows),
            lines=[""] * num_rows,
            line_count=num_rows,
            sent_to_board=False,
            board_id=board_id,
        )

    if board_id and target_board is None:
        _require_board(board_id)
    client = live_driver(target_board.get("id")) if target_board else None
    render_kw = extended_markup_kw(client)
    # The plugins see the board the render is sent to: its size and face.
    display = display_profile_for_client(client) if client is not None else None
    if display is None and target_board is not None:
        display = display_profile_for_board(target_board)

    # Explicit [] also renders/sends an empty page to clear removed canvases.
    layers = ()
    canvas_extra = {}
    # H5's line report, asked for: a page with canvases fills it too (LED-A).
    report = RenderReport() if request.diagnostics else None
    if request.canvases is not None:
        from src.pages.service import draws_pixels

        result = await _render_canvas_page(
            request, (device_type, notes_wide, notes_tall, grid_rows, grid_cols), display, render_kw, report=report
        )
        rendered = result.formatted
        layers = result.layers or ()
        if draws_pixels(display):
            canvas_extra = {
                "layers": [layer.to_json() for layer in layers],
                "canvas_issues": [issue.to_json() for issue in result.canvas_issues or ()],
            }

    else:
        # Preserve the text-only render path for callers without canvases.
        try:
            if isinstance(template, list):
                rendered = await asyncio.to_thread(
                    template_engine.render_lines,
                    template,
                    line_metadata=line_metadata,
                    device_type=device_type,
                    notes_wide=notes_wide,
                    notes_tall=notes_tall,
                    grid_rows=grid_rows,
                    grid_cols=grid_cols,
                    report=report,
                    **render_kw,
                    **({"display": display} if display is not None else {}),
                )
            else:
                rendered = await asyncio.to_thread(template_engine.render, template, report=report, **render_kw)
        except Exception as e:
            logger.error(f"Template rendering error: {e}", exc_info=True)
            raise HTTPException(status_code=400, detail=f"Template rendering failed: {str(e)}") from e
    sent_to_board = False
    paused = False
    silenced = False
    if target_board:
        # Silence first (issue #1943), then pause (issue #970) — each reported
        # on its own. The render is still returned to the caller so the live
        # editor preview keeps updating; only the board write is skipped.
        silenced = silence_verdict(
            target_board.get("id"), override_silence=request.override_silence, what="live template send"
        ).silenced
        if _board_is_paused(board_id=target_board.get("id")):
            logger.info("Board %s is paused - skipping live template send", target_board.get("id"))
            paused = True
        if not silenced and not paused:
            # The board's LIVE driver: a live edit is a write of the board's
            # runtime — it preempts a running transition, shares the engine's
            # send lock and floor, and lands in the frame cache, so the engine
            # knows the board now shows the edit.
            if client:
                geometry = geometry_of(target_board)
                device_type = geometry.device_type
                dims = resolve_dimensions(*geometry)
                board_array, rich = project_for_output(
                    client, rendered, dims.rows, dims.cols, flap=text_to_board_array, layers=layers
                )

                transition_settings = settings_service.get_transition_settings(target_board.get("id"))
                # Live editor sends are rapid-fire; a "plugin:<id>" system
                # default would run a multi-second frame animation per edit.
                # Fall back to an instant send for plugin strategies.
                from src.outputs.transitions import TRANSITION_PLUGIN_PREFIX

                live_strategy = transition_settings.strategy
                if isinstance(live_strategy, str) and live_strategy.startswith(TRANSITION_PLUGIN_PREFIX):
                    live_strategy = None
                try:
                    # Live-editor previews get their own bounded pool (#1878):
                    # rapid-fire keystroke sends must not occupy the workers
                    # /refresh, /force-refresh and POST /pages/{id}/send need.
                    success, was_sent = await run_board_preview(
                        client.render,
                        board_array,
                        strategy=live_strategy,
                        step_interval_ms=transition_settings.step_interval_ms,
                        step_size=transition_settings.step_size,
                        force=True,
                        **rich,
                    )
                    sent_to_board = was_sent
                    if was_sent and request.override_silence:
                        # A newer explicit write beats a message held during silence.
                        from src import silence_queue

                        silence_queue.discard(target_board.get("id"))
                except Exception as e:
                    logger.error(f"Live send to board failed: {e}", exc_info=True)

    lines = rendered.split("\n")
    return TemplateRenderLiveResponse(
        rendered=rendered,
        lines=lines,
        line_count=len(lines),
        sent_to_board=sent_to_board,
        paused=paused,
        silenced=silenced,
        board_id=target_board.get("id") if target_board else None,
        **canvas_extra,
        **_diagnostics(report),
    )
