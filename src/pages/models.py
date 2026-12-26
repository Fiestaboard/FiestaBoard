"""Data models for pages and layouts.

Pages can be:
- Single: Display a single source type
- Composite: Combine rows from multiple sources
- Template: Custom templated content with dynamic data
"""

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    Field,
    FieldSerializationInfo,
    StringConstraints,
    computed_field,
    field_serializer,
    field_validator,
    model_validator,
)

from src.canvas.models import Canvas as StrictCanvas
from src.canvas.models import validate_page_canvases
from src.canvas.schemas import CanvasIssueModel, CanvasLayerModel
from src.devices import (
    ABSOLUTE_MIN_GRID_COLS,
    ABSOLUTE_MIN_GRID_ROWS,
    DEFAULT_DEVICE_TYPE,
    MAX_GRID_COLS,
    MAX_GRID_ROWS,
    MAX_NOTES_PER_AXIS,
    MAX_TRANSITION_STEP_INTERVAL_MS,
    DeviceType,
    resolve_dimensions,
)
from src.outputs.drawing import BoardDrawing
from src.pages.document import PAGE_SHARE_EXCLUDED, ExtensibleDocument
from src.pages.document import DocumentCanvas as Canvas
from src.pages.tags import clean_tags
from src.settings.service import VALID_OUTPUT_TARGETS

PageType = Literal["single", "composite", "template"]

#: A page name on write: trimmed, then 1-100 characters. ``min_length``
#: alone counted spaces, so "   " made a nameless page (QA B6). Page, the
#: stored model, keeps the plain constraint so a stored name still loads.
PageName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]

#: Write-side cap on identifier-sized page strings (display_type and a
#: ``plugin:<id>`` transition_strategy).
PAGE_IDENTIFIER_MAX = 200


def _require_panel_grid(device_type, grid_rows, grid_cols) -> None:
    """A panel page has no implied size: both grid axes must be given."""
    if device_type == "panel" and (grid_rows is None or grid_cols is None):
        raise ValueError("A panel page needs grid_rows and grid_cols")


def _check_canvas_list(value: Any) -> Any:
    """Every canvas valid, at most 8, ids unique (:func:`validate_page_canvases`)."""
    if value is None:
        return None
    items = [
        Canvas.model_validate(c.model_dump(by_alias=True, exclude_unset=True) if isinstance(c, StrictCanvas) else c)
        for c in value
    ]
    return validate_page_canvases(items)


def _check_canvases_fit(
    canvases: list[Canvas] | None, device_type, notes_wide, notes_tall, grid_rows, grid_cols
) -> None:
    """Every canvas area starts inside the page's character grid.

    An area may run past the grid's right or bottom edge: it is clamped to
    the grid when the page renders (:func:`src.canvas.geometry.clamp_area`),
    so ``{"row": 1, "col": 1, "rows": 96, "cols": 128}`` means "the whole
    board" on every board size. One that starts outside the grid cannot be
    clamped and is refused.
    """
    if not canvases:
        return
    dims = resolve_dimensions(device_type, notes_wide or 1, notes_tall or 1, grid_rows, grid_cols)
    for canvas in canvases:
        area = canvas.area
        if area.row > dims.rows or area.col > dims.cols:
            raise ValueError(
                f"canvas {canvas.id!r} area starts at row {area.row}, col {area.col}, outside the page's "
                f"{dims.rows} x {dims.cols} grid (an area may run past the grid's edge, but must start inside it)"
            )


def _dump_canvases(canvases: list[Canvas] | None, info: FieldSerializationInfo) -> Any:
    """Canvases as their JSON form: ``if`` / ``as`` / ``from`` (not ``if_``…), unset fields left out.

    Used by every dump of a page (storage, share strings, API responses), so
    what is stored is exactly what an author writes and validates back.
    """
    if canvases is None:
        return None
    return [c.model_dump(mode=info.mode, by_alias=True, exclude_unset=True) for c in canvases]


LineAlignment = Literal["left", "center", "right"]


class LineMetadata(ExtensibleDocument):
    """Per-line formatting metadata for template pages.

    Stores alignment and wrap settings that were previously encoded as
    inline prefixes ({center}, {wrap}, etc.) in the template strings.
    """

    alignment: LineAlignment = "left"
    wrap: bool = False


class RowConfig(ExtensibleDocument):
    """Configuration for a single row in a composite page.

    Specifies which row from which source should be placed at which position.
    Row limits depend on the device type of the parent page.
    """

    source: str  # Display type (weather, datetime, etc.)
    row_index: int = Field(ge=0)  # Which row from source
    target_row: int = Field(ge=0)  # Where to place in output


class Page(ExtensibleDocument):
    """A saved page configuration.

    Pages can be one of three types:
    - single: Displays a single source type
    - composite: Combines specific rows from multiple sources
    - template: Custom content with templated variables

    Each page targets a specific device type (flagship: 22x6, note: 15x3).
    """

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    # Runtime generation, assigned by PageStorage; deliberately not persisted.
    # Reload/restart invalidates edits based on the previous in-memory state.
    revision: str | None = Field(default=None, json_schema_extra={"readOnly": True})

    @computed_field
    @property
    def edit_protocol(self) -> Literal["page-revision-v1"]:
        """Runtime support for conditional sparse page saves; never caller input."""
        return "page-revision-v1"

    @computed_field
    @property
    def document_protocol(self) -> Literal["page-document-v1"]:
        """Validated known content with opaque JSON extension preservation."""
        return "page-document-v1"

    name: str = Field(min_length=1, max_length=100)
    type: PageType

    # Device type: "flagship" (22x6) or "note" (15x3)
    device_type: DeviceType = Field(default=DEFAULT_DEVICE_TYPE)

    # For single pages: which display type to show
    display_type: str | None = None

    # For composite pages: row configuration
    rows: list[RowConfig] | None = None

    # For template pages: lines of template text (pure content, no alignment prefixes)
    # Templates can include {{variable}} syntax for dynamic data
    # and {color} syntax for board colors
    template: list[str] | None = None

    # Per-line formatting metadata (alignment, wrap) for template pages
    line_metadata: list[LineMetadata] | None = None

    # Rotation settings
    duration_seconds: int = Field(default=300, ge=10, le=3600)  # 10s to 1h

    # Transition settings (per-page override, None means use the display's own).
    # Valid strategies: column, reverse-column, edges-to-center, row, diagonal,
    # random, or "plugin:<id>" to drive a frame-by-frame transition plugin
    # (e.g. "plugin:typewriter").  Pydantic stores any string; the strategy
    # is validated lazily at send-time by board_client.render().
    transition_strategy: str | None = None
    transition_interval_ms: int | None = Field(default=None, ge=0, le=MAX_TRANSITION_STEP_INTERVAL_MS)
    transition_step_size: int | None = Field(default=None, ge=1)

    # Plugin demo page tracking (singleton per plugin)
    demo_plugin_id: str | None = None

    # Note-array dimensions (only relevant when device_type is "note_array")
    # notes_wide × notes_tall determines the grid size: rows = notes_tall × 3, cols = notes_wide × 15
    notes_wide: int = Field(default=1, ge=1, le=MAX_NOTES_PER_AXIS)
    notes_tall: int = Field(default=1, ge=1, le=MAX_NOTES_PER_AXIS)

    # Panel grid (only used when device_type is "panel"): an explicit
    # rows × cols, because a FiestaPanel is sized per character from its TV
    # and need not be a Note multiple. Named grid_* because ``rows`` is the
    # composite row config.
    grid_rows: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_ROWS, le=MAX_GRID_ROWS)
    grid_cols: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_COLS, le=MAX_GRID_COLS)

    # Pixel canvases (design PIXEL_CANVAS.md §1): drawings over cell areas of
    # the page grid. Drawn on pixel-matrix boards; every board blanks the
    # cells under them (or flows text around a ``text: "flow"`` canvas).
    canvases: list[Canvas] | None = None

    # Tags (H9c): organization, not content. Stored with no schema bump: an
    # absent key is [], and an older build keeps the key as an extension.
    # Cleaned leniently here (a stored value never stops a page loading);
    # PageCreate/PageUpdate are strict.
    tags: list[str] = Field(default_factory=list, description="Labels for organizing pages.")

    # Metadata
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime | None = None

    @model_validator(mode="before")
    @classmethod
    def _ignore_computed_metadata(cls, value: Any) -> Any:
        if isinstance(value, dict):
            return {
                k: v for k, v in value.items() if k not in {"edit_protocol", "document_protocol", "expected_revision"}
            }
        return value

    @model_validator(mode="after")
    def _normalize_grid(self) -> "Page":
        """Panels must carry a grid; every other type carries none.

        Clearing it on a non-panel page means a panel → flagship retarget
        never leaves a stale grid behind to resurface on the next retarget.
        """
        _require_panel_grid(self.device_type, self.grid_rows, self.grid_cols)
        if self.device_type != "panel":
            self.grid_rows = None
            self.grid_cols = None
        _check_canvases_fit(
            self.canvases, self.device_type, self.notes_wide, self.notes_tall, self.grid_rows, self.grid_cols
        )
        return self

    @field_validator("canvases", mode="before")
    @classmethod
    def _canvases_valid(cls, value: list[Canvas] | None) -> list[Canvas] | None:
        return _check_canvas_list(value)

    @field_validator("tags", mode="before")
    @classmethod
    def _tags_lenient(cls, value: Any) -> list[str]:
        return clean_tags(value, strict=False)

    @field_serializer("canvases")
    def _canvases_dump(
        self, value: list[Canvas] | None, info: FieldSerializationInfo
    ):  # no return annotation: the schema stays the field's
        return _dump_canvases(value, info)

    def validate_config(self) -> list[str]:
        """Validate that page configuration is complete and consistent.

        Returns:
            List of validation error messages (empty if valid)
        """
        errors = []
        dims = resolve_dimensions(self.device_type, self.notes_wide, self.notes_tall, self.grid_rows, self.grid_cols)
        max_row = dims.rows - 1

        if self.type == "single":
            if not self.display_type:
                errors.append("Single page requires display_type")

        elif self.type == "composite":
            if not self.rows or len(self.rows) == 0:
                errors.append("Composite page requires at least one row config")
            else:
                # Check for duplicate target rows
                target_rows = [r.target_row for r in self.rows]
                if len(target_rows) != len(set(target_rows)):
                    errors.append("Composite page has duplicate target rows")
                # Check row indices are within device limits
                for r in self.rows:
                    if r.row_index > max_row:
                        errors.append(f"Row index {r.row_index} exceeds max {max_row} for {self.device_type}")
                    if r.target_row > max_row:
                        errors.append(f"Target row {r.target_row} exceeds max {max_row} for {self.device_type}")

        elif self.type == "template" and (not self.template or len(self.template) == 0):
            errors.append("Template page requires template content")

        return errors

    def is_valid(self) -> bool:
        """Check if page configuration is valid."""
        return len(self.validate_config()) == 0


class PageContent(ExtensibleDocument):
    """A page's content without its identity: what a draft holds and a saved version records (H9a).

    The authorable fields (and any opaque extensions). No ``id``, timestamps,
    edit generation or tags. ``PageCreate`` is this plus ``tags``.
    """

    @model_validator(mode="before")
    @classmethod
    def _ignore_server_metadata(cls, value: Any) -> Any:
        if isinstance(value, dict):
            return {k: v for k, v in value.items() if k not in PAGE_SHARE_EXCLUDED}
        return value

    name: PageName
    type: PageType
    device_type: DeviceType = Field(default=DEFAULT_DEVICE_TYPE)
    # Identifier-sized strings are bounded on write (QA C6: 900 KB values
    # were stored). Page, the stored model, stays unbounded so nothing on
    # disk stops loading.
    display_type: str | None = Field(default=None, max_length=PAGE_IDENTIFIER_MAX)
    rows: list[RowConfig] | None = None
    template: list[str] | None = None
    line_metadata: list[LineMetadata] | None = None
    duration_seconds: int = Field(default=300, ge=10, le=3600)
    # Transition settings (per-page override)
    transition_strategy: str | None = Field(default=None, max_length=PAGE_IDENTIFIER_MAX)
    transition_interval_ms: int | None = Field(default=None, ge=0, le=MAX_TRANSITION_STEP_INTERVAL_MS)
    transition_step_size: int | None = Field(default=None, ge=1)
    # Plugin demo page tracking
    demo_plugin_id: str | None = None
    # Note-array dimensions (only used when device_type is "note_array")
    notes_wide: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    notes_tall: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    # Panel grid (only used when device_type is "panel"): an explicit
    # rows × cols, because a FiestaPanel is sized per character from its TV
    # and need not be a Note multiple. Named grid_* because ``rows`` is the
    # composite row config.
    grid_rows: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_ROWS, le=MAX_GRID_ROWS)
    grid_cols: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_COLS, le=MAX_GRID_COLS)
    # Pixel canvases (see Page.canvases); every area must fit the page grid.
    canvases: list[Canvas] | None = None

    @model_validator(mode="after")
    def _check_panel_grid(self) -> "PageContent":
        _require_panel_grid(self.device_type, self.grid_rows, self.grid_cols)
        _check_canvases_fit(
            self.canvases, self.device_type, self.notes_wide, self.notes_tall, self.grid_rows, self.grid_cols
        )
        return self

    @field_validator("canvases", mode="before")
    @classmethod
    def _canvases_valid(cls, value: list[Canvas] | None) -> list[Canvas] | None:
        return _check_canvas_list(value)

    @field_serializer("canvases")
    def _canvases_dump(
        self, value: list[Canvas] | None, info: FieldSerializationInfo
    ):  # no return annotation: the schema stays the field's
        return _dump_canvases(value, info)


def _strict_tags(value: Any) -> list[str]:
    return clean_tags(value, strict=True)


class PageCreate(PageContent):
    """Create author content; server-assigned identity and timestamps are ignored."""

    tags: list[str] = Field(
        default_factory=list,
        description=(
            "Labels for organizing pages: at most 16, each 1-32 characters, trimmed, with no control characters. "
            "Duplicates differing only in case are dropped."
        ),
    )

    @field_validator("tags", mode="before")
    @classmethod
    def _tags_valid(cls, value: Any) -> list[str]:
        return _strict_tags(value)


class PageUpdate(BaseModel):
    """Sparse known-field patch. Supplied lists replace the complete field.

    Omitted fields survive, including opaque top-level extensions. Nullable
    content fields accept explicit null to remove them; nested lists are never
    merged by position or guessed identity.
    """

    expected_revision: str | None = Field(default=None, min_length=1, max_length=128)
    name: PageName | None = None
    # Device/size retarget (issue #1250). Converting between geometries is
    # lossy (content that doesn't fit is truncated at render time) — the
    # editor confirms shrinking retargets before saving.
    device_type: DeviceType | None = None
    display_type: str | None = Field(default=None, max_length=PAGE_IDENTIFIER_MAX)
    rows: list[RowConfig] | None = None
    template: list[str] | None = None
    line_metadata: list[LineMetadata] | None = None
    duration_seconds: int | None = Field(default=None, ge=10, le=3600)
    # Transition settings (per-page override, use ... sentinel to leave unchanged)
    transition_strategy: str | None = Field(default=None, max_length=PAGE_IDENTIFIER_MAX)
    transition_interval_ms: int | None = Field(default=None, ge=0, le=MAX_TRANSITION_STEP_INTERVAL_MS)
    transition_step_size: int | None = Field(default=None, ge=1)
    # Note-array dimensions (only used when device_type is "note_array")
    notes_wide: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    notes_tall: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    # Panel grid (only used when device_type is "panel"): an explicit
    # rows × cols, because a FiestaPanel is sized per character from its TV
    # and need not be a Note multiple. Named grid_* because ``rows`` is the
    # composite row config.
    grid_rows: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_ROWS, le=MAX_GRID_ROWS)
    grid_cols: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_COLS, le=MAX_GRID_COLS)
    # Pixel canvases (see Page.canvases). ``null`` removes them all. Areas are
    # checked against the page's grid when the update is applied. A size
    # retarget that does not send canvases scales the existing areas to the
    # new grid.
    canvases: list[Canvas] | None = None
    # Tags (H9c): the list replaces the page's; ``[]`` clears; omitted keeps them.
    tags: list[str] | None = Field(
        default=None, description="Replaces the page's tags; [] removes them all; omit to keep them."
    )

    @field_validator("canvases", mode="before")
    @classmethod
    def _canvases_valid(cls, value: list[Canvas] | None) -> list[Canvas] | None:
        return _check_canvas_list(value)

    @field_validator("tags", mode="before")
    @classmethod
    def _tags_valid(cls, value: Any) -> list[str] | None:
        return None if value is None else _strict_tags(value)

    @field_serializer("canvases")
    def _canvases_dump(
        self, value: list[Canvas] | None, info: FieldSerializationInfo
    ):  # no return annotation: the schema stays the field's
        return _dump_canvases(value, info)


# ---------------------------------------------------------------------------
# Response models (Phase 2 slice 3 — API_CONVENTIONS.md "Response shapes")
#
# Every route in this domain declares one of these, so the response is a typed
# contract the TS client (`web/src/lib/api/pages.ts`) and `/check-types` can be
# held to, instead of whatever dict the handler happened to build.
# ---------------------------------------------------------------------------


class PageListResponse(BaseModel):
    """``GET /v1/pages`` — every saved page, plus the count."""

    pages: list[Page]
    total: int


class IncompatibleReference(BaseModel):
    """A reference left pointing this page at a board it no longer fits.

    Produced by a device/size retarget (issue #1250, extended by #1788).
    Warn-only: the backend never mutates or removes the reference.
    """

    board_id: str
    board_name: str
    surface: Literal["schedule", "active_page", "silence"]
    schedule_id: str | None = None


class PageUpdateResponse(BaseModel):
    """``PUT /v1/pages/{page_id}`` — the updated page and its stale references.

    Not a bare ``Page`` because the retarget warning is genuine payload, not
    an envelope: the editor shows it to the user after a size change.
    ``incompatible_references`` is always present and empty when the update
    did not change the page's size.
    """

    page: Page
    incompatible_references: list[IncompatibleReference] = Field(default_factory=list)


class PageDeleteResponse(BaseModel):
    """``DELETE /v1/pages/{page_id}`` — the deleted id plus what else moved.

    Deleting the last page auto-creates a default welcome page, and deleting
    the active page re-points the active reference; both are reported here so
    the client can follow without re-fetching everything.
    """

    id: str
    message: str
    default_page_created: bool = False
    new_page_id: str | None = None
    active_page_updated: bool = False
    new_active_page_id: str | None = None


# ---------------------------------------------------------------------------
# Drafts and saved versions (H9a). See src/pages/history.py.
# ---------------------------------------------------------------------------

RevisionOrigin = Literal[
    "created", "edited", "published", "restored", "resized", "assistant", "duplicated", "imported", "baseline"
]
SaveVia = Literal["web", "phone", "api", "mcp", "hub"]


class PageDraft(BaseModel):
    """``GET``/``PUT /pages/{page_id}/draft`` — the page's unpublished draft.

    No board shows it. ``stale`` is true when the published page has changed
    since the draft was first saved (published from another device).
    """

    page_id: str
    revision: str = Field(description="The draft's own generation; send it back as expected_revision.")
    saved_at: str = Field(description="When the draft was last saved (UTC, whole seconds).")
    based_on: str | None = Field(
        default=None, description="The published page's updated_at when the draft was first saved."
    )
    stale: bool = Field(description="The published page has changed since based_on.")
    restored_from: str | None = Field(default=None, description="The saved version this draft was restored from.")
    via: SaveVia | None = None
    content: PageContent


class PageDraftSummary(BaseModel):
    """One entry of ``GET /pages/drafts``: a page that has a draft."""

    page_id: str
    saved_at: str
    stale: bool
    restored_from: str | None = None


class PageDraftListResponse(BaseModel):
    """``GET /pages/drafts`` — every page with a draft (the library's Draft badges)."""

    drafts: list[PageDraftSummary]


class PageDraftDiscardResponse(BaseModel):
    """``DELETE /pages/{page_id}/draft`` — the draft is gone; the published page is untouched."""

    page_id: str
    discarded: Literal[True] = True


class PageDraftPublishRequest(BaseModel):
    """Body of ``POST /pages/{page_id}/draft/publish`` (optional)."""

    expected_revision: str | None = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="The published page's revision the editor last read; 412 when it has changed since.",
    )
    expected_draft_revision: str | None = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="The draft's revision the editor last read; 412 when another device saved the draft since.",
    )


class PageRevisionSummary(BaseModel):
    """One saved version of a page, without its content."""

    id: str
    saved_at: str = Field(description="When it was saved (UTC, whole seconds).")
    origin: RevisionOrigin = Field(
        description=(
            "created, edited, published (from a draft), restored (a published restore), resized (the hub "
            "followed a board's new size), assistant (FiestaBot or an MCP client), duplicated, imported, or "
            "baseline (the page as it was before its first save on a build with history)."
        )
    )
    via: SaveVia | None = Field(default=None, description="Who saved it: web, phone, api, mcp or hub.")
    restored_from: str | None = None
    name: str
    rows: int
    cols: int
    current: bool = Field(description="This version is what the published page holds now.")


class PageRevisionListResponse(BaseModel):
    """``GET /pages/{page_id}/revisions`` — saved versions, newest first."""

    page_id: str
    revisions: list[PageRevisionSummary]
    total: int


class PageRevisionDetail(PageRevisionSummary):
    """``GET /pages/{page_id}/revisions/{revision_id}`` — one version with its content."""

    content: PageContent


class PageRestoreRequest(BaseModel):
    """Body of ``POST /pages/{page_id}/revisions/{revision_id}/restore`` (optional)."""

    replace_draft: bool = Field(
        default=False, description="Replace an existing draft (otherwise an existing draft is a 409)."
    )


class PageTagCount(BaseModel):
    tag: str
    count: int


class PageTagListResponse(BaseModel):
    """``GET /pages/tags`` — every tag in use and how many pages carry it (H9c)."""

    tags: list[PageTagCount]


class PageDuplicateRequest(BaseModel):
    """Body of ``POST /pages/{page_id}/duplicate`` (H9c).

    The target size, resolved as ``POST /templates/validate`` does (H4):
    explicit geometry (``device_type`` and its fields) wins, then
    ``board_id``'s, else the page's own size.
    """

    board_id: str | None = Field(default=None, description="The display picked; 404 when unknown.")
    device_type: DeviceType | None = None
    notes_wide: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    notes_tall: int | None = Field(default=None, ge=1, le=MAX_NOTES_PER_AXIS)
    grid_rows: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_ROWS, le=MAX_GRID_ROWS)
    grid_cols: int | None = Field(default=None, ge=ABSOLUTE_MIN_GRID_COLS, le=MAX_GRID_COLS)
    name: str | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def _check_panel_grid(self) -> "PageDuplicateRequest":
        _require_panel_grid(self.device_type, self.grid_rows, self.grid_cols)
        return self


class LineTooLong(BaseModel):
    line: int = Field(description="1-based line of the copy (H4's numbering).")
    max_length: int | None = Field(default=None, description="The most tiles the line can render (H4).")


class PageDuplicateReport(BaseModel):
    """What the copy lost or changed against its source ("the copy opens with a crop report")."""

    rows: int
    cols: int
    from_rows: int
    from_cols: int
    lines_too_long: list[LineTooLong] = Field(description="H4 line_too_long at the target width and charset.")
    rows_dropped: list[int] = Field(description="0-based source lines with content past the target's last row.")
    composite_rows_dropped: list[int] = Field(description="0-based indices of composite row configs dropped.")
    canvases_scaled: int = Field(description="Canvases moved proportionally to the new grid.")
    drawing: BoardDrawing | None = Field(
        default=None, description="The target board's H3 drawing (what it can draw); null with no board_id."
    )


class PageDuplicateResponse(BaseModel):
    """``POST /pages/{page_id}/duplicate`` — the new page and its crop report."""

    page: Page
    report: PageDuplicateReport


class PageSendEntry(BaseModel):
    """One outcome of sending a page (H9b)."""

    at: str = Field(description="When (UTC, whole seconds).")
    outcome: Literal["sent", "failed", "paused", "silenced", "held"] = Field(
        description=(
            "sent: a frame landed. failed: the write failed (see error). paused / silenced: Show now refused by "
            "pause or Silence; held: queued to show when Silence ends."
        )
    )
    via: Literal["auto", "show_now"] = Field(
        description="auto: the hub showed it on its own (schedule, collection, Change Page). show_now: Show now."
    )
    board_id: str | None = None
    board_name: str | None = Field(default=None, description="The board's name at the time.")
    error: str | None = Field(
        default=None,
        description=(
            "For failed: the board's health last_error code when it was recorded during this send (auth, "
            "unreachable, …); null when the board gave no fresh reason."
        ),
    )
    count: int = Field(
        default=1,
        ge=1,
        description=(
            "How many times in a row this happened (same outcome, via, board and error), from at until "
            "last_at: a board that keeps failing, or a live page landing every minute, is one entry, not twenty."
        ),
    )
    last_at: str | None = Field(
        default=None, description="When it last happened, when count is more than 1 (UTC, whole seconds)."
    )


class PageSendHistoryResponse(BaseModel):
    """``GET /pages/{page_id}/sends`` — the page's last outcomes, newest first (at most 20)."""

    page_id: str
    sends: list[PageSendEntry]
    total: int


# Staff picks moved to src/staff_picks/models.py with their router (Phase 2
# slice 8); re-exported here so older imports keep resolving.
from src.staff_picks.models import StaffPick, StaffPickPlugin  # noqa: E402, F401  (re-export)


class ShareStringResponse(BaseModel):
    """``GET /pages/{page_id}/share`` and ``GET /staff-picks/{id}/share``."""

    share_string: str


class PageImportRequest(BaseModel):
    """Body of ``POST /pages/import`` and ``POST /pages/import/preview``."""

    share_string: str


class PageImportPreview(ExtensibleDocument):
    """``POST /pages/import/preview`` — the decoded page, not yet persisted.

    Exactly the content fields ``src/pages/share.py`` puts in the envelope:
    no ``id``, ``created_at``, ``updated_at`` or ``demo_plugin_id``, because a
    preview has not been created yet.
    """

    @model_validator(mode="before")
    @classmethod
    def _ignore_server_metadata(cls, value: Any) -> Any:
        if isinstance(value, dict):
            return {k: v for k, v in value.items() if k not in PAGE_SHARE_EXCLUDED}
        return value

    name: str
    type: PageType
    device_type: DeviceType = DEFAULT_DEVICE_TYPE
    notes_wide: int | None = None
    notes_tall: int | None = None
    grid_rows: int | None = None
    grid_cols: int | None = None
    display_type: str | None = None
    rows: list[RowConfig] | None = None
    template: list[str] | None = None
    line_metadata: list[LineMetadata] | None = None
    duration_seconds: int | None = None
    transition_strategy: str | None = None
    transition_interval_ms: int | None = None
    transition_step_size: int | None = None
    canvases: list[Canvas] | None = None

    @field_serializer("canvases")
    def _canvases_dump(
        self, value: list[Canvas] | None, info: FieldSerializationInfo
    ):  # no return annotation: the schema stays the field's
        return _dump_canvases(value, info)


class PagePreviewResponse(BaseModel):
    """``POST /pages/{page_id}/preview`` — the rendered board text."""

    page_id: str
    message: str
    lines: list[str]
    display_type: str
    raw: dict


class PagePreviewBatchSuccess(BaseModel):
    """One rendered page inside ``POST /pages/preview/batch``."""

    available: Literal[True] = True
    page_id: str
    message: str
    lines: list[str]
    display_type: str
    raw: dict
    #: The render as rich cells (FiestaUI ``BoardToken[][]`` JSON) for the
    #: request's ``board_id`` when that board draws a rich character set (an
    #: LED output). Present ONLY then.
    cells: list[list[dict[str, Any]]] | None = None
    #: The page's pixel canvases rasterised for the request's ``board_id``
    #: when that board is a pixel matrix (``[]`` for a page without
    #: canvases). Present ONLY then; draw them over ``cells``.
    layers: list[CanvasLayerModel] | None = None
    #: Problems drawing those canvases. Present exactly when ``layers`` is.
    canvas_issues: list[CanvasIssueModel] | None = None


class PagePreviewBatchError(BaseModel):
    """One page inside ``POST /pages/preview/batch`` that could not render.

    A per-entry failure, not a request failure: the batch itself answers 200
    because the other pages rendered. ``available`` discriminates the two
    arms so a client can narrow without probing for keys.
    """

    available: Literal[False] = False
    error: str


class PagePreviewBatchRequest(BaseModel):
    """Body of ``POST /pages/preview/batch``."""

    page_ids: list[str] = Field(default_factory=list)
    force_refresh: bool = False
    board_id: str | None = Field(
        default=None,
        description="The board the previews are for. A board whose output draws a rich character set (an LED "
        "output) gets its colour spans and icons rendered, and each preview's `cells`; omitted or any other "
        "board: the split-flap previews, unchanged.",
    )


class PagePreviewBatchResponse(BaseModel):
    """``POST /pages/preview/batch`` — one entry per requested page id."""

    previews: dict[str, PagePreviewBatchSuccess | PagePreviewBatchError]
    total: int
    successful: int


class PageCacheStatsResponse(BaseModel):
    """``GET /pages/cache/stats`` — preview-cache occupancy and TTL."""

    cache_size: int
    cached_pages: list[str]
    ttl_seconds: int


class PageCacheClearRequest(BaseModel):
    """Body of ``POST /pages/cache/clear``. Omit ``page_id`` to clear all."""

    page_id: str | None = None


class PageCacheClearResponse(BaseModel):
    """``POST /pages/cache/clear`` — what was evicted."""

    message: str
    page_id: str | None = None


class PageSendRequest(BaseModel):
    """Body of ``POST /pages/{page_id}/send``.

    Both fields may equally be given as query parameters; the query wins.

    ``target`` publishes its vocabulary (derived from
    ``VALID_OUTPUT_TARGETS``, so it cannot drift) but stays typed ``str``.
    Typing it as the Literal would make Pydantic answer 422 for a bad *body*
    while the identical value in the *query string* — the other half of this
    endpoint's own contract — kept answering the handler's 400. One request
    field cannot have two verdicts, so the verdict stays where it already is
    and only the documentation moves.
    """

    target: str | None = Field(default=None, json_schema_extra={"enum": VALID_OUTPUT_TARGETS})
    board_id: str | None = None


class PageSendResponse(BaseModel):
    """``POST /pages/{page_id}/send`` — what was rendered and where it went.

    ``sent_to_board`` is False for a UI-only target, a silenced board, or a
    paused board. ``silenced`` and ``paused`` say which (both can be true);
    ``held`` says silence is holding the page to show when the window ends.
    """

    page_id: str
    message: str
    sent_to_board: bool
    paused: bool = False
    silenced: bool = False
    held: bool = False
    target: str
    board_id: str | None = None
    #: The page's pixel canvases as rendered for the target board, when that
    #: board is a pixel matrix (``[]`` for a page without canvases); else null.
    layers: list[CanvasLayerModel] | None = None
    #: Problems drawing those canvases; null exactly when ``layers`` is.
    canvas_issues: list[CanvasIssueModel] | None = None


class PageSendFailure(BaseModel):
    """The 500 body when the board refused or could not be reached.

    Deliberately not 502/503/504: nginx intercepts those on ``/api/`` and
    replaces the body with its startup placeholder, so the caller would lose
    the reason entirely.
    """

    detail: str
    page_id: str
    sent_to_board: bool = False
    paused: bool = False
    target: str
    board_id: str | None = None


class CurrentDisplayResponse(BaseModel):
    """``GET /pages/current-display`` — what the board is showing now.

    For a template page ``template`` is the **raw** template (``{{vars}}``
    intact) plus its per-line metadata, so the editor can start a new page
    from it. For every other page type it is the rendered output lines and
    ``line_metadata`` is null.
    """

    page_id: str
    page_name: str
    page_type: PageType
    device_type: DeviceType
    # The rest of the page's geometry: a page started from this one must be
    # the same size, and a note array or panel is not sized by its type alone.
    notes_wide: int = 1
    notes_tall: int = 1
    grid_rows: int | None = None
    grid_cols: int | None = None
    template: list[str]
    line_metadata: list[LineMetadata] | None = None
