"""Pydantic models for the ``/templates`` API (Phase 2 slice 8).

These endpoints are the page editor's backend: the variable catalog drives
autocomplete, the validator drives the inline error markers, and the two
render endpoints drive the preview pane and live-edit sends.

``template`` is ``str | list[str]`` everywhere because the editor sends a list
of lines and the older callers (and the MCP tools) send one string; both are
supported and the distinction is meaningful — a list is padded to the device's
row count, a bare string is not.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator, model_validator

from src.canvas.models import Canvas, validate_page_canvases
from src.canvas.schemas import CanvasGeometryModel, CanvasIssueModel, CanvasLayerModel
from src.devices import (
    ABSOLUTE_MIN_GRID_COLS,
    ABSOLUTE_MIN_GRID_ROWS,
    MAX_GRID_COLS,
    MAX_GRID_ROWS,
    MAX_NOTES_PER_AXIS,
    DeviceType,
    board_context_for,
)
from src.templates.expressions import MAX_STRING_LENGTH, find_formulas


class TemplateVariablesResponse(BaseModel):
    """``GET /templates/variables`` — everything the editor autocompletes on."""

    variables: dict[str, list[str]] = Field(description="Source name -> available field names")
    max_lengths: dict[str, int] = Field(description="Variable -> longest rendered width, for layout hints")
    variable_metadata: dict[str, Any] = Field(default_factory=dict)
    variable_groups: dict[str, Any] = Field(default_factory=dict)
    colors: dict[str, int] = Field(description="Colour name -> flap code (63-70)")
    symbols: list[str]
    filters: list[str]
    formatting: dict[str, Any]
    syntax_examples: dict[str, str]


class FormulaFunctionEntry(BaseModel):
    """One built-in formula function, as the function picker lists it."""

    category: str
    signature: str
    summary: str


class FormulaFunctionsResponse(BaseModel):
    """``GET /templates/formula-functions``."""

    functions: dict[str, FormulaFunctionEntry]


#: A preview's variable path: ``plugin[:instance](.segment)*``, at most 8 segments.
_PREVIEW_PATH = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_]*(?::[A-Za-z0-9_\-]+)?(?:\.[A-Za-z0-9_\-]+){0,7}$")
#: Bounds of one preview (H6): entries, path length, value nesting, years from now.
PREVIEW_MAX_ENTRIES = 64
PREVIEW_MAX_PATH = 128
PREVIEW_MAX_DEPTH = 6
PREVIEW_MAX_YEARS = 10


def _depth(value: Any) -> int:
    if isinstance(value, dict):
        return 1 + max((_depth(v) for v in value.values()), default=0)
    if isinstance(value, list):
        return 1 + max((_depth(v) for v in value), default=0)
    return 0


def _check_preview_path(path: str) -> str:
    if len(path) > PREVIEW_MAX_PATH or not _PREVIEW_PATH.match(path):
        raise ValueError(
            f"{path[:40]!r} is not a variable path (plugin[:instance].field…, at most 8 segments and "
            f"{PREVIEW_MAX_PATH} characters)"
        )
    return path


class RenderPreview(BaseModel):
    """``preview`` on ``POST /templates/render``: this render only, never a board (H6).

    Precedence: the hub's data (``data``), then ``missing`` removes, then
    ``values`` sets. Paths are the template's own (``weather.temperature``,
    ``muni:home.departures.0.eta``); a one-segment path is the whole plugin.
    """

    values: dict[str, Any] = Field(
        default_factory=dict,
        max_length=PREVIEW_MAX_ENTRIES,
        description='Sample values by variable path: any JSON value, e.g. 70, "" (empty) or a list of items.',
    )
    missing: list[str] = Field(
        default_factory=list,
        max_length=PREVIEW_MAX_ENTRIES,
        description=(
            "Plugin ids or variable paths to treat as unavailable: variables render ???, formulas see #REF, "
            "so DEFAULT/IFERROR fallbacks show."
        ),
    )
    at: datetime | None = Field(
        default=None,
        description=(
            "The instant NOW() and TODAY() see, ISO 8601; without an offset it is in the hub's timezone. Plugin "
            "data is not time-shifted."
        ),
    )
    data: Literal["live", "cached"] = Field(
        default="live",
        description=(
            "live: today's data, refetching a stale plugin. cached: every plugin with an earlier result is served "
            "from it however old, without fetching (sources says how old)."
        ),
    )

    @field_validator("values")
    @classmethod
    def _values_bounded(cls, values: dict[str, Any]) -> dict[str, Any]:
        for path in values:
            _check_preview_path(path)
        if len(json.dumps(values, separators=(",", ":"), default=str)) > MAX_STRING_LENGTH:
            raise ValueError(f"preview values are larger than {MAX_STRING_LENGTH} bytes")
        if any(_depth(value) > PREVIEW_MAX_DEPTH for value in values.values()):
            raise ValueError(f"a preview value nests deeper than {PREVIEW_MAX_DEPTH} levels")
        return values

    @field_validator("missing")
    @classmethod
    def _missing_bounded(cls, missing: list[str]) -> list[str]:
        return [_check_preview_path(path) for path in missing]

    @field_validator("at")
    @classmethod
    def _at_near(cls, at: datetime | None) -> datetime | None:
        if at is None:
            return None
        now = datetime.now(UTC) if at.tzinfo is not None else datetime.now()
        if abs(at - now) > timedelta(days=366 * PREVIEW_MAX_YEARS):
            raise ValueError(f"at must be within {PREVIEW_MAX_YEARS} years of now")
        return at


class PreviewSource(BaseModel):
    """What the hub's own data for one plugin is, beside a preview."""

    state: Literal["fresh", "stale", "live", "none"] = Field(
        description=(
            "fresh: fetched within its refresh interval; stale: older (it stopped updating); live: computed on "
            "every render; none: the hub has no data."
        )
    )
    updated_at: str | None = Field(default=None, description="When that data was fetched (UTC, whole seconds).")


class TemplateTarget(BaseModel):
    """The template and the display it is for, shared by render and validate.

    ``device_type`` is the ``DeviceType`` Literal, not a bare string: the
    renderer falls back to flagship geometry for anything it does not know.
    ``notes_wide``/``notes_tall`` size a ``note_array`` (``15·notes_wide`` by
    ``3·notes_tall``, issue #2032); ``grid_rows``/``grid_cols`` size a
    ``panel`` and are required for one. With no ``device_type`` the
    ``board_id`` board's own geometry is used, else the Flagship's.
    ``line_metadata`` is the page's per-line ``{alignment, wrap}``.
    """

    template: str | list[str]
    board_id: str | None = None
    device_type: DeviceType | None = None
    notes_wide: int = Field(default=1, ge=1, le=MAX_NOTES_PER_AXIS)
    notes_tall: int = Field(default=1, ge=1, le=MAX_NOTES_PER_AXIS)
    grid_rows: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_ROWS, le=MAX_GRID_ROWS)
    grid_cols: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_COLS, le=MAX_GRID_COLS)
    line_metadata: list[dict[str, Any]] | None = None

    #: The 422 a panel without a grid gets, worded for the route's action.
    _PANEL_NEEDS_A_GRID: ClassVar[str] = "A panel render needs grid_rows and grid_cols"

    @model_validator(mode="after")
    def _panel_needs_a_grid(self) -> TemplateTarget:
        if self.device_type == "panel" and (self.grid_rows is None or self.grid_cols is None):
            raise ValueError(self._PANEL_NEEDS_A_GRID)
        return self


class TemplateValidateRequest(TemplateTarget):
    """``POST /templates/validate`` request body.

    Validates at the width the template renders at (#1176), resolved exactly
    as ``POST /templates/render`` resolves it: the request's own geometry when
    it names a ``device_type``, else the ``board_id`` board's grid, else the
    Flagship's 22 columns. ``board_id`` also measures line length in the tiles
    that board draws, so extended markup (spans, blocks, icons) counts by its
    cells when its character set is rich (plan D19). An unknown board
    validates as split-flap at the request's geometry, as with no
    ``board_id``. A line whose ``line_metadata`` turns ``wrap`` on is never
    too long: render wraps it.
    """

    _PANEL_NEEDS_A_GRID: ClassVar[str] = "Validating for a panel needs grid_rows and grid_cols"


class TemplateValidationError(BaseModel):
    """One problem, positioned for the editor's gutter marker."""

    line: int = Field(description="1-based line number.")
    column: int = Field(description="0-based column. For line_too_long it is the board width: where the cut starts.")
    message: str
    code: Literal[
        "mismatched_braces",
        "line_too_long",
        "unknown_filter",
        "unknown_source",
        "unknown_field",
        "formula",
        "beyond_board",
        "wrap_stopped",
    ] = Field(description="The kind of problem, for the editor's marker and wording.")
    max_length: int | None = Field(
        default=None,
        description="line_too_long only: the most tiles the line can render (variables at their longest). Null otherwise.",
    )


class TemplateValidationResponse(BaseModel):
    """``POST /templates/validate``.

    ``valid: false`` at 200 is the *verdict* this endpoint exists to report,
    not a failed request — the caller asked "is this template well formed?"
    and got an answer. The conventions ratchet's ``no_200_on_failure`` rule
    only flags a literal ``{"valid": False}`` constant, which this never
    returns; the field is computed from the error list.
    """

    valid: bool
    errors: list[TemplateValidationError]
    rows: int = Field(description="The board height the template was validated for.")
    cols: int = Field(description="The board width, in tiles, every line was measured against.")


class FormulaTraceSelection(BaseModel):
    """One formula's H5 location, in Unicode code points."""

    model_config = ConfigDict(extra="forbid")
    line: int = Field(ge=1, description="1-based template line.")
    start: int = Field(ge=0, description="0-based opening-brace offset, in Unicode code points.")


class RenderDebugRequest(BaseModel):
    """Bounded, read-only editor inspection (H7)."""

    model_config = ConfigDict(extra="forbid")
    trace: FormulaTraceSelection | None = None
    source_map: bool = False


class TemplateRenderRequest(TemplateTarget):
    """``POST /templates/render`` request body.

    ``device_type`` is the ``DeviceType`` Literal, not a bare string: the
    renderer falls back to flagship geometry for anything it does not know,
    so a typo used to render at the wrong size and answer 200.

    ``notes_wide``/``notes_tall`` size a ``note_array``, whose grid is not
    fixed: ``15·notes_wide`` columns by ``3·notes_tall`` rows. Without them
    the preview rendered every array as a single 3x15 Note, so a
    ``{{filled:-}}`` line stopped one note short of the board the same page
    filled correctly when sent (issue #2032). Bounds match
    :class:`src.pages.models.Page` so a page and its preview accept exactly
    the same geometry; both are ignored for ``flagship`` and ``note``.

    ``grid_rows``/``grid_cols`` size a ``panel`` (a FiestaPanel's explicit
    per-character grid) and are required for one: a panel has no implied
    size, so rendering without them would silently answer flagship geometry.

    ``board_id`` renders for that board: with extended markup when its
    output's character set is rich (plan D19), and — on ``/templates/render``
    — checked against that set (see :class:`TemplateRenderResponse`). It
    does not choose the geometry; the fields above do. An unknown board is a
    read's safe default: rendered as split-flap, nothing checked.
    """

    #: The page's pixel canvases for preview and live rendering. Their cells are blanked (or text flows around a
    #: ``flow`` canvas) on every board; for a pixel-matrix ``board_id`` the
    #: response also carries their ``layers`` and ``canvas_issues``.
    canvases: list[Canvas] | None = None
    #: Also report what each formula evaluated to and what each template line
    #: produced (``diagnostics`` in the response). Off by default.
    diagnostics: bool = False
    debug: RenderDebugRequest | None = Field(
        default=None,
        description="H7: selected formula execution trace and/or per-cell authored source map. Implies diagnostics; preview render only.",
    )
    #: Sample data, missing data, a clock or cached data for this render only
    #: (H6). Refused by ``/templates/render/live``, which writes the board.
    preview: RenderPreview | None = None
    #: Canvas stage A0: also answer ``canvas_geometry``, each canvas's
    #: resolved shapes and placement, for a pixel-matrix ``board_id`` with
    #: canvases. The page editor's preview only; refused by the live render.
    include_geometry: bool = False
    #: The client's own counter for this request, echoed unchanged as
    #: ``request_seq`` so it can drop answers to requests it has superseded.
    #: Never stored and never part of a cache key. Not a page ``revision``.
    request_seq: StrictInt | None = Field(default=None, ge=0, le=2**53 - 1)

    @model_validator(mode="after")
    def _debug_bounded(self) -> TemplateRenderRequest:
        if self.debug is None:
            return self
        if not isinstance(self.template, list):
            raise ValueError("Debug requires a list template")
        if self.canvases is not None:
            raise ValueError("Debug is not available for pixel canvas layouts")
        if len(self.template) > 64 or sum(map(len, self.template)) > 16384:
            raise ValueError("Debug allows at most 64 lines and 16384 template code points")
        if self.device_type is not None:
            dims = board_context_for(self.device_type, self.notes_wide, self.notes_tall, self.grid_rows, self.grid_cols)
            if dims.rows * dims.cols > 4096:
                raise ValueError("Debug allows at most 4096 board cells")
        formulas = [
            (line, start, body)
            for line, text in enumerate(self.template, 1)
            for start, _end, body in find_formulas(text)
        ]
        if len(formulas) > 64:
            raise ValueError("Debug allows at most 64 formulas")
        selected = self.debug.trace
        if selected is not None:
            matches = [body for line, start, body in formulas if line == selected.line and start == selected.start]
            if not matches:
                raise ValueError("Debug trace must select an existing formula at its H5 line/start")
            if len(matches[0]) > 4096:
                raise ValueError("Debug trace formula exceeds 4096 code points")
        return self

    @field_validator("canvases")
    @classmethod
    def _canvases_valid(cls, value: list[Canvas] | None) -> list[Canvas] | None:
        return None if value is None else validate_page_canvases(value)


class FormulaDiagnostic(BaseModel):
    """One ``{{= … }}`` formula: where it sits in the template and what it evaluated to."""

    line: int = Field(description="1-based template line.")
    start: int = Field(description="0-based character offset of the {{= … }} in that line.")
    end: int = Field(description="Offset just past the formula's closing braces.")
    source: str = Field(description="The formula body, without the braces.")
    value: str = Field(
        description=(
            "What the formula renders on the board, an error as its tag (#SYNTAX:<pos> included); rows of a "
            "FOREACH joined with newlines."
        )
    )
    error: str | None = Field(
        default=None, description="#REF, #VALUE, #DIV/0, #NAME?, #NUM or #SYNTAX when it failed; null otherwise."
    )
    error_at: int | None = Field(default=None, description="For #SYNTAX: the character offset in source.")
    message: str | None = Field(default=None, description="Why it failed, in the evaluator's words, when known.")
    value_truncated: bool = Field(
        default=False,
        description="True when value was cut: it keeps the larger of 4096 characters and the board's area.",
    )


class LineDiagnostic(BaseModel):
    """What one template line produced on the board."""

    line: int = Field(description="1-based template line.")
    first_row: int | None = Field(description="1-based board row it starts on; null when it shows nowhere.")
    rows_wanted: int = Field(description="Rows it needs: 1, a FOREACH's rows, or a wrapped line's rows.")
    rows_shown: int = Field(description="Rows that landed on the board.")
    clip: Literal["stopped_by_line", "board_end", "covered", "beyond_board"] | None = Field(
        default=None,
        description=(
            "Why rows are missing: stopped_by_line (a line below stops it), board_end (the board ran out of "
            "rows), covered (an earlier line's overflow took its row), beyond_board (past the last row). "
            "Null when every row it wanted landed."
        ),
    )
    clip_line: int | None = Field(
        default=None, description="The template line that stopped it (stopped_by_line) or covered it (covered)."
    )
    widest: int = Field(default=0, description="The widest row it showed, in drawn tiles.")
    cut: bool = Field(default=False, description="Whether a row it showed was wider than the board, and so cut.")
    hidden: list[str] = Field(
        default_factory=list,
        description=(
            "The rows that did not land, each cut to the board's width as it would show (at most the board's row "
            "count)."
        ),
    )


class RenderDiagnostics(BaseModel):
    """``diagnostics: true``: the editor inspector's values and clip report."""

    formulas: list[FormulaDiagnostic] = Field(description="Every {{= … }} formula, in template order.")
    lines: list[LineDiagnostic] | None = Field(
        description=(
            "One entry per template line (lines[i] is line i+1). Null for a string template (no board rows) "
            "or text flowing around pixel canvases."
        )
    )


class TemplateRenderResponse(BaseModel):
    """``POST /templates/render``."""

    rendered: str
    lines: list[str]
    line_count: int


class CharsetIssue(BaseModel):
    """One cell the target board's character set cannot draw as written
    (FiestaUI ``CharsetValidationIssue``; tokens in its ``BoardToken`` JSON).

    ``reason`` is ``char``, ``case``, ``tile``, ``icon``, ``colorSpan`` or
    ``blockSpan``; ``fallback`` is what the board draws there instead.
    """

    row: int
    col: int
    token: dict[str, Any]
    reason: str
    fallback: dict[str, Any]


class FormulaTraceEvent(BaseModel):
    """One actual AST evaluation; spans are relative to the stripped formula body."""

    id: int
    parent: int | None
    kind: Literal["literal", "variable", "unary", "binary", "call"]
    label: str
    start: int
    end: int
    value: str
    value_truncated: bool
    error: str | None


class FormulaTraceDiagnostic(FormulaDiagnostic):
    events: list[FormulaTraceEvent] = Field(description="At most 256 actual node executions; parents precede children.")
    truncated: bool = Field(description="True when executions were omitted; independent of value_truncated.")


class CellSource(BaseModel):
    line: int = Field(description="1-based authored template line.")
    start: int = Field(description="0-based authored Unicode code-point offset.")
    end: int = Field(description="Half-open authored code-point end offset.")
    kind: Literal["literal", "variable", "formula", "fill", "markup"]


class CellSourceMap(BaseModel):
    rows: int
    cols: int
    sources: list[CellSource]
    cells: list[list[int | None]] = Field(
        description="Row-major source-table indices; null is generated layout padding."
    )


class RenderDebugResponse(BaseModel):
    trace: FormulaTraceDiagnostic | None = None
    source_map: CellSourceMap | None = None
    source_map_status: Literal["complete", "limit", "not_requested"]


class TemplateRenderCheckedResponse(TemplateRenderResponse):
    """``POST /templates/render``, as the editor's warnings read it.

    ``charset`` / ``charset_issues`` are present only when the request named
    a ``board_id`` (the response is otherwise exactly what it always was):
    the board's character set id and every cell of the rendered message
    that set draws differently (``validateMessage`` parity, plan D17). Both
    are null when the board is unknown or its set is (a FiestaPanel):
    nothing was checked.
    """

    charset: str | None = None
    charset_issues: list[CharsetIssue] | None = None
    #: The request's canvases rasterised for its ``board_id`` when that board
    #: is a pixel matrix. Present ONLY then; draw them over the cells.
    layers: list[CanvasLayerModel] | None = None
    #: Problems drawing those canvases. Present exactly when ``layers`` is.
    canvas_issues: list[CanvasIssueModel] | None = None
    #: Present only when the request asked (``diagnostics: true``); null for
    #: a page with pixel canvases (not reported yet).
    diagnostics: RenderDiagnostics | None = None
    debug: RenderDebugResponse | None = None
    #: Present only with ``preview``: the hub's own data per plugin the render
    #: used, sampled or marked missing.
    sources: dict[str, PreviewSource] | None = None
    #: Present only when the request asked (``include_geometry``) and drew
    #: canvas layers: each canvas's stage geometry, from the same resolve.
    canvas_geometry: list[CanvasGeometryModel] | None = None
    #: The request's ``request_seq``, unchanged; present only when it sent one.
    request_seq: int | None = None


class TemplateRenderLiveRequest(TemplateRenderRequest):
    """``POST /templates/render/live`` request body."""

    board_id: str | None = None
    #: Send to the board even while it is silenced (issue #1943). Default
    #: false: during silence the render is returned but the board is left alone.
    override_silence: bool = False

    @model_validator(mode="after")
    def _no_preview_on_a_board(self) -> TemplateRenderLiveRequest:
        if self.debug is not None:
            raise ValueError("Debug is never sent to a board; use POST /templates/render")
        if self.preview is not None:
            raise ValueError(
                "A preview with sample data, missing data or another time is never sent to a board; "
                "use POST /templates/render"
            )
        if self.include_geometry:
            raise ValueError("Canvas geometry is for the editor's preview; use POST /templates/render")
        return self


class TemplateRenderLiveResponse(TemplateRenderResponse):
    """``POST /templates/render/live``.

    ``paused`` was already always present on this response; it stays a
    required field so the client can tell "nothing was sent because the board
    is paused" apart from "nothing was sent because there is no board".
    """

    layers: list[CanvasLayerModel] | None = None
    canvas_issues: list[CanvasIssueModel] | None = None
    sent_to_board: bool
    paused: bool = False
    #: True when the board's silence window kept this render off the board
    #: (issue #1943). Reported independently of ``paused``.
    silenced: bool = False
    board_id: str | None = None
    #: The request's ``diagnostics: true``; null otherwise, and for a page
    #: with pixel canvases.
    diagnostics: RenderDiagnostics | None = None
