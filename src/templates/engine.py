"""Template engine for dynamic content generation.

Template syntax:
- Data binding: {{plugin_id.field}} e.g., {{weather.temperature}}, {{date_time.time}}
- Inline formulas: {{= EXPRESSION }} - Excel-like expressions with IF/AND/OR,
  math, string functions, and COLOR(). See ``src/templates/expressions.py`` and
  the user-facing reference docs at ``docs/reference/template-formulas.md``.
- Colors: {{red}}, {{blue}}, etc. - Single colored tile (not text wrapping)
- Symbols: {sun}, {cloud}, {rain}
- Formatting: {{value|pad:3}}, {{value|zeropad:2}}, {{value|truncate:3}},
  {{value|upper}}, {{value|lower}}, {{value|wrap}} — chainable left to right
  ({{value|upper|truncate:3}}). The roster lives in
  ``src.templates.filters.TEMPLATE_FILTERS``; ``validate_template`` reports
  anything else.

Color tiles (each produces one solid color tile):
- {{red}} or {{63}} - Red tile
- {{orange}} or {{64}} - Orange tile
- {{yellow}} or {{65}} - Yellow tile
- {{green}} or {{66}} - Green tile
- {{blue}} or {{67}} - Blue tile
- {{violet}} or {{68}} - Violet tile
- {{white}} or {{69}} - White tile
- {{black}} or {{70}} - Black tile

Example: "{{red}} ALERT {{red}}" produces [red tile] ALERT [red tile]

Special filters:
- |wrap - Wraps long content across multiple lines, filling empty lines below

Uses the plugin system exclusively to resolve available variables.
Plugin IDs are used as template namespaces (e.g., {{weather.temp}}, {{stocks.symbol}}).
"""

import logging
import re
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass
from typing import Any

from src.devices import DEFAULT_DEVICE_TYPE, BoardContext, resolve_dimensions
from src.markup import blank_tiles, neutralize_data, resolve_icon_name, split_rows, take_tiles, wrap_line
from src.markup import count_tiles as markup_count_tiles
from src.plugins import get_plugin_registry
from src.plugins.manifest import resolve_color_rules
from src.text_to_board import SPLIT_FLAP_EXTENDED_MARKUP, needs_extended_markup
from src.text_to_board import take_tiles as take_tiles_any
from src.text_utils import extract_alignment_from_line

from .colors import COLOR_CODES
from .colors import is_color_code as _is_color_code
from .debug import RenderDebug, active_debug, authored
from .diagnostics import FormulaReport, LineReport, RenderReport
from .expressions import (
    MAX_STRING_LENGTH,
    ensure_render_clock,
    evaluate_detailed,
    evaluate_value,
    find_formulas,
    render_expressions,
    validate_expression,
)
from .filters import FILTER_NAMES
from .preview import Preview
from .source_map import concat, mapped_like, sub

logger = logging.getLogger(__name__)


def _variable_source_kind(expression: str) -> str:
    """Recognize only the special fill grammar, before any filter chain."""
    variable = expression.split("|", 1)[0].strip().lower()
    return "fill" if variable == "fill_space" or variable.startswith(("filled:", "fill_space_repeat:")) else "variable"


# Symbol shortcut -> legacy ASCII stand-in. This is what `{sun}` renders as
# with extended markup off (today, on every board). With extended markup on,
# a shortcut is an alias of the icon registry instead (plan D16): `{sun}` is
# `{icon:sun}`, resolved by `src.markup.resolve_icon_name` from FiestaUI's
# registry data, so this table carries no icon meanings. `{heart}` is the
# typed ♥ (code 62), not an icon. A shortcut the registry does not know keeps
# its ASCII in both modes.
SYMBOL_CHARS = {
    "sun": "*",
    "star": "*",
    "cloud": "O",
    "rain": "/",
    "snow": "*",
    "storm": "!",
    "fog": "-",
    "partly": "%",
    "heart": "<3",
    "check": "+",
    "x": "X",
}

# Regex patterns
# Note: ``[^}{]+`` (rather than ``[^}]+``) prevents overlapping matches and
# eliminates polynomial backtracking on inputs like ``{{{{{{...``.  Variable
# expressions never contain ``{`` themselves.
VAR_PATTERN = re.compile(r"\{\{([^}{]+)\}\}")  # {{source.field}} or {{source.field|filter}}
COLOR_PATTERN = re.compile(
    r"\{\{(red|orange|yellow|green|blue|violet|purple|white|black|filled|6[3-9]|7[01])\}\}", re.IGNORECASE
)
SYMBOL_PATTERN = re.compile(r"\{(sun|star|cloud|rain|snow|storm|fog|partly|heart|check|x)\}", re.IGNORECASE)
# A shortcut that is not the inside of a ``{{variable}}``.
_SHORTCUT_OUTSIDE_VARIABLE = re.compile(r"(?<!\{)" + SYMBOL_PATTERN.pattern, re.IGNORECASE)
FILL_SPACE_PATTERN = re.compile(r"\{\{fill_space\}\}", re.IGNORECASE)
FILL_SPACE_REPEAT_PATTERN = re.compile(r"\{\{fill_space_repeat:(.+?)\}\}", re.IGNORECASE)
FILLED_PATTERN = re.compile(r"\{\{filled:(.+?)\}\}", re.IGNORECASE)

# Extended-markup authoring forms (plan D19): `{{<head>:<body>}}` where the
# head is CLOSED: a colour (name, 63-70 or #rrggbb, never filled/71), a
# block `fg/bg`, or the literal `icon`. Anything else is a variable.
_SPAN_COLOUR = r"(?:red|orange|yellow|green|blue|violet|purple|white|black|6[3-9]|70|#[0-9a-fA-F]{6})"
EXTENDED_HEAD_PATTERN = re.compile(r"\{\{(icon|" + _SPAN_COLOUR + r"(?:/" + _SPAN_COLOUR + r")?):", re.IGNORECASE)


#: How deep the ``{{<head>:<body>}}`` authoring forms nest (FiestaUI
#: ``MAX_TEMPLATE_SPAN_DEPTH``, the parser's :data:`src.markup.MAX_SPAN_DEPTH`
#: for templates): a form at the top level is depth 1. A form that would be
#: the ninth level is kept whole as literal text: not normalised, and its
#: variables, formulas and tile names left as written (the board parser then
#: still reads single-brace tiles inside it). The cap bounds the normaliser's
#: recursion, so a hostile template cannot exhaust the stack.
MAX_TEMPLATE_SPAN_DEPTH = 8

# A kept ninth-level form rides through the remaining render passes with its
# braces swapped for these, so no later pass (variables, formulas, tile names,
# shortcuts) reads it; :func:`_unprotect` restores them at the end.
_KEPT_OPEN, _KEPT_CLOSE = "\x01", "\x02"
_PROTECT = str.maketrans("{}", _KEPT_OPEN + _KEPT_CLOSE)
_UNPROTECT = str.maketrans(_KEPT_OPEN + _KEPT_CLOSE, "{}")
_BRACE = re.compile(r"[{}]")


def _unprotect(text: str) -> str:
    return text.translate(_UNPROTECT) if _KEPT_OPEN in text else text


def _brace_matches(text: str) -> dict[int, int]:
    """For every ``{`` in *text*, the ``}`` that balances it (absent when unbalanced).

    One pass, so finding every form's end costs one scan of the template, not
    one per opener: a run of unbalanced openers stays linear.
    """
    matches: dict[int, int] = {}
    stack: list[int] = []
    for found in _BRACE.finditer(text):
        at = found.start()
        if text[at] == "{":
            stack.append(at)
        elif stack:
            matches[stack.pop()] = at
    return matches


def _matching_double_brace(text: str, start: int, matches: dict[int, int]) -> int:
    """Index of the `}` closing the `{{` at *start*, counting nested braces; -1 if none.

    The closing pair must be `}}`, so the form ends where both opening braces
    are balanced (a body may hold `{{var}}`, `{{= f }}`, `{63}`, nested forms).
    *matches* is :func:`_brace_matches` of *text*.
    """
    end = matches.get(start, -1)
    if end == -1:
        return -1
    return end if text[end - 1] == "}" and end - 1 > start + 1 else -1


def extract_template_plugin_ids(template_lines: "list[str] | str | None") -> set[str] | None:
    """Statically extract the plugin ids a template's variables reference.

    A plain ``{{source.field...}}`` variable resolves against the template
    context by its root: ``source`` is the plugin id (or instance key like
    ``weather:sf``), exactly as ``_get_variable_value`` looks it up. That
    makes the fetch set of a template statically computable, so a render
    can fetch only the plugins it will actually read (issue #1751).

    Returns ``None`` when the set CANNOT be determined statically — today
    that is any ``{{= ... }}`` formula expression, whose variable references
    live inside an expression grammar this scan does not parse. ``None``
    tells the caller to fall back to fetching every enabled plugin, which
    is always safe (it is the pre-#1751 behavior).

    Expressions that never read plugin data are skipped: color markers
    (``{{red}}``), ``fill_space`` / ``filled:`` / ``fill_space_repeat:``
    specials, and dotless or empty roots (all of which render without a
    context lookup). Roots that don't name an enabled plugin are harmless
    to include — the registry intersects with the enabled set.
    """
    if template_lines is None:
        return set()
    lines = [template_lines] if isinstance(template_lines, str) else list(template_lines)

    refs: set[str] = set()
    for line in lines:
        if not line:
            continue
        for match in VAR_PATTERN.finditer(line):
            expr = match.group(1).strip()
            if expr.startswith("="):
                return None  # formula: variable owners are not statically known
            var_part = expr.split("|", 1)[0].strip().lower()
            if var_part == "fill_space" or var_part.startswith(("filled:", "fill_space_repeat:")):
                continue
            root, sep, rest = var_part.partition(".")
            if not sep or not root or not rest:
                continue  # colors, invalid or dotless expressions: no context lookup
            refs.add(root)
    return refs


def _metadata_wraps(line_metadata: list[Any] | None, index: int) -> bool:
    """Whether ``line_metadata[index]`` turns wrap on, read as render reads it."""
    if not line_metadata or index >= len(line_metadata):
        return False
    meta = line_metadata[index]
    return bool(meta.get("wrap", False) if isinstance(meta, dict) else getattr(meta, "wrap", False))


#: ``fill_space`` markers as the render leaves them, before
#: :meth:`TemplateEngine._process_fill_space` expands them.
_FILL_MARKERS = re.compile(r"\x00FILL_SPACE(?:_REPEAT:(.+?))?\x00")

#: The fewest characters of a formula's value a report keeps (a board's area
#: when larger); the rest is cut and flagged ``value_truncated``.
REPORT_VALUE_LIMIT = 4096

#: A wrap line's full length, for the report: far past any board's rows.
_UNBOUNDED_WRAP_ROWS = 10_000


@dataclass
class TemplateError:
    """Template validation error.

    ``code`` names the kind of problem for an editor (``mismatched_braces``,
    ``line_too_long``, ``unknown_filter``, ``unknown_source``,
    ``unknown_field``, ``formula``, ``beyond_board``); ``max_length`` is the most tiles a
    ``line_too_long`` line can render, ``None`` for any other code.
    """

    line: int
    column: int
    message: str
    #: Required: the validate response's ``code`` is a closed set, so an
    #: error without one would fail to serialise (a 500, not a verdict).
    code: str
    max_length: int | None = None


class TemplateEngine:
    """Template engine for rendering dynamic content.

    Supports:
    - Variable substitution from plugin data sources
    - Board color codes (inline and block)
    - Symbol shortcuts
    - Text formatting filters
    - Dynamic colors based on plugin configuration rules

    Uses plugin system exclusively for all variable resolution.
    Plugin IDs serve as template namespaces (e.g., {{weather.temp}}, {{stocks.symbol}}).
    """

    def __init__(self):
        """Initialize template engine."""
        self._display_service = None
        self._config_manager = None
        self._plugin_registry = None

        try:
            self._plugin_registry = get_plugin_registry()
            logger.info("TemplateEngine initialized with plugin system")
        except Exception as e:
            logger.error(f"Failed to initialize plugin registry: {e}")
            raise RuntimeError("Plugin system is required but failed to initialize") from e

    def reset_cache(self):
        """Reset cached services to pick up configuration changes."""
        self._display_service = None
        self._config_manager = None
        self._plugin_registry = get_plugin_registry()
        logger.info("TemplateEngine cache reset")

    @property
    def display_service(self):
        """Lazy-load display service to avoid circular imports."""
        if self._display_service is None:
            from src.displays.service import get_display_service

            self._display_service = get_display_service()
        return self._display_service

    @property
    def config_manager(self):
        """Lazy-load config manager to avoid circular imports."""
        if self._config_manager is None:
            from src.config_manager import get_config_manager

            self._config_manager = get_config_manager()
        return self._config_manager

    def render(
        self,
        template: str,
        context: dict[str, Any] | None = None,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
        report: RenderReport | None = None,
        preview: Preview | None = None,
    ) -> str:
        """Render template with data context.

        Args:
            template: Template string with {{variables}} and {{colors}}
            context: Optional pre-fetched context data. If not provided,
                     data will be fetched from display sources.
            extended_markup: Resolve symbol shortcuts (``{sun}``) through the
                icon registry instead of their ASCII stand-ins (plan D16). Off
                by default; nothing turns it on until the v10 markup switch.
            report: When given, filled with every formula's value
                (:meth:`_report_formulas`); ``report.lines`` is ``None``, as a
                bare string has no board rows.
            preview: Sample data, missing data, a clock or cached data for this
                render only (:meth:`_preview_context`; H6).

        Returns:
            Rendered string with all substitutions applied
        """
        if context is None:
            # Demand-driven, exactly as PageService.render_page already is
            # (#1751): fetch only the plugins this template's variables name.
            # ``extract_template_plugin_ids`` returns None for a formula page,
            # which keeps the safe fetch-everything fallback.
            plugin_ids = extract_template_plugin_ids(template)
            if preview is None:
                context = self._build_context(plugin_ids=plugin_ids)
            else:
                context = self._preview_context(None, plugin_ids, preview)
        elif preview is not None:
            context = preview.apply(context)

        # Pin one instant for this render so NOW()/TODAY() in different
        # formulas cannot straddle a minute or midnight boundary. A no-op
        # when render_lines (or any outer caller) already pinned it.
        context = ensure_render_clock(context)

        if report is not None and active_debug() is None:
            self._report_formulas(template.split("\n"), context, report, limit=REPORT_VALUE_LIMIT)
            report.lines = None
        return _unprotect(self._render(template, context, extended_markup, 0))

    @staticmethod
    def _report_formulas(
        template_lines: list[str], context: dict[str, Any], report: RenderReport, *, limit: int
    ) -> None:
        """Every ``{{= … }}`` in *template_lines*, evaluated against the render's
        own *context* (its data and pinned clock), so a reported value is
        exactly what the board shows for it. A value longer than *limit*
        characters is cut there and flagged ``value_truncated``: the report
        never carries more than a board could show."""
        for number, line in enumerate(template_lines, 1):
            for start, end, body in find_formulas(line):
                outcome = evaluate_detailed(body, context) if body else None
                report.formulas.append(
                    FormulaReport(
                        line=number,
                        start=start,
                        end=end,
                        source=body,
                        value=(outcome.value if outcome else "")[:limit],
                        value_truncated=bool(outcome) and len(outcome.value) > limit,
                        error=outcome.error if outcome else None,
                        error_at=outcome.error_at if outcome else None,
                        message=outcome.message if outcome else None,
                    )
                )

    def evaluate_expression(
        self, expression: str, context: dict[str, Any], *, bindings: dict[str, Any] | None = None
    ) -> Any:
        """Evaluate one formula-language expression to its native value.

        The body of a ``{{…}}`` / ``{{= … }}`` without the braces, against a
        template *context* (plugin data), with optional *bindings* (extra
        names, e.g. a loop item). Unlike :meth:`render` it returns data, not
        board text, and raises :class:`~src.templates.expressions.FormulaError`
        on any error. Used by pixel canvases (``src.canvas``); template
        rendering does not go through it.
        """
        return evaluate_value(expression, ensure_render_clock(context), bindings)

    def _render(self, template: str, context: dict[str, Any], extended_markup: bool, span_depth: int) -> str:
        """:meth:`render`'s passes, for a template nested *span_depth* forms deep.

        A kept ninth-level form is still protected in the result; only the
        outermost :meth:`render` restores it.
        """
        result = template

        # Extended-markup authoring forms ({{red:HOT}}, {{icon:sun}}) before
        # anything else: VAR_PATTERN would read "red:HOT" as a variable name.
        if extended_markup:
            result = self._normalize_extended(result, context, span_depth)

        # Process colors FIRST (before variables) to prevent VAR_PATTERN from matching them
        # This converts {{red}} to {{63}}, etc.
        result = self._normalize_colors(result)

        # Process inline formula expressions ({{= ... }}) before plain variables.
        # See ``src/templates/expressions.py`` for the language reference.
        # Formulas resolve their own variable references against ``context``;
        # the result is plain text (possibly containing color tile markers
        # like ``{67}`` from ``COLOR()``) which then flows through the
        # remaining passes unchanged.
        inspection = active_debug()
        result = inspection.expand(result) if inspection is not None else render_expressions(result, context)

        # Process variables
        result = self._render_variables(result, context)

        # Process symbols (single brackets like {sun})
        return self._render_symbols(result, extended_markup=extended_markup)

    def _count_tiles(self, text: str, *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP) -> int:
        """Count the number of tiles in a text string.

        Color markers like {66} count as 1 tile each, not their character length.

        Args:
            text: Rendered text string (may contain color markers like {66})
            extended_markup: Measure what an extended-markup board draws
                (plan D19): a span or block counts its cells, an icon one
                tile (:func:`src.markup.count_tiles`).

        Returns:
            Number of tiles (characters + color markers, where each marker = 1 tile)
        """
        if needs_extended_markup(text, extended_markup):
            return markup_count_tiles(text)
        tile_count = 0
        i = 0

        while i < len(text):
            # Check for color marker
            if text[i] == "{":
                closing_brace = text.find("}", i)
                if closing_brace != -1:
                    content = text[i + 1 : closing_brace]
                    # Check if it's a color code (numeric 63-71 or named)
                    if content.isdigit():
                        code = int(content)
                        if _is_color_code(code):
                            # Numeric color code like {66}, {70}, or {71}
                            tile_count += 1
                            i = closing_brace + 1
                            continue
                    elif content.lower() in COLOR_CODES:
                        # Named color like {green}
                        tile_count += 1
                        i = closing_brace + 1
                        continue
                    elif content.startswith("/"):
                        # End tag - skip it (doesn't count as a tile)
                        i = closing_brace + 1
                        continue

            # Regular character
            tile_count += 1
            i += 1

        return tile_count

    def _truncate_to_tiles(
        self, text: str, max_tiles: int = 22, *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP
    ) -> str:
        """Truncate text to max_tiles, where color markers count as 1 tile each.

        Args:
            text: Rendered text string (may contain color markers like {66})
            max_tiles: Maximum number of tiles (characters + color markers)
            extended_markup: Cut by drawn tiles, never inside a span, block
                or icon; a span cut short is closed
                (:func:`src.markup.take_tiles`).

        Returns:
            Truncated string that fits within max_tiles
        """
        if needs_extended_markup(text, extended_markup):
            return take_tiles(text, max_tiles)[0]
        # Count tiles (characters + color markers) and truncate appropriately
        result = []
        tile_count = 0
        i = 0

        while i < len(text) and tile_count < max_tiles:
            # Check for color marker
            if text[i] == "{":
                closing_brace = text.find("}", i)
                if closing_brace != -1:
                    content = text[i + 1 : closing_brace]
                    # Check if it's a color code (numeric 63-71 or named)
                    if content.isdigit():
                        code = int(content)
                        if _is_color_code(code):
                            # Numeric color code like {66}, {70}, or {71}
                            result.append(text[i : closing_brace + 1])
                            tile_count += 1
                            i = closing_brace + 1
                            continue
                    elif content.lower() in COLOR_CODES:
                        # Named color like {green}
                        result.append(text[i : closing_brace + 1])
                        tile_count += 1
                        i = closing_brace + 1
                        continue
                    elif content.startswith("/"):
                        # End tag - skip it
                        i = closing_brace + 1
                        continue

            # Regular character
            result.append(text[i])
            tile_count += 1
            i += 1

        return concat(result)

    def render_lines(
        self,
        template_lines: list[str],
        context: dict[str, Any] | None = None,
        line_metadata: list[dict] | None = None,
        device_type: str | None = None,
        notes_wide: int = 1,
        notes_tall: int = 1,
        grid_rows: int | None = None,
        grid_cols: int | None = None,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
        display: Any = None,
        free_spans: Sequence[Sequence[tuple[int, int]]] | None = None,
        report: RenderReport | None = None,
        preview: Preview | None = None,
        debug: RenderDebug | None = None,
    ) -> str:
        """Render a list of template lines (for template pages).

        Handles:
        - The special |wrap filter which allows content to flow across multiple lines
        - Alignment via line_metadata (preferred) or legacy inline prefixes
        - The {{fill_space}} variable for flexible spacing

        Args:
            template_lines: List of template lines, padded or truncated to
                match the device's row count (6 for flagship, 3 for note,
                notes_tall×3 for note_array, grid_rows for panel).
                Pure content when line_metadata is provided; may contain
                legacy prefixes otherwise.
            context: Optional pre-fetched context
            line_metadata: Optional per-line metadata dicts with 'alignment' and
                'wrap' keys.  When provided, template_lines are treated as pure
                content (no prefix parsing).
            device_type: Device type ('flagship', 'note', 'note_array' or
                'panel') to determine board dimensions. Defaults to flagship
                (22 cols, 6 rows).
            notes_wide: For 'note_array' device type, the number of notes side by
                side (determines cols = notes_wide × 15). Ignored for other types.
            notes_tall: For 'note_array' device type, the number of notes stacked
                vertically (determines rows = notes_tall × 3). Ignored for other types.
            grid_rows / grid_cols: For 'panel', the explicit grid. Ignored for
                other types.
            extended_markup: The target board speaks extended markup (its
                character set is rich; plan D19). Every line renders with it,
                as :meth:`render` documents.
            free_spans: Per row, the half-open ``(start_col, end_col)`` runs
                text may use (pixel canvases with ``text: "flow"`` take the
                rest; :func:`src.canvas.free_spans`). ``None``, or every row
                one full-width span, renders exactly as without it. Otherwise
                see :meth:`_render_flow`.
            report: When given, filled as the render goes (H5): every
                formula's value and, per template line, the rows it wanted,
                the rows that landed and why the rest did not. ``lines`` is
                ``None`` for a flow layout. Rendering is unchanged by it.
            preview: Sample data, missing data, a clock or cached data for this
                render only (:meth:`_preview_context`; H6).

        Returns:
            Rendered string with newlines
        """
        # Resolve to a known device type, falling back to the default so a bad
        # value never crashes a render. This is the single place a BoardContext
        # is constructed for callers that only know the device_type string.
        # Resolve dims (note-array aware); fall back to the default device for an
        # unknown type so a bad value never crashes a render.
        render_device_type = device_type or DEFAULT_DEVICE_TYPE
        try:
            dims = resolve_dimensions(render_device_type, notes_wide, notes_tall, grid_rows, grid_cols)
        except ValueError:
            render_device_type = DEFAULT_DEVICE_TYPE
            dims = resolve_dimensions(render_device_type, notes_wide, notes_tall)

        # Build the BoardContext from the resolved dims so plugins receive the true
        # board size — including note arrays (no fixed DEVICE_DIMENSIONS entry).
        if context is None:
            board = BoardContext(render_device_type, rows=dims.rows, cols=dims.cols, display=display)
            plugin_ids = extract_template_plugin_ids(template_lines)
            if preview is None:
                context = self._build_context(board, plugin_ids=plugin_ids)
            else:
                context = self._preview_context(board, plugin_ids, preview)
        elif preview is not None:
            context = preview.apply(context)
        # Pin the clock once for the whole board: every line's render()
        # inherits this instant instead of re-reading the clock, so row 1 and
        # row 6 can never disagree about what time it is.
        context = ensure_render_clock(context)

        if debug is not None:
            with debug.activate():
                return self.render_lines(
                    template_lines,
                    context,
                    line_metadata,
                    device_type,
                    notes_wide,
                    notes_tall,
                    grid_rows,
                    grid_cols,
                    extended_markup=extended_markup,
                    display=display,
                    free_spans=free_spans,
                    report=report if report is not None else RenderReport(),
                    preview=None,
                )

        num_rows = dims.rows
        board_width = dims.cols
        # With extended_markup, every width below (alignment, padding,
        # truncation, fill_space, wrap) is measured in the tiles the board
        # draws: a span or block by its cells, an icon as one tile. Off, each
        # helper takes its unchanged split-flap path.

        inspection = active_debug()
        if inspection is not None:
            template_lines = inspection.prepare(
                template_lines, context, report, max(REPORT_VALUE_LIMIT, num_rows * (board_width + 1))
            )

        # Pad to num_rows lines
        lines = list(template_lines[:num_rows])
        while len(lines) < num_rows:
            lines.append("")

        # Build per-line alignment/wrap arrays from metadata or legacy parsing
        alignments: list[str] = []
        wraps: list[bool] = []
        contents: list[str] = []

        for i, line in enumerate(lines):
            if line_metadata and i < len(line_metadata):
                meta = line_metadata[i]
                alignments.append(
                    meta.get("alignment", "left") if isinstance(meta, dict) else getattr(meta, "alignment", "left")
                )
                wraps.append(meta.get("wrap", False) if isinstance(meta, dict) else getattr(meta, "wrap", False))
                contents.append(line)
            else:
                alignment, wrap_enabled, content = self._extract_alignment(line)
                alignments.append(alignment)
                wraps.append(wrap_enabled)
                contents.append(content)

        layout_contents = [inspection.layout_projection(text).text for text in contents] if inspection else contents

        # Process lines, handling |wrap specially
        rendered = [""] * num_rows
        skip_until = -1  # Track lines filled by wrap overflow
        # Cache rendered content per line so the wrap-budget probe and the
        # main non-wrap branch don't render the same line twice.
        rendered_cache: dict[int, str] = {}

        def _render_cached(idx: int) -> str:
            if idx not in rendered_cache:
                rendered_cache[idx] = self.render(contents[idx], context, extended_markup=extended_markup)
            return rendered_cache[idx]

        def _overflow_budget(start: int) -> int:
            """Rows an overflowing line at ``start`` may fill, itself included.

            A row is available if it is literally empty, opts into the
            region with wrap=True, or renders to whitespace (e.g.
            ``{{plugin.var}}`` where var resolves to ""). A wrap=False row
            that renders visible content hard-stops the overflow — that is
            what protects a footer the author put below.

            Both overflow paths share this: ``|wrap`` and a row-emitting
            formula spill the same way, so they must stop the same way.
            """
            available = 1  # the overflowing line itself
            for j in range(start + 1, num_rows):
                if contents[j].strip() == "":
                    available += 1
                    continue
                if wraps[j] or "|wrap}}" in layout_contents[j] or "|wrap|" in layout_contents[j]:
                    available += 1
                    continue
                if _render_cached(j).strip() == "":
                    available += 1
                    continue
                break
            return available

        flow = free_spans is not None and any(
            list(free_spans[r] if r < len(free_spans) else [(0, board_width)]) != [(0, board_width)]
            for r in range(num_rows)
        )
        if report is not None and inspection is None:
            # A value as long as the board could ever show, or 4 KB on a small one.
            limit = max(REPORT_VALUE_LIMIT, num_rows * (board_width + 1))
            self._report_formulas(list(template_lines), context, report, limit=limit)
        if flow:
            flow_reports: list[LineReport | None] = [None] * num_rows
            result = self._render_flow(
                contents,
                alignments,
                wraps,
                free_spans,
                render_cached=_render_cached,
                overflow_budget=_overflow_budget,
                board_width=board_width,
                extended_markup=extended_markup,
                line_reports=flow_reports if report is not None else None,
            )
            if report is not None:
                report.lines = [
                    (flow_reports[index] if index < num_rows else None)
                    or LineReport(
                        line=index + 1,
                        first_row=None,
                        rows_wanted=1,
                        rows_shown=0,
                        clip="beyond_board" if index >= num_rows else None,
                    )
                    for index in range(len(template_lines))
                ]
            return result

        # H5 report: one entry per template line; rows the loop below fills.
        line_reports: list[LineReport | None] = [None] * len(template_lines)
        spill_owner = -1

        def _note(i: int, all_rows: list[str], shown: int, budget: int) -> None:
            """Record what template line *i* wanted (*all_rows*) and showed."""
            if report is None or i >= len(template_lines):
                return
            clip = clip_line = None
            if shown < len(all_rows):
                if i + budget < num_rows:
                    clip, clip_line = "stopped_by_line", i + budget + 1
                else:
                    clip = "board_end"
            measured = [
                self._count_tiles(_FILL_MARKERS.sub("", row), extended_markup=extended_markup)
                for row in all_rows[:shown]
            ]
            widest = max(measured, default=0)
            line_reports[i] = LineReport(
                line=i + 1,
                first_row=i + 1,
                rows_wanted=len(all_rows),
                rows_shown=shown,
                clip=clip,
                clip_line=clip_line,
                widest=widest,
                cut=widest > board_width,
                # What each hidden row would show on the board: its first
                # board-width tiles, so a wide row never bloats the report.
                hidden=[
                    self._truncate_to_tiles(_FILL_MARKERS.sub("", row), board_width, extended_markup=extended_markup)
                    for row in all_rows[shown:][:num_rows]
                ],
            )

        for i in range(num_rows):
            if i <= skip_until:
                if report is not None and i < len(template_lines):
                    line_reports[i] = LineReport(
                        line=i + 1,
                        first_row=None,
                        rows_wanted=1,
                        rows_shown=0,
                        clip="covered",
                        clip_line=spill_owner + 1,
                    )
                continue

            alignment = alignments[i]
            wrap_enabled = wraps[i]
            content = contents[i]

            has_wrap = wrap_enabled or "|wrap}}" in layout_contents[i] or "|wrap|" in layout_contents[i]

            if has_wrap:
                budget = _overflow_budget(i)
                wrapped_lines = self._render_with_wrap(
                    content,
                    context,
                    max_lines=budget,
                    board_width=board_width,
                    extended_markup=extended_markup,
                )
                if report is not None:
                    # The rows the line needs at full length: a second, unbounded measure.
                    wanted = self._render_with_wrap(
                        content,
                        context,
                        max_lines=_UNBOUNDED_WRAP_ROWS,
                        board_width=board_width,
                        extended_markup=extended_markup,
                    )
                    shown = min(len(wrapped_lines), num_rows - i)
                    _note(i, wanted if len(wanted) > shown else wrapped_lines[:shown], shown, budget)

                for k, wrapped_line in enumerate(wrapped_lines):
                    if i + k < num_rows:
                        processed = self._process_fill_space(
                            wrapped_line, width=board_width, extended_markup=extended_markup
                        )
                        rendered[i + k] = self._apply_alignment(
                            processed, alignment, width=board_width, extended_markup=extended_markup
                        )

                skip_until = i + len(wrapped_lines) - 1
                spill_owner = i
            else:
                rendered_line = _render_cached(i)

                if "\n" in rendered_line:
                    # A row-emitting formula (FOREACH) spills into the rows
                    # below exactly as |wrap overflow does, so it stops where
                    # |wrap would. Without this it wrote straight over a
                    # footer, and the footer was not pushed down or shown
                    # anywhere — it was simply gone.
                    # On an extended-markup board a span the formula sits in
                    # is closed and reopened across the break, as |wrap does.
                    all_rows = (
                        split_rows(rendered_line)
                        if needs_extended_markup(rendered_line, extended_markup)
                        else rendered_line.split("\n")
                    )
                    budget = _overflow_budget(i)
                    split_lines = all_rows[:budget]
                    for line_idx, split_line in enumerate(split_lines):
                        if i + line_idx >= num_rows:
                            break
                        processed_line = self._process_fill_space(
                            split_line, width=board_width, extended_markup=extended_markup
                        )
                        rendered[i + line_idx] = self._apply_alignment(
                            processed_line, alignment, width=board_width, extended_markup=extended_markup
                        )
                    if len(split_lines) > 1:
                        skip_until = min(i + len(split_lines) - 1, num_rows - 1)
                        spill_owner = i
                    _note(i, all_rows, min(len(split_lines), num_rows - i), budget)
                else:
                    _note(i, [rendered_line], 1, 1)
                    rendered_line = self._process_fill_space(
                        rendered_line, width=board_width, extended_markup=extended_markup
                    )
                    rendered[i] = self._apply_alignment(
                        rendered_line, alignment, width=board_width, extended_markup=extended_markup
                    )

        if report is not None:
            report.lines = [
                entry
                if entry is not None
                else LineReport(
                    line=index + 1,
                    first_row=None,
                    rows_wanted=1,
                    rows_shown=0,
                    clip="beyond_board" if index >= num_rows else None,
                )
                for index, entry in enumerate(line_reports)
            ]
        result = concat(part for i, row in enumerate(rendered) for part in (("\n", row) if i else (row,)))
        if inspection is not None:
            inspection.finish(result, rows=num_rows, cols=board_width, extended_markup=extended_markup)
        return result

    def _render_flow(
        self,
        contents: list[str],
        alignments: list[str],
        wraps: list[bool],
        free_spans: Sequence[Sequence[tuple[int, int]]],
        *,
        render_cached: Callable[[int], str],
        overflow_budget: Callable[[int], int],
        board_width: int,
        extended_markup: bool,
        line_reports: list[LineReport | None] | None = None,
    ) -> str:
        """:meth:`render_lines` for a page whose ``flow`` canvases take cells from some rows.

        A row's free cells are its spans in reading order (left span, then
        right span). A line without wrap fills its row's free cells left to
        right, skipping the canvas cells, and is cut only at the board edge
        (07c §4, Figma 498:81611: on a 32-column board with a canvas in
        columns 8-13, ``A``-``G`` sit in 1-7 and ``H``-``Z`` in 14-32);
        alignment and fill space apply across the row's free cells as one
        run. A row-emitting formula does the same on each row it spills into.
        A wrapping line (wrap on, or a ``|wrap`` variable — the whole rendered
        line wraps) flows from its own row's first span through every span of
        the rows its overflow budget allows, a word never split across spans
        (one too wide for a span moves on to the next span that can hold it);
        alignment applies within each span. Cells outside every span are blank.

        *line_reports*, when given (one slot per row), is filled as
        :meth:`render_lines` fills H5's report: ``widest`` is the board column
        a line reaches with the canvas cells it skips counted, so a line that
        runs past the edge reads ``36 of 32 columns``.
        """
        num_rows = len(contents)
        row_spans = [list(free_spans[r]) if r < len(free_spans) else [(0, board_width)] for r in range(num_rows)]
        placed: dict[tuple[int, int], str] = {}

        def put(row: int, span: tuple[int, int], text: str, alignment: str) -> None:
            width = span[1] - span[0]
            text = self._process_fill_space(text, width=width, extended_markup=extended_markup)
            placed[(row, span[0])] = self._apply_alignment(
                text, alignment, width=width, extended_markup=extended_markup
            )

        def reach(row: int, tiles: int) -> int:
            """The board column (1-based) the last of *tiles* lands on in *row*, past the edge if need be; 0 for none."""
            if tiles <= 0:
                return 0
            for start, end in row_spans[row]:
                if tiles <= end - start:
                    return start + tiles
                tiles -= end - start
            return board_width + tiles

        def put_row(row: int, text: str, alignment: str) -> int:
            """Lay *text* across *row*'s free cells; return the tiles it measured (fills removed)."""
            measured = self._count_tiles(_FILL_MARKERS.sub("", text), extended_markup=extended_markup)
            spans = row_spans[row]
            total = sum(end - start for start, end in spans)
            if not spans:
                return measured
            text = self._process_fill_space(text, width=total, extended_markup=extended_markup)
            rest = self._apply_alignment(text, alignment, width=total, extended_markup=extended_markup)
            for start, end in spans:
                head, rest = take_tiles_any(rest, end - start, extended_markup=extended_markup)
                placed[(row, start)] = self._apply_alignment(
                    head, "left", width=end - start, extended_markup=extended_markup
                )
            return measured

        def note(i: int, **fields: Any) -> None:
            if line_reports is not None:
                line_reports[i] = LineReport(line=i + 1, **fields)

        skip_until = -1
        owner = -1
        for i in range(num_rows):
            if i <= skip_until:
                note(i, first_row=None, rows_wanted=1, rows_shown=0, clip="covered", clip_line=owner + 1)
                continue
            content, alignment = contents[i], alignments[i]
            if wraps[i] or "|wrap}}" in content or "|wrap|" in content:
                budget = overflow_budget(i)
                last = min(num_rows, i + budget)
                slots = [(r, span) for r in range(i, last) for span in row_spans[r]]
                text = render_cached(i)
                lines = self._flow_wrap(text, [b - a for _r, (a, b) in slots], extended_markup) if slots else []
                for (row, span), line in zip(slots, lines, strict=False):
                    put(row, span, line, alignment)
                if lines:
                    skip_until = slots[len(lines) - 1][0]
                    owner = i
                if line_reports is not None:
                    # Every row to the board's end, then full rows past it: what the line wants.
                    every = [(r, span) for r in range(i, num_rows) for span in row_spans[r]]
                    every += [(num_rows + k, (0, board_width)) for k in range(_UNBOUNDED_WRAP_ROWS)]
                    wanted = self._flow_wrap(text, [b - a for _r, (a, b) in every], extended_markup)
                    wanted_rows = len({every[k][0] for k in range(len(wanted))})
                    shown_rows = len({slots[k][0] for k in range(len(lines))})
                    clip = clip_line = None
                    if shown_rows < wanted_rows:
                        clip, clip_line = (
                            ("stopped_by_line", i + budget + 1) if i + budget < num_rows else ("board_end", None)
                        )
                    hidden: dict[int, list[str]] = {}
                    for k in range(len(lines), len(wanted)):
                        hidden.setdefault(every[k][0], []).append(wanted[k])
                    note(
                        i,
                        first_row=i + 1,
                        rows_wanted=wanted_rows or 1,
                        rows_shown=shown_rows if wanted else 1,
                        clip=clip,
                        clip_line=clip_line,
                        widest=max(
                            (
                                slots[k][1][0] + self._count_tiles(line, extended_markup=extended_markup)
                                for k, line in enumerate(lines)
                            ),
                            default=0,
                        ),
                        hidden=[" ".join(parts) for parts in hidden.values()][:num_rows],
                    )
                continue
            rendered_line = render_cached(i)
            if "\n" in rendered_line:
                all_rows = (
                    split_rows(rendered_line)
                    if needs_extended_markup(rendered_line, extended_markup)
                    else rendered_line.split("\n")
                )
                budget = overflow_budget(i)
                split_lines = all_rows[:budget]
                widest = 0
                for k, line in enumerate(split_lines):
                    if i + k < num_rows:
                        widest = max(widest, reach(i + k, put_row(i + k, line, alignment)))
                if len(split_lines) > 1:
                    skip_until = min(i + len(split_lines) - 1, num_rows - 1)
                    owner = i
                shown = min(len(split_lines), num_rows - i)
                clip = clip_line = None
                if shown < len(all_rows):
                    clip, clip_line = (
                        ("stopped_by_line", i + budget + 1) if i + budget < num_rows else ("board_end", None)
                    )
                note(
                    i,
                    first_row=i + 1,
                    rows_wanted=len(all_rows),
                    rows_shown=shown,
                    clip=clip,
                    clip_line=clip_line,
                    widest=widest,
                    cut=widest > board_width,
                    hidden=[
                        self._truncate_to_tiles(
                            _FILL_MARKERS.sub("", row), board_width, extended_markup=extended_markup
                        )
                        for row in all_rows[shown:][:num_rows]
                    ],
                )
            else:
                widest = reach(i, put_row(i, rendered_line, alignment))
                note(i, first_row=i + 1, rows_wanted=1, rows_shown=1, widest=widest, cut=widest > board_width)

        out: list[str] = []
        for row in range(num_rows):
            parts: list[str] = []
            col = 0
            for start, end in row_spans[row]:
                parts.append(" " * (start - col))
                parts.append(placed.get((row, start), " " * (end - start)))
                col = end
            parts.append(" " * (board_width - col))
            out.append("".join(parts))
        return "\n".join(out)

    def _flow_wrap(self, text: str, widths: list[int], extended_markup: bool) -> list[str]:
        """Word-wrap *text* into rows of the given *widths* (tiles); words never split
        unless no later row can hold them. At most ``len(widths)`` rows."""
        if not text.strip():
            return []
        if needs_extended_markup(text, extended_markup):
            return wrap_line(text, max(widths), widths=widths, keep_words=True)
        words: list[str] = []
        word: list[str] = []
        for token in self._split_into_tokens(text):
            if len(token) == 1 and token.isspace():
                if word:
                    words.append("".join(word))
                    word = []
            else:
                word.append(token)
        if word:
            words.append("".join(word))
        lines: list[str] = []
        line, line_tiles, k = "", 0, 0
        for w in words:
            tiles = self._count_tiles(w, extended_markup=False)
            while k < len(widths):
                width = widths[k]
                if line and line_tiles + 1 + tiles <= width:
                    line, line_tiles = f"{line} {w}", line_tiles + 1 + tiles
                    break
                if line:
                    lines.append(line)
                    line, line_tiles, k = "", 0, k + 1
                    continue
                if tiles <= width:
                    line, line_tiles = w, tiles
                    break
                if any(tiles <= later for later in widths[k + 1 :]):
                    lines.append("")
                    k += 1
                    continue
                line, line_tiles = self._truncate_to_tiles(w, width, extended_markup=False), width
                break
            else:
                break
        if line and k < len(widths):
            lines.append(line)
        return lines

    def blank_cells(
        self, text: str, cells: Collection[tuple[int, int]], *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP
    ) -> str:
        """*text* (board rows) with every 0-based ``(row, col)`` in *cells* drawn blank.

        What a ``text: "hide"`` pixel canvas does to the text under it, on
        every board: the row renders as usual, then the covered cells become
        blank tiles (a colour tile, a coloured letter or a block's background
        included). Other cells keep exactly what they drew.
        """
        if not cells:
            return text
        by_row: dict[int, set[int]] = {}
        for row, col in cells:
            by_row.setdefault(row, set()).add(col)
        rows = text.split("\n")
        for row, cols in by_row.items():
            if row >= len(rows):
                continue
            line = rows[row]
            if needs_extended_markup(line, extended_markup):
                rows[row] = blank_tiles(line, cols)
                continue
            out: list[str] = []
            tile = 0
            for token in self._split_into_tokens(line):
                if token.startswith("{/"):
                    out.append(token)
                    continue
                out.append(" " if tile in cols else token)
                tile += 1
            rows[row] = "".join(out)
        return "\n".join(rows)

    @staticmethod
    def _find_wrap_expression(template: str) -> tuple[int, int, str] | None:
        """Find the first ``{{...}}`` whose filter chain contains ``|wrap``.

        Linear-time replacement for the former regex
        ``\\{\\{([^}]+\\|wrap(?:\\|[^}]*)?)\\}\\}``, which backtracked
        polynomially on adversarial user-authored templates (CodeQL alert
        #65, py/polynomial-redos). The matching semantics are preserved
        exactly: the expression is everything between ``{{`` and the first
        following ``}`` (which must itself be followed by another ``}``),
        and it qualifies when splitting on ``|`` yields a segment equal to
        ``wrap`` (lowercase, unstripped — same as the old regex) that is
        preceded by at least one character.

        Args:
            template: Template string to scan

        Returns:
            ``(start, end, expr)`` for the first qualifying ``{{expr}}``
            (``start``/``end`` span the braces), or ``None``.
        """
        pos = 0
        while True:
            start = template.find("{{", pos)
            if start == -1:
                return None
            close = template.find("}", start + 2)
            if close == -1:
                return None
            if template[close + 1 : close + 2] != "}":
                # "{{...}" without a second "}": nothing can match at or
                # before this "}", so resume scanning right after it.
                pos = close + 1
                continue
            expr = template[start + 2 : close]
            segments = expr.split("|")
            for idx in range(1, len(segments)):
                # idx > 1 or a non-empty first segment mirrors the old
                # regex's [^}]+ requirement of ≥1 char before "|wrap".
                if segments[idx] == "wrap" and (idx > 1 or segments[0]):
                    return (start, close + 2, expr)
            pos = close + 2

    def _render_with_wrap(
        self,
        template: str,
        context: dict[str, Any],
        max_lines: int = 1,
        board_width: int = 22,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
    ) -> list[str]:
        """Render a template line that should wrap across multiple lines.

        Handles two cases:
        1. Line-level wrap (via {wrap} prefix): wraps the entire rendered content
        2. Variable-level wrap (via |wrap filter): wraps only the variable with |wrap

        Args:
            template: Template string that may contain |wrap filter or should be wrapped entirely
            context: Data context
            max_lines: Maximum number of lines to fill
            board_width: Board width in columns (default 22 for flagship)

        Returns:
            List of rendered lines (up to max_lines)
        """
        # First, check if there's a variable with |wrap filter (variable-level wrap)
        inspection = active_debug()
        projection = inspection.layout_projection(template) if inspection else None
        wrap_match = self._find_wrap_expression(projection.text if projection else template)

        if wrap_match:
            # Variable-level wrap: wrap only the variable with |wrap filter
            # Get the variable expression (without |wrap)
            match_start, match_end, expr = wrap_match
            # Remove |wrap from the filter chain
            parts = expr.split("|")
            var_part = parts[0].strip()
            other_filters = [p for p in parts[1:] if p.lower() != "wrap"]

            # Get the raw value
            value = self._get_variable_value(var_part, context)

            # Apply any other filters (except wrap)
            for f in other_filters:
                value = self._apply_filter(value, f)
            original = (
                projection.authored_slice(match_start, match_end) if projection else template[match_start:match_end]
            )
            value = authored(self._as_data(var_part, value), original, _variable_source_kind(var_part))

            # Get prefix and suffix around the variable
            prefix = projection.prepared_slice(0, match_start) if projection else template[:match_start]
            suffix = projection.prepared_slice(match_end, len(projection.text)) if projection else template[match_end:]

            # Render prefix and suffix (they may have other variables)
            prefix = self.render(prefix, context, extended_markup=extended_markup)
            suffix = self.render(suffix, context, extended_markup=extended_markup)

            # Calculate available width for wrapped content using tile counts, not character counts
            # Color markers like {67} are 4 characters but only 1 tile
            prefix_tiles = self._count_tiles(prefix, extended_markup=extended_markup)
            suffix_tiles = self._count_tiles(suffix, extended_markup=extended_markup)

            # First line has prefix and suffix
            first_line_width = max(1, board_width - prefix_tiles - suffix_tiles)  # Ensure at least 1 tile available
            # Subsequent lines have full width
            subsequent_width = board_width

            wrapped = self._word_wrap(
                value, first_line_width, subsequent_width, max_lines, extended_markup=extended_markup
            )

            # Build result lines
            result = []
            for idx, wrapped_line in enumerate(wrapped):
                if idx == 0:
                    result.append(concat((prefix, wrapped_line, suffix)))
                else:
                    result.append(wrapped_line)

            return result
        # Line-level wrap: render the entire template first, then wrap the result
        rendered = self.render(template, context, extended_markup=extended_markup)

        # Use tile-based wrapping for the entire rendered content
        # Full width available on all lines
        return self._word_wrap_tiles(
            rendered,
            first_width=board_width,
            subsequent_width=board_width,
            max_lines=max_lines,
            extended_markup=extended_markup,
        )

    def _word_wrap(
        self,
        text: str,
        first_width: int,
        subsequent_width: int,
        max_lines: int,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
    ) -> list[str]:
        """Word-wrap text across multiple lines.

        Args:
            text: Text to wrap
            first_width: Width available on first line
            subsequent_width: Width available on subsequent lines
            max_lines: Maximum number of lines
            extended_markup: Wrap by drawn tiles, as :meth:`_word_wrap_tiles`
                does with it on.

        Returns:
            List of wrapped lines
        """
        if not text:
            return [""]
        if needs_extended_markup(text, extended_markup):
            return self._word_wrap_tiles(text, first_width, subsequent_width, max_lines, extended_markup=True)

        matches = list(re.finditer(r"\S+", text))
        words = [text[m.start() : m.end()] for m in matches]
        separators = [mapped_like(" ", text, matches[i - 1].end()) if i else "" for i in range(len(matches))]
        lines = []
        current_line = ""
        current_width = first_width

        for word_index, word in enumerate(words):
            if not current_line:
                # First word on line
                if len(word) <= current_width:
                    current_line = word
                else:
                    # Word too long, truncate
                    current_line = word[:current_width]
            elif len(current_line) + 1 + len(word) <= current_width:
                # Word fits on current line
                current_line = concat((current_line, separators[word_index], word))
            else:
                # Start new line
                lines.append(current_line)
                if len(lines) >= max_lines:
                    break
                current_line = word[:subsequent_width] if len(word) > subsequent_width else word
                current_width = subsequent_width

        # Don't forget the last line
        if current_line and len(lines) < max_lines:
            lines.append(current_line)

        # Ensure we have at least one line
        if not lines:
            lines = [""]

        return lines

    def _split_into_tokens(self, text: str) -> list[str]:
        """Split text into tokens (complete color markers or single characters).

        This ensures color markers are never split in the middle.

        Args:
            text: Text to split (may contain color markers like {67})

        Returns:
            List of tokens, where each token is either a complete color marker
            (like {67} or {red}) or a single character
        """
        tokens = []
        i = 0

        while i < len(text):
            if text[i] == "{":
                # Found a potential color marker
                closing_brace = text.find("}", i)
                if closing_brace != -1:
                    content = text[i + 1 : closing_brace]
                    if content.isdigit() and _is_color_code(int(content)):
                        # It's a numeric color marker
                        tokens.append(text[i : closing_brace + 1])
                        i = closing_brace + 1
                        continue
                    if content.lower() in COLOR_CODES:
                        # Named color marker
                        tokens.append(text[i : closing_brace + 1])
                        i = closing_brace + 1
                        continue
                    if content.startswith("/"):
                        # End tag - treat as single token
                        tokens.append(text[i : closing_brace + 1])
                        i = closing_brace + 1
                        continue

            # Regular character
            tokens.append(text[i])
            i += 1

        return tokens

    def _word_wrap_tiles(
        self,
        text: str,
        first_width: int,
        subsequent_width: int,
        max_lines: int,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
    ) -> list[str]:
        """Word-wrap text across multiple lines using tile counts instead of character counts.

        This is used for line-level wrap where the text may contain color markers
        like {67} which are 4 characters but only 1 tile.

        Args:
            text: Text to wrap (may contain color markers like {67})
            first_width: Tile width available on first line
            subsequent_width: Tile width available on subsequent lines
            max_lines: Maximum number of lines
            extended_markup: Wrap by drawn tiles with :func:`src.markup.wrap_line`
                (FiestaUI semantics): never inside a span, block or icon, and
                a span crossing rows is closed on one and reopened on the next.

        Returns:
            List of wrapped lines
        """
        if not text:
            return [""]
        if needs_extended_markup(text, extended_markup):
            return wrap_line(text, subsequent_width, first_cols=first_width)[:max_lines]

        # Split into words, preserving color markers
        # We'll split on spaces but keep color markers with adjacent text
        words = []
        separators = []
        next_separator = ""
        current_separator = ""
        current_word = ""
        i = 0

        while i < len(text):
            if not current_word:
                current_separator = next_separator
            if text[i] == "{":
                # Found a potential color marker
                closing_brace = text.find("}", i)
                if closing_brace != -1:
                    content = text[i + 1 : closing_brace]
                    if content.isdigit() and _is_color_code(int(content)):
                        # It's a color marker - add to current word
                        current_word += text[i : closing_brace + 1]
                        i = closing_brace + 1
                        continue
                    if content.lower() in COLOR_CODES:
                        # Named color marker
                        current_word += text[i : closing_brace + 1]
                        i = closing_brace + 1
                        continue

            if text[i].isspace():
                if current_word:
                    words.append(current_word)
                    separators.append(current_separator)
                    current_word = ""
                    next_separator = ""
                if not next_separator:
                    next_separator = mapped_like(" ", text, i)
            else:
                current_word += text[i]
            i += 1

        if current_word:
            words.append(current_word)
            separators.append(current_separator)

        # Now wrap using tile counts
        lines = []
        current_line = ""
        current_width = first_width

        for word_index, word in enumerate(words):
            word_tiles = self._count_tiles(word, extended_markup=False)
            current_line_tiles = self._count_tiles(current_line, extended_markup=False) if current_line else 0

            if not current_line:
                # First word on line
                if word_tiles <= current_width:
                    current_line = word
                else:
                    # Word too long - break it across multiple lines using tokens
                    remaining_word = word
                    while remaining_word and len(lines) < max_lines:
                        # Split into tokens to avoid breaking color markers
                        tokens = self._split_into_tokens(remaining_word)
                        test_line = ""
                        tokens_to_take = 0

                        for token in tokens:
                            test_with_token = test_line + token
                            if self._count_tiles(test_with_token, extended_markup=False) > current_width:
                                break
                            test_line = test_with_token
                            tokens_to_take += 1

                        if tokens_to_take > 0:
                            current_line = concat(tokens[:tokens_to_take])
                            remaining_word = concat(tokens[tokens_to_take:])
                            lines.append(current_line)
                            if len(lines) >= max_lines:
                                break
                            current_line = ""
                            current_width = subsequent_width
                        else:
                            # Can't fit even one token (shouldn't happen, but handle it)
                            # Force at least one token to prevent infinite loop
                            if tokens:
                                current_line = tokens[0]
                                remaining_word = concat(tokens[1:])
                                lines.append(current_line)
                                if len(lines) >= max_lines:
                                    break
                                current_line = ""
                                current_width = subsequent_width
                            else:
                                break
                    current_line = remaining_word if remaining_word else ""
            elif current_line_tiles + 1 + word_tiles <= current_width:
                # Word fits on current line
                current_line = concat((current_line, separators[word_index] or " ", word))
            else:
                # Start new line
                lines.append(current_line)
                if len(lines) >= max_lines:
                    break
                # Try to fit word on new line
                if word_tiles <= subsequent_width:
                    current_line = word
                else:
                    # Word too long - break it across multiple lines using tokens
                    remaining_word = word
                    current_line = ""
                    current_width = subsequent_width
                    while remaining_word and len(lines) < max_lines:
                        # Split into tokens to avoid breaking color markers
                        tokens = self._split_into_tokens(remaining_word)
                        test_line = ""
                        tokens_to_take = 0

                        for token in tokens:
                            test_with_token = test_line + token
                            if self._count_tiles(test_with_token, extended_markup=False) > current_width:
                                break
                            test_line = test_with_token
                            tokens_to_take += 1

                        if tokens_to_take > 0:
                            current_line = concat(tokens[:tokens_to_take])
                            remaining_word = concat(tokens[tokens_to_take:])
                            lines.append(current_line)
                            if len(lines) >= max_lines:
                                break
                            current_line = ""
                        else:
                            # Can't fit even one token - force at least one to prevent infinite loop
                            if tokens:
                                current_line = tokens[0]
                                remaining_word = concat(tokens[1:])
                                lines.append(current_line)
                                if len(lines) >= max_lines:
                                    break
                                current_line = ""
                            else:
                                break
                    current_line = remaining_word if remaining_word else ""
                current_width = subsequent_width

        # Don't forget the last line
        if current_line and len(lines) < max_lines:
            lines.append(current_line)

        # Ensure we have at least one line
        if not lines:
            lines = [""]

        return lines

    def build_context(self, board: BoardContext | None = None, plugin_ids: "set[str] | None" = None) -> dict[str, Any]:
        """The template context (plugin data) a render on *board* reads; see :meth:`_build_context`.

        Public so a page render that needs the context itself (its pixel
        canvases read it too) builds it once and hands it to
        :meth:`render_lines`.
        """
        return self._build_context(board, plugin_ids=plugin_ids)

    def _build_context(self, board: BoardContext | None = None, plugin_ids: "set[str] | None" = None) -> dict[str, Any]:
        """Build context by fetching data from enabled plugins.

        Args:
            board: Board being rendered on, forwarded to plugins so board-aware
                ones can adapt their data. ``None`` keeps board-agnostic behavior.
            plugin_ids: Fetch only these plugins (plus trigger plugins, which
                the registry adds itself). ``None`` fetches everything — the
                safe fallback for a template whose variable owners cannot be
                determined statically.

        Returns:
            Dictionary mapping plugin_id to plugin data
        """
        if not self._plugin_registry:
            return {}

        if plugin_ids is None:
            return self._plugin_registry.build_template_context(board)
        return self._plugin_registry.build_template_context(board, plugin_ids=plugin_ids)

    def _preview_context(
        self, board: BoardContext | None, plugin_ids: set[str] | None, preview: Preview
    ) -> dict[str, Any]:
        """The context a previewed render sees (H6).

        Built from live data, or with ``data: "cached"`` from each plugin's
        last result however old; ``preview.sources`` is filled with what that
        data is; then the preview is applied to a copy (never to the plugin
        cache's own objects).
        """
        registry = self._plugin_registry
        if registry is None:
            context: dict[str, Any] = {}
        elif preview.data == "cached":
            context = registry.build_cached_context(board, plugin_ids)
        else:
            context = self._build_context(board, plugin_ids=plugin_ids)
        named = set(plugin_ids or ()) | {key for key in context if not key.startswith("_")} | preview.roots()
        preview.sources = {
            plugin_id: (
                registry.data_status(plugin_id, board)
                if registry is not None
                else {"state": "none", "updated_at": None}
            )
            for plugin_id in sorted(named)
        }
        return preview.apply(context)

    def _render_variables(self, template: str, context: dict[str, Any]) -> str:
        """Replace {{source.field}} variables with values from context.

        Also applies color rules from feature configuration if defined.
        """

        def replace_var(match):
            expr = match.group(1).strip()

            # Check for filter: {{value|filter:arg}}
            if "|" in expr:
                var_part, filter_part = expr.split("|", 1)
                if self._variable_format(var_part) == "canvas":
                    return ""
                value = self._get_variable_value(var_part.strip(), context)
                filtered = self._as_data(var_part, self._apply_filter(value, filter_part.strip()))
                # Apply color rules to the variable (before filtering changed it)
                color_prefix = self._get_color_for_value(var_part.strip(), context)
                return f"{color_prefix}{filtered}" if color_prefix else filtered
            if self._variable_format(expr) == "canvas":
                # A canvas content object is drawn by a canvas's ``source``,
                # never as board text: in a line it is empty, not "???".
                return ""
            value = self._as_data(expr, self._get_variable_value(expr, context))
            # Check if the value itself is a color code (e.g., {66})
            # This allows plugins to return color codes directly
            # Only recognize color codes, not color names (to avoid issues with team names like "Green Hornets")
            if isinstance(value, str):
                # Check if value is exactly a color code like {66}
                color_code_match = re.match(r"^\{(\d+)\}$", value)
                if color_code_match:
                    code = int(color_code_match.group(1))
                    if _is_color_code(code):
                        # Already a valid color code, return as-is
                        return value
                # If value already starts with a color code (e.g. {66}RISE), do not add
                # a color prefix (which would add an unwanted space after the tile)
                if re.match(r"^\{\d+\}", value):
                    return value

            # Apply color rules
            color_prefix = self._get_color_for_value(expr, context)
            return f"{color_prefix}{value}" if color_prefix else value

        return sub(
            VAR_PATTERN,
            lambda m: authored(
                replace_var(m),
                template[m.start() : m.end()],
                _variable_source_kind(m.group(1)),
            ),
            template,
        )

    def _as_data(self, expr: str, value: Any) -> Any:
        """A substituted value as *data* (plan D19): neutralise any brace that
        is not a base-grammar tile or end tag, unless the plugin declares the
        variable ``"format": "markup"``. Applies on every output."""
        if not isinstance(value, str) or self._variable_format(expr) == "markup":
            return value
        return neutralize_data(value)

    def _variable_format(self, expr: str) -> str:
        """The manifest ``format`` of ``plugin[:instance].field[.n.sub]``; ``"text"`` if undeclared."""
        parts = expr.strip().split(".")
        registry = getattr(self, "_plugin_registry", None)
        if len(parts) < 2 or registry is None:
            return "text"
        manifest = registry.get_manifest(parts[0].lower().split(":", 1)[0])
        if manifest is None:
            return "text"
        metadata = manifest.variables.metadata
        fields = parts[1:]
        meta = metadata.get(".".join(fields)) or metadata.get(".".join("*" if f.isdigit() else f for f in fields))
        return meta.format if meta else "text"

    def _normalize_extended(self, template: str, context: dict[str, Any], span_depth: int = 0) -> str:
        """Turn the double-brace authoring forms into single-brace markup (plan D19).

        ``{{red:HOT}}`` -> ``{red:HOT}``, ``{{black/white:OPEN}}`` ->
        ``{black/white:OPEN}``, ``{{icon:sun}}`` -> ``{icon:sun}``. The head
        grammar is closed (:data:`EXTENDED_HEAD_PATTERN`), so everything else,
        including instance keys like ``{{weather:sf.temperature}}`` and
        ``{{filled:-}}``, stays a variable. The body is rendered first
        (variables, formulas, tiles, nested spans), then wrapped. Runs before
        variable substitution, which would otherwise read ``red:HOT`` as a
        variable name. Forms nest :data:`MAX_TEMPLATE_SPAN_DEPTH` deep.
        """
        return self._rewrite_extended(
            template, lambda body, depth: self._render(body, context, True, depth), span_depth
        )

    @staticmethod
    def _rewrite_extended(template: str, body_of: Any, depth: int = 0) -> str:
        """``{{<head>:<body>}}`` -> ``{<head>:<body_of(body, depth + 1)>}`` for every authoring form.

        *template* sits *depth* forms deep. A form that would be deeper than
        :data:`MAX_TEMPLATE_SPAN_DEPTH` is kept whole, its braces protected
        from the passes after this one (see :func:`_unprotect`).
        """
        if "{{" not in template:
            return template
        matches = _brace_matches(template)
        out: list[str] = []
        i = 0
        while True:
            at = template.find("{{", i)
            if at == -1:
                out.append(template[i:])
                return concat(out)
            head = EXTENDED_HEAD_PATTERN.match(template, at)
            end = _matching_double_brace(template, at, matches) if head else -1
            if end == -1:
                out.append(template[i : at + 1])
                i = at + 1
                continue
            out.append(template[i:at])
            if depth >= MAX_TEMPLATE_SPAN_DEPTH:
                kept = template[at : end + 1]
                inspection = active_debug()
                if inspection is not None:
                    kept = inspection.restore_protected(kept)
                out.append(kept.translate(_PROTECT))
            else:
                body = template[head.end() : end - 1]
                rewritten = concat(("{", head.group(1), ":", body_of(body, depth + 1), "}"))
                out.append(
                    authored(rewritten, template[at : end + 1], "markup")
                    if head.group(1).lower() == "icon"
                    else rewritten
                )
            i = end + 1

    def _get_configured_color_rules(self, plugin_id: str, base_plugin_id: str, field: str) -> list:
        """The rules that color ``plugin_id.field`` (see :func:`resolve_color_rules`)."""
        manifest = self._plugin_registry.get_manifest(base_plugin_id) if self._plugin_registry else None
        return resolve_color_rules(self.config_manager, plugin_id, field, manifest)

    def _get_color_for_value(self, expr: str, context: dict[str, Any]) -> str:
        """Get color tile prefix based on plugin color rules.

        Args:
            expr: Variable expression like 'weather.temperature'
            context: Data context

        Returns:
            Color prefix like '{65} ' or empty string if no rule matches
        """
        parts = expr.split(".")
        if len(parts) < 2:
            return ""

        plugin_id = parts[0].lower()
        field = parts[1].lower()

        # For plugin instances the key has the form "weather:sf".  Color rules
        # and manifests are registered under the base plugin ID only, so strip
        # any instance suffix before looking them up.
        base_plugin_id = plugin_id.split(":", 1)[0]

        # Skip automatic coloring for fields that have separate _color variables
        # These fields should only be colored via their explicit _color variable
        if field in ("uv_index", "temperature"):
            return ""

        rules = self._get_configured_color_rules(plugin_id, base_plugin_id, field)
        if not rules:
            return ""

        # Map field name for data lookup (e.g., 'temp' -> 'temperature' for weather)
        data_field = self._map_field_for_data_lookup(base_plugin_id, field)

        # Get the raw value for comparison
        raw_value = None
        if plugin_id in context:
            raw_value = context[plugin_id].get(data_field) or context[plugin_id].get(parts[1])

        if raw_value is None:
            return ""

        # Evaluate rules in order (first match wins)
        for rule in rules:
            condition = rule.get("condition", "==")
            rule_value = rule.get("value")
            color = rule.get("color", "")

            if self._evaluate_condition(raw_value, condition, rule_value):
                # Return color code with space
                color_code = COLOR_CODES.get(color.lower(), color)
                if isinstance(color_code, int):
                    return f"{{{color_code}}} "
                return ""

        return ""

    def _evaluate_condition(self, actual: Any, condition: str, expected: Any) -> bool:
        """Evaluate a color rule condition.

        Args:
            actual: The actual value from data
            condition: Comparison operator (==, !=, >, <, >=, <=)
            expected: The expected value from rule

        Returns:
            True if condition matches
        """
        try:
            # Try numeric comparison first
            if condition in (">", "<", ">=", "<="):
                actual_num = float(actual)
                expected_num = float(expected)

                if condition == ">":
                    return actual_num > expected_num
                if condition == "<":
                    return actual_num < expected_num
                if condition == ">=":
                    return actual_num >= expected_num
                if condition == "<=":
                    return actual_num <= expected_num

            # String comparison
            actual_str = str(actual).lower()
            expected_str = str(expected).lower()

            if condition == "==":
                return actual_str == expected_str
            if condition == "!=":
                return actual_str != expected_str

        except (ValueError, TypeError):
            # Fall back to string comparison
            if condition == "==":
                return str(actual).lower() == str(expected).lower()
            if condition == "!=":
                return str(actual).lower() != str(expected).lower()

        return False

    def _get_variable_value(self, expr: str, context: dict[str, Any]) -> str:
        """Get value from context using dot notation (source.field).

        Also supports _color suffix to get just the color tile for a field.
        e.g., {{weather.temperature_color}} returns {65} based on temperature value.

        Supports array access:
        - {{baywheels.stations.0.electric_bikes}} - Access first station's e-bikes
        - {{baywheels.stations.1.station_name}} - Access second station's name

        Supports Home Assistant entity_id based lookups:
        - {{home_assistant.sensor_temperature.state}} - Get state of sensor.temperature
        - {{home_assistant.media_player_living_room.media_title}} - Get media_title attribute

        Special variables:
        - fill_space: Returns a placeholder that will be expanded later

        Returns "???" if variable is unavailable (API error, missing data, etc.)
        """
        # Handle special fill_space variable
        if expr.lower() == "fill_space":
            return "\x00FILL_SPACE\x00"  # Special marker to be processed later

        # Handle filled:char — user-facing alias for fill_space_repeat
        if expr.lower().startswith("filled:"):
            repeat_str = expr.split(":", 1)[1]
            return f"\x00FILL_SPACE_REPEAT:{repeat_str}\x00"

        # Handle fill_space_repeat:char/string variable (backward compat)
        if expr.lower().startswith("fill_space_repeat:"):
            repeat_str = expr.split(":", 1)[1] if ":" in expr else " "
            return f"\x00FILL_SPACE_REPEAT:{repeat_str}\x00"  # Special marker with repeat pattern

        parts = expr.split(".")

        if len(parts) < 2:
            return "???"  # Invalid expression

        source = parts[0].lower()

        # Special handling for home_assistant with entity_id syntax
        # Format: home_assistant.entity_id.attribute (3 parts minimum)
        if source == "home_assistant" and len(parts) >= 3:
            # Convert underscores back to dots for entity_id
            # (entity_id uses dots like sensor.temperature, but dots can't be in template syntax)
            # So we expect: home_assistant.sensor_temperature.state
            # Which maps to: entity_id=sensor.temperature, attribute=state
            entity_id_part = parts[1]
            attribute = parts[2]

            ha_data = context.get("home_assistant", {})

            # Smart entity_id conversion: try different underscore positions
            # Some domains have underscores (media_player, binary_sensor, device_tracker, etc.)
            # Try to find the entity by testing different split points
            entity_id = None
            entity_data = {}

            if "_" in entity_id_part:
                # Try each underscore position as a potential domain/entity split
                parts_split = entity_id_part.split("_")
                for i in range(1, len(parts_split)):
                    # Try domain as first i parts, rest as entity name
                    test_domain = "_".join(parts_split[:i])
                    test_entity = "_".join(parts_split[i:])
                    test_entity_id = f"{test_domain}.{test_entity}"

                    if test_entity_id in ha_data:
                        entity_id = test_entity_id
                        entity_data = ha_data[test_entity_id]
                        break

                # Fallback to old behavior if no match found (replace first underscore)
                if not entity_data:
                    entity_id = entity_id_part.replace("_", ".", 1)
                    entity_data = ha_data.get(entity_id, {})
            else:
                entity_id = entity_id_part
                entity_data = ha_data.get(entity_id, {})

            if not entity_data:
                return "???"  # Entity not found

            # Check if requesting the state directly
            if attribute == "state":
                return str(entity_data.get("state", "???"))

            # Check if requesting an attribute
            attributes = entity_data.get("attributes", {})
            if attribute in attributes:
                value = attributes[attribute]
                # Convert to string
                if value is None:
                    return "???"
                if isinstance(value, bool):
                    return "Yes" if value else "No"
                if isinstance(value, int | float):
                    return str(int(value) if float(value).is_integer() else round(value, 1))
                return str(value)

            # Check if attribute exists at top level
            if attribute in entity_data:
                value = entity_data[attribute]
                if value is None:
                    return "???"
                if isinstance(value, bool):
                    return "Yes" if value else "No"
                if isinstance(value, int | float):
                    return str(int(value) if float(value).is_integer() else round(value, 1))
                return str(value)

            return "???"  # Attribute not found

        field = parts[1]

        # Check if this is a _color request (case-insensitive)
        field_lower = field.lower()
        if field_lower.endswith("_color"):
            base_field = field_lower[:-6]  # Remove '_color' suffix (already lowercased)
            color_result = self._get_color_only(source, base_field, context)
            # If color lookup fails, return empty string (no color tile)
            return color_result if color_result else ""

        if source not in context:
            return "???"  # Source not available (API failed, not configured, etc.)

        # Navigate to the field, supporting array access
        value = context[source]
        for part in parts[1:]:
            if isinstance(value, dict):
                value = value.get(part, value.get(part.lower()))
                if value is None:
                    return "???"  # Field not found in data
            elif isinstance(value, list):
                # Handle array access: stations.0 or stations[0]
                try:
                    # Try to parse as integer index
                    if part.isdigit():
                        index = int(part)
                        if 0 <= index < len(value):
                            value = value[index]
                        else:
                            return "???"  # Index out of range
                    else:
                        # Try bracket notation: stations[0]
                        if "[" in part and "]" in part:
                            index_str = part[part.index("[") + 1 : part.index("]")]
                            index = int(index_str)
                            if 0 <= index < len(value):
                                value = value[index]
                            else:
                                return "???"  # Index out of range
                        else:
                            return "???"  # Invalid array access
                except (ValueError, IndexError):
                    return "???"  # Invalid index
            else:
                return "???"  # Invalid path

        # Convert to string
        if value is None:
            return "???"  # Null value
        if isinstance(value, bool):
            return "Yes" if value else "No"
        if isinstance(value, int | float):
            return str(int(value) if float(value).is_integer() else round(value, 1))
        if isinstance(value, list | dict):
            # A container has no board rendering — this used to emit a Python
            # repr ("[{'high': 70}]"). Arrays are reached with an index, or with
            # COUNT/AT/JOIN/FOREACH in a formula.
            logger.debug("Variable %s resolved to a %s; not renderable", expr, type(value).__name__)
            return "???"
        return str(value)

    def _get_color_only(self, plugin_id: str, field: str, context: dict[str, Any]) -> str:
        """Get just the color tile for a field based on color rules.

        Args:
            plugin_id: Plugin ID (e.g., 'weather' or 'weather:sf' for instances)
            field: Field name (e.g., 'temp')
            context: Data context

        Returns:
            Color tile like '{65}' or empty string if no rule matches
        """
        # For plugin instances the key has the form "weather:sf".  Color rules
        # and manifests are registered under the base plugin ID only.
        base_plugin_id = plugin_id.split(":", 1)[0]

        rules = self._get_configured_color_rules(plugin_id, base_plugin_id, field)
        if not rules:
            return ""

        # Map field name for data lookup (e.g., 'temp' -> 'temperature' for weather)
        # Use base_plugin_id for field mapping; look up data under full plugin_id key
        data_field = self._map_field_for_data_lookup(base_plugin_id, field)

        # Get the raw value for comparison
        raw_value = None
        if plugin_id in context:
            raw_value = context[plugin_id].get(data_field) or context[plugin_id].get(data_field.lower())

        if raw_value is None:
            return ""

        # Evaluate rules in order (first match wins)
        for rule in rules:
            condition = rule.get("condition", "==")
            rule_value = rule.get("value")
            color = rule.get("color", "")

            if self._evaluate_condition(raw_value, condition, rule_value):
                color_code = COLOR_CODES.get(color.lower(), color)
                if isinstance(color_code, int):
                    return f"{{{color_code}}}"
                return ""

        return ""

    def _map_field_for_data_lookup(self, source: str, field: str) -> str:
        """Map field name from config to data field name.

        Some fields in config (like color rules) use different names than
        the actual data fields. This maps them appropriately.

        Args:
            source: Data source name (e.g., 'weather')
            field: Field name from config (e.g., 'temp')

        Returns:
            Field name as it appears in the data (e.g., 'temperature')
        """
        # Map weather.temp -> temperature (for backward compatibility with old 'temp' field name)
        # The primary field name is now 'temperature', so temperature_color works directly
        if source == "weather" and field == "temp":
            return "temperature"

        return field

    def _apply_filter(self, value: str, filter_expr: str) -> str:
        """Apply a filter chain to a value.

        ``filter_expr`` is everything after the first ``|``, so it may hold
        several filters (``upper|truncate:3``); they apply left to right. The
        chain was documented from the start but used to be parsed as one filter
        name, which made every chain a silent no-op.

        Supported filters:
        - upper / lower - Change case
        - pad:N - Right-pad with spaces to N characters
        - truncate:N - Truncate to N characters
        - zeropad:N - Left-pad with zeros to N characters (e.g., 1 -> 01).
          For numeric values, a leading '-' sign is preserved (e.g., -1 -> -01).
        - wrap - Handled by the wrap machinery in ``render_lines``; a no-op here.

        An unrecognised filter leaves the value untouched (the board must still
        show something); ``validate_template`` reports it so the author can see
        why nothing happened.
        """
        for single in filter_expr.split("|"):
            value = self._apply_single_filter(value, single.strip())
        return value

    def _apply_single_filter(self, value: str, filter_expr: str) -> str:
        """Apply one filter (see :meth:`_apply_filter` for the roster)."""
        if ":" not in filter_expr:
            name = filter_expr.lower()
            if name == "upper":
                return value.upper()
            if name == "lower":
                return value.lower()
            return value

        if ":" in filter_expr:
            filter_name, arg = filter_expr.split(":", 1)
            filter_name = filter_name.lower()

            if filter_name == "pad":
                try:
                    # Bounded like a formula's text: no board is wider, and an
                    # unbounded width would let one template allocate gigabytes.
                    width = min(int(arg), MAX_STRING_LENGTH)
                    return value.ljust(width)[:width]
                except ValueError:
                    return value

            elif filter_name == "truncate":
                try:
                    length = int(arg)
                    return value[:length]
                except ValueError:
                    return value

            elif filter_name == "zeropad":
                try:
                    width = min(int(arg), MAX_STRING_LENGTH)
                except ValueError:
                    return value
                if width <= 0:
                    return value
                if value.startswith("-"):
                    return "-" + value[1:].rjust(width - 1, "0")
                return value.rjust(width, "0")

        return value

    def _render_symbols(self, template: str, *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP) -> str:
        """Replace {symbol} shortcuts.

        With ``extended_markup`` off: the legacy ASCII stand-in from
        :data:`SYMBOL_CHARS`. With it on: the icon the registry names
        (``{icon:<canonical name>}``), or ``♥`` for ``{heart}``.
        """

        def replace_symbol(match):
            symbol = match.group(1).lower()
            if extended_markup:
                if symbol == "heart":
                    return "♥"
                icon = resolve_icon_name(symbol)
                if icon is not None:
                    return "{icon:" + icon + "}"
            return SYMBOL_CHARS.get(symbol, match.group(0))

        return sub(
            SYMBOL_PATTERN, lambda m: authored(replace_symbol(m), template[m.start() : m.end()], "markup"), template
        )

    def _normalize_colors(self, template: str) -> str:
        """Normalize color markers to consistent format.

        Converts named colors to code format for consistency.
        e.g., {{red}} -> {63} (single brackets so VAR_PATTERN won't match them)
        """

        def replace_color(match):
            color = match.group(1).lower()
            if color.isdigit():
                return f"{{{color}}}"
            code = COLOR_CODES.get(color)
            if code:
                return f"{{{code}}}"
            return match.group(0)

        return sub(
            COLOR_PATTERN, lambda m: authored(replace_color(m), template[m.start() : m.end()], "markup"), template
        )

    def _extract_alignment(self, line: str) -> tuple:
        """Extract alignment and wrap directives from a line.

        Delegates to the shared ``extract_alignment_from_line`` utility.
        """
        alignment, wrap, content = extract_alignment_from_line(line)
        if content and len(content) <= len(line):
            content = line[len(line) - len(content) :]
        return alignment, wrap, content

    def _apply_alignment(
        self, text: str, alignment: str, width: int = 22, *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP
    ) -> str:
        """Apply alignment to rendered text.

        Args:
            text: Rendered text (may contain color markers)
            alignment: 'left', 'center', or 'right'
            width: Target width (default 22 for board)
            extended_markup: Measure and cut by drawn tiles (see
                :meth:`_count_tiles`). A cut no markup can express keeps a
                whole span for the cut-off part, so the kept part can fall
                short of *width*; it is then aligned like any short row.

        Returns:
            Text padded/aligned to the specified width
        """
        extended_markup = needs_extended_markup(text, extended_markup)
        if extended_markup:
            text = self._truncate_to_tiles(text, width, extended_markup=True)
            tile_count = self._count_tiles(text, extended_markup=True)
        else:
            # Calculate actual tile count (color markers count as 1 tile)
            tile_count = self._count_tiles(text, extended_markup=False)

        if tile_count >= width:
            # Already at or over width, truncate
            return self._truncate_to_tiles(text, width, extended_markup=extended_markup)

        padding_needed = width - tile_count

        if alignment == "center":
            left_pad = padding_needed // 2
            right_pad = padding_needed - left_pad
            return " " * left_pad + text + " " * right_pad
        if alignment == "right":
            return " " * padding_needed + text
        # left (default)
        return text + " " * padding_needed

    def _process_fill_space(
        self, text: str, width: int = 22, *, extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP
    ) -> str:
        """Process fill_space markers, expanding them to fill available space.

        If multiple fill_space markers exist, space is distributed evenly.
        The fill_space markers are represented by the special marker '\x00FILL_SPACE\x00'
        or '\x00FILL_SPACE_REPEAT:pattern\x00' after variable substitution.

        Pattern can be:
        - A color name (red, blue, etc.) - will repeat color tiles
        - A text pattern (-, =, etc.) - will repeat characters

        Args:
            text: Rendered text with fill_space markers
            width: Target width (default 22 for board)
            extended_markup: Measure the text around the markers, and cut it
                when there is no room, by drawn tiles (see :meth:`_count_tiles`).

        Returns:
            Text with fill_space markers replaced by appropriate padding
        """
        from src.board_chars import BoardChars

        extended_markup = needs_extended_markup(text, extended_markup)
        # Find all fill markers (both regular and repeat)
        fill_pattern = re.compile(r"\x00FILL_SPACE(?:_REPEAT:(.+?))?\x00")
        fill_matches = list(fill_pattern.finditer(text))
        fill_count = len(fill_matches)

        if fill_count == 0:
            return text

        # Calculate text width without fill_space markers
        text_without_fills = sub(fill_pattern, lambda m: "", text)
        tile_count = self._count_tiles(text_without_fills, extended_markup=extended_markup)

        if tile_count >= width:
            # No room for fills, remove them
            return self._truncate_to_tiles(text_without_fills, width, extended_markup=extended_markup)

        # Calculate space to distribute
        total_fill_space = width - tile_count
        base_fill = total_fill_space // fill_count
        extra = total_fill_space % fill_count

        # Replace each fill_space marker with calculated padding
        result = text
        for i, match in enumerate(fill_matches):
            # Distribute extra space to earlier fills
            fill_width = base_fill + (1 if i < extra else 0)

            # Get the repeat pattern (group 1 from regex, or space as default)
            repeat_pattern = match.group(1) if match.group(1) else " "

            # Check if pattern is a color name
            color_code = BoardChars.get_color_code(repeat_pattern)
            if color_code is not None:
                # Repeat color tiles using the special color marker
                fill_content = f"{{{color_code}}}" * fill_width
            else:
                # Calculate how many times to repeat the text pattern
                pattern_len = len(repeat_pattern)
                if pattern_len > 0:
                    # Repeat pattern to fill width, may be truncated
                    full_repeats = fill_width // pattern_len
                    remainder = fill_width % pattern_len
                    fill_content = (repeat_pattern * full_repeats) + repeat_pattern[:remainder]
                else:
                    fill_content = " " * fill_width

            # Replace this specific match with the repeated pattern
            result = result.replace(
                match.group(0), authored(fill_content, text[match.start() : match.end()], "fill"), 1
            )

        return result

    def get_available_variables(self) -> dict[str, list[str]]:
        """Get list of all available template variables by plugin.

        Returns variables from enabled plugins.

        Returns:
            Dict mapping plugin_id to lists of field names
        """
        if not self._plugin_registry:
            return {}
        return self._plugin_registry.get_all_variables()

    def _get_available_sources(self) -> list[str]:
        """Get enabled plugin IDs.

        Returns:
            List of enabled plugin IDs
        """
        if not self._plugin_registry:
            return []
        return list(self._plugin_registry.enabled_plugins.keys())

    def validate_template(
        self,
        template: str,
        cols: int = 22,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
        line_metadata: list[Any] | None = None,
        rows: int | None = None,
        context: dict[str, Any] | None = None,
    ) -> list[TemplateError]:
        """Validate template syntax.

        Args:
            template: Template string to validate
            cols: Board column width to check against. Defaults to 22 (flagship).
                  Callers pass the width the template renders at: ``POST
                  /templates/validate`` resolves it as ``POST /templates/render``
                  does (#1176).
            extended_markup: The target board speaks extended markup: line
                length is measured in the tiles it draws (spans and blocks by
                their cells, icons and shortcut aliases as one tile).
            line_metadata: Per-line ``{alignment, wrap}`` as render takes it. A
                line whose ``wrap`` is set wraps instead of being cut, so it is
                never too long (the ``|wrap`` filter's rule).
            rows: The board's height, for a page's lines (render keeps the
                first ``rows``): a non-blank line past it is ``beyond_board``.
                ``None`` checks no height.
            context: The data formulas are evaluated against. ``None`` builds
                the render's own context when the template has a formula, so
                a formula is measured, and its error reported, exactly as the
                board renders it (Inspect's evaluation; BB-B-1, BB-B-2).

        Returns:
            List of validation errors (empty if valid)
        """
        errors = []
        lines = template.split("\n")
        if context is None and find_formulas(template):
            context = self._formula_validation_context(template)
        formula_context = context or {}

        # Get available sources based on system mode
        available_sources = self.get_all_known_sources()
        known_fields = self._known_fields()

        for line_num, line in enumerate(lines, 1):
            if rows is not None and line_num > rows and line.strip():
                errors.append(
                    TemplateError(
                        line=line_num,
                        column=0,
                        message=f"Line {line_num} is past the board's {rows} rows · it won't show",
                        code="beyond_board",
                    )
                )

            # Check for unclosed variable braces
            open_count = line.count("{{")
            close_count = line.count("}}")
            if open_count != close_count:
                errors.append(
                    TemplateError(
                        line=line_num, column=0, message="Mismatched variable braces {{}}", code="mismatched_braces"
                    )
                )

            max_length = self._calculate_max_line_length(
                line, cols=cols, extended_markup=extended_markup, context=formula_context
            )
            if max_length > cols and not _metadata_wraps(line_metadata, line_num - 1):
                errors.append(
                    TemplateError(
                        line=line_num,
                        column=cols,
                        message=f"Line may be too long (up to {max_length} chars, max {cols})",
                        code="line_too_long",
                        max_length=max_length,
                    )
                )

            # Check for invalid variable references
            for match in VAR_PATTERN.finditer(line):
                body = match.group(1)
                expr = body.split("|")[0].strip()
                # Skip formula bodies -- they're validated in the separate
                # ``find_formulas`` loop below.
                if expr.startswith("="):
                    continue

                for filter_name in self._filter_names_in(body):
                    if filter_name not in FILTER_NAMES:
                        errors.append(
                            TemplateError(
                                line=line_num,
                                column=match.start(),
                                message=f"Unknown filter: {filter_name} (value renders unchanged)",
                                code="unknown_filter",
                            )
                        )

                parts = expr.split(".")
                if len(parts) >= 2:
                    source = parts[0].lower()
                    if source not in available_sources:
                        errors.append(
                            TemplateError(
                                line=line_num,
                                column=match.start(),
                                message=f"Unknown source: {source}",
                                code="unknown_source",
                            )
                        )
                    else:
                        unknown_field = self._unknown_field(source, parts[1:], known_fields)
                        if unknown_field:
                            errors.append(
                                TemplateError(
                                    line=line_num,
                                    column=match.start(),
                                    message=f"Unknown field: {source}.{unknown_field} (renders as ???)",
                                    code="unknown_field",
                                )
                            )

            # Validate inline formulas ({{= ... }}). This surfaces parse
            # errors, unknown function names, unknown variable sources,
            # and obvious arity mistakes at edit time so users don't have
            # to wait for a render to discover problems.
            #
            # Each formula is also evaluated as the board renders it: a value
            # the board draws as an error (``#DIV/0``, ``#VALUE``) is a
            # problem even when the formula is well formed, and a static
            # finding the formula itself handles (``IFERROR(nope.x, "…")``
            # renders its fallback) is not.
            for start, _end, body in find_formulas(line):
                if not body:
                    continue
                issues = validate_expression(body, known_sources=available_sources)
                outcome = evaluate_detailed(body, formula_context)
                if issues and outcome.error is None:
                    continue
                for issue in issues:
                    errors.append(
                        TemplateError(
                            line=line_num,
                            column=start,
                            message=f"Formula {issue.code}: {issue.message}",
                            code="formula",
                        )
                    )
                # A ``#REF`` from a known source is missing data right now (a
                # data state the Data tab reports), not a template problem.
                if not issues and outcome.error not in (None, "#REF"):
                    reason = outcome.message or f"the board shows {outcome.error} here"
                    errors.append(
                        TemplateError(
                            line=line_num,
                            column=start,
                            message=f"Formula {outcome.error}: {reason}",
                            code="formula",
                        )
                    )

        if rows is not None:
            errors.extend(
                self._wraps_past_board(
                    lines,
                    rows=rows,
                    cols=cols,
                    line_metadata=line_metadata,
                    extended_markup=extended_markup,
                    context=context,
                )
            )
        return errors

    def _wraps_past_board(
        self,
        lines: list[str],
        *,
        rows: int,
        cols: int,
        line_metadata: list[Any] | None,
        extended_markup: bool,
        context: dict[str, Any] | None,
    ) -> list[TemplateError]:
        """A line that wraps (or spills) past the board's last row: ``beyond_board``;
        a wrap a non-blank line below stops short: ``wrap_stopped``.

        Render keeps the rows that fit and drops the rest (its H5 report says
        ``board_end``), so the board loses that text even though no template
        line is past the board (W-1). Measured by the render itself at
        ``rows`` x ``cols``, so the problem is exactly what the board drops.
        """
        shown = lines[:rows]
        if not any(
            _metadata_wraps(line_metadata, i) or "wrap" in line or "{{=" in line for i, line in enumerate(shown)
        ):
            return []
        try:
            dims = resolve_dimensions("panel", grid_rows=rows, grid_cols=cols)
        except ValueError:
            return []
        if (dims.rows, dims.cols) != (rows, cols):
            return []
        report = RenderReport()
        if context is None:
            # Data only matters when a shown line reads some: plain text fetches nothing.
            joined = "\n".join(shown)
            context = self._formula_validation_context(joined) if "{{" in joined else {}
        self.render_lines(
            shown,
            context,
            list(line_metadata) if line_metadata else None,
            "panel",
            grid_rows=rows,
            grid_cols=cols,
            extended_markup=extended_markup,
            report=report,
        )
        errors = []
        for entry in report.lines or []:
            if entry.clip not in ("board_end", "stopped_by_line") or entry.rows_wanted <= entry.rows_shown:
                continue
            lost = entry.rows_wanted - entry.rows_shown
            noun = "row" if lost == 1 else "rows"
            wraps = _metadata_wraps(line_metadata, entry.line - 1) or "wrap" in shown[entry.line - 1]
            if entry.clip == "stopped_by_line":
                # A line typed below a wrap that fit stops it there (FABLE-2659):
                # the board drops the tail just the same, so it is the same harm.
                # A list that spills until a footer stops it is laid out that way
                # on purpose, so only a wrap is reported.
                if not wraps:
                    continue
                errors.append(
                    TemplateError(
                        line=entry.line,
                        column=0,
                        message=f"Line {entry.line} wraps into line {entry.clip_line} · {lost} {noun} won't show",
                        code="wrap_stopped",
                    )
                )
                continue
            verb = "wraps" if wraps else "runs"
            errors.append(
                TemplateError(
                    line=entry.line,
                    column=0,
                    message=f"Line {entry.line} {verb} past the board's {rows} rows · {lost} {noun} won't show",
                    code="beyond_board",
                )
            )
        return errors

    def _formula_validation_context(self, template: str) -> dict[str, Any]:
        """The context a render of *template* evaluates its formulas against.

        Built as :meth:`render` builds it (demand-driven fetch, pinned clock).
        A failed fetch validates against no data rather than failing.
        """
        try:
            context = self._build_context(plugin_ids=extract_template_plugin_ids(template))
            if not isinstance(context, dict):
                context = {}
        except Exception:
            logger.debug("Template context unavailable for formula validation", exc_info=True)
            context = {}
        return ensure_render_clock(context)

    @staticmethod
    def _filter_names_in(body: str) -> list[str]:
        """The filter names used by one ``{{...}}`` body, lowercased."""
        if "|" not in body:
            return []
        return [segment.strip().split(":", 1)[0].lower() for segment in body.split("|")[1:] if segment.strip()]

    def _known_fields(self) -> dict[str, set[str]]:
        """``{plugin_id: {declared field names}}`` for field validation.

        Built from the same catalog the editor autocompletes on, so a field the
        picker offers can never be flagged as unknown.
        """
        try:
            catalog = self.get_available_variables()
            return {source.lower(): {name.lower() for name in names} for source, names in catalog.items()}
        except Exception:
            # No catalog means no field validation — never a failed validate.
            logger.debug("Variable catalog unavailable for validation", exc_info=True)
            return {}

    def _unknown_field(self, source: str, path: list[str], known_fields: dict[str, set[str]]) -> str | None:
        """The field name to report as unknown, or ``None`` when it looks fine.

        Deliberately conservative — it only judges the FIRST path segment, so a
        deep path into a declared array (``forecast.0.high``) or a dynamic
        sub-array key is never flagged. It exists to catch the plain typo
        (``weather.temperatur``) that used to validate clean and render ``???``.

        Returns ``None`` without judging when:

        * the plugin declares no variables at all — an ``auto_discover`` plugin
          whose discovery fetch failed has an empty catalog, and guessing there
          would flag every field it exposes;
        * the source is ``home_assistant``, whose paths are entity ids resolved
          at render time rather than declared names.
        """
        if not path:
            return None
        base_source = source.split(":", 1)[0]
        if base_source == "home_assistant":
            return None

        fields = known_fields.get(source) or known_fields.get(base_source)
        if not fields:
            return None

        first = path[0].lower()
        candidates = {first}
        if first.endswith("_color"):
            candidates.add(first[: -len("_color")])
        if candidates & fields:
            return None
        # An array's documented pattern is stored as ``name.*.field``.
        if any(name.split(".", 1)[0] in candidates for name in fields):
            return None
        return path[0]

    def get_all_known_sources(self) -> set:
        """Get all known plugin IDs (for validation).

        Includes all plugins, not just enabled ones, so templates
        can be validated even if not all plugins are enabled.

        Public because routers validate payloads against it — reaching into
        another object's ``_private`` members from a route is exactly what
        ``docs/internal/reference/API_CONVENTIONS.md`` bans.
        """
        if not self._plugin_registry:
            return set()
        return set(self._plugin_registry.plugins.keys())

    def _calculate_max_line_length(
        self,
        line: str,
        cols: int = 22,
        *,
        extended_markup: bool = SPLIT_FLAP_EXTENDED_MARKUP,
        context: dict[str, Any] | None = None,
    ) -> int:
        """Calculate maximum possible rendered length of a template line.

        Considers:
        - Static text (counted as-is)
        - Variables (replaced with their max character length)
        - Color markers (not counted - they become tiles)
        - |wrap filter (returns cols since it handles overflow)

        Args:
            line: Template line to analyze
            cols: Board column width. Defaults to 22 (flagship).
            extended_markup: Count drawn tiles under the extended grammar:
                ``{{red:HOT}}`` is 3, ``{{icon:sun}}`` and ``{sun}`` are 1,
                ``{heart}`` is 1 (♥), a variable inside a span its max length.
            context: The data a ``{{= … }}`` formula is evaluated against; the
                formula counts as the value it renders to.

        Returns:
            Maximum possible character count after rendering
        """
        # If line has |wrap, it handles overflow automatically
        if "|wrap}}" in line or "|wrap|" in line:
            return cols  # Wrap ensures lines don't overflow

        # A row-emitting formula (FOREACH) returns newline-joined rows that
        # render_lines spreads down the board, so its width is per row, not the
        # sum. Measuring it as one line reported every such template as too
        # long.
        if any("FOREACH(" in body.upper() for _start, _end, body in find_formulas(line)):
            return cols

        # A formula has no declared max length: it is measured by the value it
        # renders to against *context*, as Inspect measures it (BB-B-1). It
        # used to count as the whole board, so any formula beside other text
        # was reported "cut off".
        if find_formulas(line):
            line = render_expressions(line, ensure_render_clock(context or {}))

        # Start with the line
        result = line
        # Plain text (no span, block or icon head, no authoring form and no
        # shortcut) is measured exactly as before the split-flap flip.
        extended_markup = extended_markup and (
            needs_extended_markup(line, True)
            or EXTENDED_HEAD_PATTERN.search(line) is not None
            or _SHORTCUT_OUTSIDE_VARIABLE.search(line) is not None
        )

        if extended_markup:
            # Authoring forms to the single-brace markup render() produces,
            # keeping each body's variables for the max-length pass below;
            # named tiles to codes so VAR_PATTERN cannot read them.
            def body_of(body: str, depth: int) -> str:
                return self._rewrite_extended(body, body_of, depth)

            result = self._normalize_colors(self._rewrite_extended(result, body_of))
        else:
            # Colour tiles as render() writes them: the rich editor's {{red}} and
            # {{63}} become {63}, then each marker is one tile in the count
            # below, as the render report measures the drawn row (BB-E-2).
            result = self._normalize_colors(result)

            # Replace symbols with their character equivalent (usually 1-2 chars)
            for symbol, char in SYMBOL_CHARS.items():
                result = re.sub(rf"\{{{symbol}\}}", char, result, flags=re.IGNORECASE)

        # Get max lengths from appropriate source
        max_lengths = self._get_max_lengths_for_validation()

        def replace_with_max_length(match):
            expr = match.group(1).strip()
            # Remove filters for lookup
            var_part = expr.split("|")[0].strip().lower()
            # A fill takes only the room the rest of the row leaves (BB-E-30):
            # it adds no width of its own. It used to fall through to the
            # no-declared-length default, a whole board, so any line with a
            # fill beside other text read as too long.
            if var_part == "fill_space" or var_part.startswith(("filled:", "fill_space_repeat:")):
                return ""

            # Check for color rules (adds 2 chars: color tile + space)
            color_prefix_len = 0
            parts = var_part.split(".")
            if len(parts) >= 2:
                plugin_id = parts[0]
                field = parts[1]
                # Check if plugin has color rules for this field
                try:
                    base_plugin_id = plugin_id.split(":", 1)[0]
                    rules = self._get_configured_color_rules(plugin_id, base_plugin_id, field)
                    if rules:
                        color_prefix_len = 2  # Color tile + space
                except Exception:
                    logger.debug("Error getting color rules for variable %s", var_part, exc_info=True)
            max_len = max_lengths.get(var_part)
            if max_len is None:
                max_len = 1 if self._renders_as_color_tile(parts) else cols
            return "X" * (max_len + color_prefix_len)

        # A kept ninth-level form is literal text, measured as written.
        result = _unprotect(VAR_PATTERN.sub(replace_with_max_length, result))

        if extended_markup:
            # Shortcuts become what the board draws ({sun} -> one icon tile,
            # {heart} -> ♥), then the line is measured in drawn tiles.
            return markup_count_tiles(self._render_symbols(result, extended_markup=True))
        return self._count_tiles(result, extended_markup=False)

    @staticmethod
    def _renders_as_color_tile(parts: list[str]) -> bool:
        """Whether ``_get_variable_value`` resolves this path to a color tile (or nothing).

        It treats ``source.<field>_color`` as a color lookup, except for Home
        Assistant entity paths (``home_assistant.light_x.rgb_color``), which
        return the raw attribute value.
        """
        if len(parts) < 2 or not parts[1].endswith("_color"):
            return False
        return not (parts[0] == "home_assistant" and len(parts) >= 3)

    def _get_max_lengths_for_validation(self) -> dict[str, int]:
        """Get max lengths for template validation.

        Returns all max lengths from all plugins (not just enabled ones) so
        templates can be fully validated.
        """
        if not self._plugin_registry:
            return {}

        max_lengths: dict[str, int] = {}
        # list() snapshots atomically, so a concurrent plugin install can't
        # mutate the manifests dict mid-iteration (#1828).
        for plugin_id, manifest in list(self._plugin_registry._manifests.items()):
            for var_name, max_len in manifest.max_lengths.items():
                full_name = f"{plugin_id}.{var_name}"
                max_lengths[full_name] = max_len
        return max_lengths

    def get_variable_max_lengths(self) -> dict[str, int]:
        """Get the max character lengths for all variables from enabled plugins.

        Returns:
            Dict mapping variable names to max lengths
        """
        if not self._plugin_registry:
            return {}
        return self._plugin_registry.get_all_max_lengths()

    def strip_formatting(self, text: str) -> str:
        """Remove all template formatting markers from text.

        Useful for getting plain text length or display.
        """
        # Remove variables that weren't resolved
        result = re.sub(r"\{\{[^}]*\}\}", "", text)
        # Remove color markers
        return re.sub(r"\{[^}]*\}", "", result)


# Singleton instance
_template_engine: TemplateEngine | None = None


def get_template_engine() -> TemplateEngine:
    """Get or create the template engine singleton."""
    global _template_engine
    if _template_engine is None:
        _template_engine = TemplateEngine()
    return _template_engine


def reset_template_engine() -> None:
    """Reset the template engine singleton to force reinitialization.

    This should be called when configuration changes to ensure
    the template engine picks up updated settings.
    """
    if _template_engine is not None:
        _template_engine.reset_cache()
    logger.info("Template engine reset")
