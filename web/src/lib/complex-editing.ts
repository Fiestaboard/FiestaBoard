/**
 * Complex editing (web slice 2.9, Figma 04b): the pure model behind the big
 * board editor's row bands, truncation map and ruler, and the note array's
 * seams. Everything here is derived from what the editor already holds (the
 * template lines and their per-line metadata, the rendered preview rows and
 * the hub's real-width validation, H4) — it never changes the page model.
 */
import type { ColumnRulerMark } from "@fiestaboard/ui";

import type { TemplateValidationAtResponse } from "@/lib/api/template-validation";

/** The desktop preview pane (740 wide, 720 inside) fits 44 Tile sm columns (04b `126:149604`). */
export const BIG_BOARD_MAX_FIT_COLUMNS = 44;
/** More rows than a Den TV (29×12) makes the template a big board too. */
export const BIG_BOARD_MAX_ROWS = 12;
/** One Note is 15 columns × 3 rows. */
export const NOTE_COLUMNS = 15;

const BAND_LABEL_MAX = 12;

export interface BoardSize {
  rows: number;
  cols: number;
}

/** A board the desktop editor opens with the 04b tools: ruler, minimap, truncation map, row bands. */
export function isBigBoard({ rows, cols }: BoardSize): boolean {
  return cols > BIG_BOARD_MAX_FIT_COLUMNS || rows > BIG_BOARD_MAX_ROWS;
}

export interface RowBandModel {
  id: string;
  /** One-based, inclusive. */
  start: number;
  end: number;
  /** The band's part name, shortened for the gutter, or null when it has none. */
  label: string | null;
  /** The part name in full (the gutter's tooltip), or null. */
  name: string | null;
}

const TEMPLATE_PART = /\{\{\s*(=)?([\s\S]*?)\}\}|\{([^{}]*)\}/g;

/**
 * The name of one `{{…}}` / `{…}` part when it is a data part (W-10): a
 * variable's integration (`weather`), a formula's first integration or else
 * its first function (`FOREACH`, or "" for a formula with neither). Colour
 * tiles, character codes, spacing and wrapped text are not data parts (null).
 */
function partName(formula: boolean, body: string): string | null {
  const text = body.trim();
  if (formula) {
    const root = /\b([a-z_][a-z0-9_]*)(?::[\w-]+)?\.[a-z0-9_]/.exec(text);
    if (root) return root[1];
    const fn = /\b([A-Z][A-Z0-9_]*)\s*\(/.exec(text);
    return fn ? fn[1] : "";
  }
  if (/^fill_space/.test(text)) return null;
  // A variable keeps its name through any filter (`{{news.headline|wrap}}`).
  const root = /^([a-z_][a-z0-9_]*)(?::[\w-]+)?\./.exec(text);
  if (root) return root[1];
  // `{{SOME TEXT|wrap}}` is wrapped text, not data; a colour tile or a
  // character code is what the row shows, not data either (FABLE-WALK-4 Y-4:
  // Frame Art's border got a "blue · Rows 1–14" band).
  return null;
}

/** Line numbers in the template card's gutter (07c 445:69216). */
export const GUTTER_NUMBERS = 20;
/** Line numbers plus a band rail and its label, while the text column has room. */
export const GUTTER_WIDE = 96;
/** Line numbers plus a 12 px band rail whose label shows on hover. */
export const GUTTER_RAIL = GUTTER_NUMBERS + 12;
/**
 * A labelled band's room around its name: the lane's 4 px inset and the kit
 * RowBand's 16 px bracket side and 8 px right edge (`left-4 right-2`).
 */
export const BAND_LABEL_CHROME = 28;
/** The space between the gutter and the text. */
export const GUTTER_GAP = 8;
/** The narrowest cell a template character gets. */
export const MIN_CELL_PITCH = 10;
const MAX_CELL_PITCH = 22;
/** Up to a Flagship's width the template keeps the text's own spacing. */
const GRID_MIN_COLUMNS = 23;

export interface TemplateGrid {
  /** One template character's cell, px; null keeps the text's own spacing. */
  pitch: number | null;
  /** A colour tile's width, px (pitch − 2); null when there is no grid. */
  tile: number | null;
  /** How the data bands sit in the gutter: labelled, a rail, or none. */
  lane: "wide" | "rail" | "none";
  /** The gutter's width, px, before the gap to the text. */
  gutter: number;
}

/**
 * How the template card lays a board out (FABLE-WALK-4 Y-4, 07c 445:69216 at
 * 1440, 445:72720 at 1024): on a board wider than 22 columns every character
 * takes one cell, pitch = floor(text column ÷ columns) clamped to 10–22 px and
 * a tile pitch − 2, so column 34 in the template is column 34 on the board and
 * a row of tiles never soft-wraps. The gutter lives inside the card: 20 px of
 * line numbers, 96 px with band labels while the text column still holds
 * columns × 10 px, otherwise a 12 px rail. The labelled lane grows past
 * 96 px to hold its longest label whole.
 */
export function templateGrid({
  width,
  cols,
  bands,
  labelWidth = 0,
}: {
  width: number;
  cols: number;
  bands: boolean;
  /** The longest band label's width, px: the labelled lane is as wide as it (FABLE-WALK-6 F6-8). */
  labelWidth?: number;
}): TemplateGrid {
  const text = (gutter: number) => width - gutter - GUTTER_GAP;
  const wide = Math.max(GUTTER_WIDE, Math.ceil(GUTTER_NUMBERS + BAND_LABEL_CHROME + labelWidth));
  const lane = !bands ? "none" : width > 0 && text(wide) >= cols * MIN_CELL_PITCH ? "wide" : "rail";
  const gutter = lane === "wide" ? wide : lane === "rail" ? GUTTER_RAIL : GUTTER_NUMBERS;
  if (width <= 0 || cols < GRID_MIN_COLUMNS) return { pitch: null, tile: null, lane, gutter };
  const pitch = Math.min(MAX_CELL_PITCH, Math.max(MIN_CELL_PITCH, Math.floor(text(gutter) / cols)));
  return { pitch, tile: pitch - 2, lane, gutter };
}

/** The first data part's name in these rows: "" for an unnamed one, null when they hold none. */
export function bandPartName(lines: readonly string[]): string | null {
  let unnamed = false;
  for (const line of lines) {
    for (const match of line.matchAll(TEMPLATE_PART)) {
      const name = match[3] !== undefined ? partName(false, match[3]) : partName(match[1] === "=", match[2]);
      if (name) return name;
      if (name === "") unnamed = true;
    }
  }
  return unnamed ? "" : null;
}

/**
 * Bands come from the runs of non-blank rows the board shows; blank rows
 * separate them. Only runs with a data part (a variable or a formula) get a
 * band, named for that part (W-10, 184:159319 draws data bands): a band over
 * plain text only repeated the row beside it.
 */
export function deriveRowBands(lines: readonly string[], rows: number): RowBandModel[] {
  const bands: RowBandModel[] = [];
  let start = -1;
  const limit = Math.min(lines.length, rows);
  for (let i = 0; i <= limit; i++) {
    const filled = i < limit && lines[i].trim().length > 0;
    if (filled && start < 0) start = i;
    if (!filled && start >= 0) {
      const name = bandPartName(lines.slice(start, i));
      if (name !== null) {
        const label = name ? (name.length > BAND_LABEL_MAX ? `${name.slice(0, BAND_LABEL_MAX)}…` : name) : null;
        // X-5: the band is exactly the rows its parts are on (as the Explorer
        // says), not the run: a plain-text row above or below is not the band's.
        const partRows = range(start, i).filter((row) => bandPartName([lines[row]]) !== null);
        const first = partRows[0] + 1;
        const last = partRows[partRows.length - 1] + 1;
        bands.push({ id: `band-${first}-${last}`, start: first, end: last, label, name: name || null });
      }
      start = -1;
    }
  }
  return bands;
}

/** The editor's per-line state that moves with a row. */
export interface TemplateRowsState<A = string> {
  lines: string[];
  alignments: A[];
  wraps: boolean[];
}

function reorder<A>(state: TemplateRowsState<A>, order: number[]): TemplateRowsState<A> {
  return {
    lines: order.map((i) => state.lines[i] ?? ""),
    alignments: order.map((i) => state.alignments[i] ?? state.alignments[0]),
    wraps: order.map((i) => state.wraps[i] ?? false),
  };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);
}

/**
 * Swap a band with its neighbouring band; the rows between them (blank, or
 * plain text with no band of its own, W-10) stay where they are. Null when it
 * cannot move.
 */
export function moveBand<A>(
  state: TemplateRowsState<A>,
  bands: readonly RowBandModel[],
  id: string,
  direction: "up" | "down",
): TemplateRowsState<A> | null {
  const index = bands.findIndex((b) => b.id === id);
  if (index < 0) return null;
  const other = direction === "up" ? index - 1 : index + 1;
  if (other < 0 || other >= bands.length) return null;
  const [first, second] = direction === "up" ? [bands[other], bands[index]] : [bands[index], bands[other]];
  const order = [
    ...range(0, first.start - 1),
    ...range(second.start - 1, second.end),
    ...range(first.end, second.start - 1),
    ...range(first.start - 1, first.end),
    ...range(second.end, state.lines.length),
  ];
  return reorder(state, order);
}

/**
 * Insert a copy of a band (and one blank separator row) right after it. The
 * board keeps its row count, so the copy only fits when that many blank rows
 * trail the template; null otherwise.
 */
export function duplicateBand<A>(
  state: TemplateRowsState<A>,
  bands: readonly RowBandModel[],
  id: string,
  rows: number,
): TemplateRowsState<A> | null {
  const band = bands.find((b) => b.id === id);
  if (!band) return null;
  const size = band.end - band.start + 1;
  const n = Math.max(rows, state.lines.length);
  let trailing = 0;
  for (let i = n - 1; i >= 0 && !(state.lines[i] ?? "").trim(); i--) trailing++;
  if (trailing < size + 1) return null;
  // A blank separator, then the copy; the blank rows it displaces fall off the end.
  const order = [...range(0, band.end), n - 1, ...range(band.start - 1, band.end), ...range(band.end, n)].slice(0, n);
  return reorder(state, order);
}

/** One template line the hub measured past the board's real width (H4). */
export interface LineOverflow {
  /** One-based template line. */
  line: number;
  /** Columns the line needs with its variables at their longest. */
  columns: number;
  maxColumns: number;
  cut: number;
  /**
   * The line's tiles the board shows before its edge, when that is not
   * `maxColumns`: a flow canvas takes cells from the row (LED-A). The cut
   * text the card quotes starts after them.
   */
  shown?: number;
}

/** The validator's `line_too_long` verdicts, each with the length it measured. */
export function lineOverflows(response: TemplateValidationAtResponse | undefined, cols: number): LineOverflow[] {
  if (!response) return [];
  const width = response.cols ?? cols;
  return response.errors.flatMap((error) =>
    error.code === "line_too_long" && typeof error.max_length === "number" && error.max_length > width
      ? [{ line: error.line, columns: error.max_length, maxColumns: width, cut: error.max_length - width }]
      : [],
  );
}

/**
 * A line the hub measured past the board's width only at its variables'
 * longest (`max_length`), while today it fits (FABLE-WALK-5 Z-1, 07c
 * 459:75918): an amber "Fits now · can grow" row, never the red card.
 */
export interface GrowingLine {
  /** One-based template line. */
  line: number;
  /** Columns the line measures today, in the preview mode in use. */
  now: number;
  maxColumns: number;
  /** Columns it can run to with its variables at their longest. */
  longest: number;
  /** Columns the board would cut at that longest. */
  cut: number;
}

/** H5's line report, as much as the overflow split reads (`LineDiagnostic`). */
export interface MeasuredLine {
  line: number;
  /** The widest row the line showed, in drawn tiles, before the board cut it. */
  widest: number;
  /** Rows the line wanted and the rows the board showed (a wrap stopped short shows fewer). */
  rows_wanted?: number;
  rows_shown?: number;
  /** What the rows that did not land would show. */
  hidden?: readonly string[];
}

/** The text after a line's last `{{…}}` part: what the board draws at its end. */
function literalTail(text: string): string {
  const close = text.lastIndexOf("}}");
  return close < 0 ? text : text.slice(close + 2);
}

/**
 * The columns each template line measures today (Z-1): H5's `widest` where
 * the render reported the line; else the preview row's drawn width while it
 * ends short of the board's last column and with the line's own last words.
 * Undefined when only the hub's longest is known (a full row may be cut).
 */
export function measuredNowWidth(
  lines: readonly string[],
  previewRows: readonly string[] | null | undefined,
  lineReports: readonly MeasuredLine[] | null | undefined,
  cols: number,
): (line: number) => number | undefined {
  const reported = new Map((lineReports ?? []).map((report) => [report.line, report.widest] as const));
  return (line) => {
    const widest = reported.get(line);
    if (widest !== undefined) return widest;
    const row = previewRows?.[line - 1];
    if (row === undefined) return undefined;
    const drawn = textTiles(row.trim());
    if (drawn.length >= cols) return undefined;
    // A row cut where the board's last column is a space would end short too:
    // it fits only if it ends with the line's own last words. A line that ends
    // in a value has no words of its own to check: only H5 can say (FABLE-2687 M1).
    const tail = lineTiles(literalTail(lines[line - 1] ?? ""))
      .join("")
      .trim()
      .toUpperCase();
    if (!tail || !drawn.join("").toUpperCase().endsWith(tail)) return undefined;
    return drawn.length;
  };
}

/**
 * The hub's `line_too_long` verdicts split by what the line measures today
 * (Z-1): cut now (the red card, the cut marker and its badge), or fits now and
 * can grow (the amber row). A line measured today keeps the measured numbers.
 */
export function splitOverflows(
  overflows: readonly LineOverflow[],
  now: (line: number) => number | undefined,
  /**
   * The board's rows: a line past the last one never shows, so it is neither
   * cut at the width nor "fits now"; the past-the-last-row card owns it
   * (FABLE-WALK-6 F6-2).
   */
  rows: number = Infinity,
): { cut: LineOverflow[]; grow: GrowingLine[] } {
  const cut: LineOverflow[] = [];
  const grow: GrowingLine[] = [];
  for (const overflow of overflows) {
    if (overflow.line > rows) continue;
    const width = now(overflow.line);
    if (width === undefined) cut.push(overflow);
    else if (width <= overflow.maxColumns)
      grow.push({
        line: overflow.line,
        now: width,
        maxColumns: overflow.maxColumns,
        longest: overflow.columns,
        cut: overflow.cut,
      });
    else cut.push({ ...overflow, columns: width, cut: width - overflow.maxColumns });
  }
  return { cut, grow };
}

/**
 * The variable on a line that can run longest (Z-1's "Event name can run to
 * 22 characters"): its field as words and its `max_length`; null when no
 * variable on the line has one.
 */
export function longestVariable(
  text: string,
  maxLengths: Readonly<Record<string, number>> | null | undefined,
): { name: string; maxLength: number } | null {
  let found: { name: string; maxLength: number } | null = null;
  for (const match of text.matchAll(/\{\{\s*([a-z_][a-z0-9_]*)(?::[\w-]+)?\.([a-z0-9_]+)/g)) {
    const maxLength = maxLengths?.[`${match[1]}.${match[2]}`];
    if (typeof maxLength !== "number" || (found && found.maxLength >= maxLength)) continue;
    const words = match[2].replace(/_/g, " ").trim();
    found = { name: words.charAt(0).toUpperCase() + words.slice(1), maxLength };
  }
  return found;
}

/**
 * A line the hub says loses rows on the board, in the hub's words: past the last
 * row (`beyond_board`, W-1), or a wrap a line below stops short (`wrap_stopped`,
 * FABLE-2659).
 */
export interface RowsPastBoard {
  /** One-based template line. */
  line: number;
  message: string;
  kind: "beyond_board" | "wrap_stopped";
}

/** The validator's verdicts on rows the board drops: past the last row, or a wrap stopped by a line below. */
export function rowsPastBoard(response: TemplateValidationAtResponse | undefined): RowsPastBoard[] {
  if (!response) return [];
  return response.errors.flatMap((error) =>
    error.code === "beyond_board" || error.code === "wrap_stopped"
      ? [{ line: error.line, message: error.message, kind: error.code }]
      : [],
  );
}

/** A `{red}` / `{63}` colour or character tile is one column; a closing `{/…}` is none. */
const TILE_MARKUP = /\{\/[^{}]*\}|\{[^{}]*\}/g;

/** One entry per board column of plain template text: the template characters that draw it. */
function textTiles(text: string): string[] {
  const tiles: string[] = [];
  let at = 0;
  for (const match of text.matchAll(TILE_MARKUP)) {
    for (const char of text.slice(at, match.index)) tiles.push(char);
    if (!match[0].startsWith("{/")) tiles.push(match[0]);
    else if (tiles.length) tiles[tiles.length - 1] += match[0];
    at = (match.index ?? 0) + match[0].length;
  }
  for (const char of text.slice(at)) tiles.push(char);
  return tiles;
}

/** A line whose length the client cannot know: its variables and formulas render on the hub. */
function hasDataParts(text: string): boolean {
  return text.includes("{{");
}

/**
 * The rows a line of plain text takes when it wraps at `cols`, word by word
 * as the hub's `_word_wrap` does (a colour tile is one column).
 */
export function wrapRowCount(text: string, cols: number): number {
  const width = Math.max(1, cols);
  const words = text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => textTiles(word).length);
  let rows = 1;
  let current = -1;
  for (const word of words) {
    const length = Math.min(word, width);
    if (current < 0) current = length;
    else if (current + 1 + length <= width) current += 1 + length;
    else {
      rows++;
      current = length;
    }
  }
  return rows;
}

/**
 * Where a line of board tiles starts each board row after the first when it
 * wraps at `cols`, word by word as the hub's `_word_wrap` does (FABLE-WALK-4
 * Y-7): the index of the first tile of each moved word.
 */
export function boardBreaks(tiles: readonly string[], cols: number): number[] {
  const width = Math.max(1, cols);
  const breaks: number[] = [];
  let current = -1;
  for (let i = 0; i < tiles.length;) {
    if (tiles[i] === " ") {
      i++;
      continue;
    }
    let end = i;
    while (end < tiles.length && tiles[end] !== " ") end++;
    const length = Math.min(end - i, width);
    if (current < 0) current = length;
    else if (current + 1 + length <= width) current += 1 + length;
    else {
      breaks.push(i);
      current = length;
    }
    i = end;
  }
  return breaks;
}

/** The tiles of a line of plain text and colour tiles (one per board column). */
export function lineTiles(text: string): string[] {
  return textTiles(text.trimEnd());
}

/** How the template draws wrapped lines as their board rows (Y-7, 07c 451:73581). */
export interface WrapRows {
  /** Board rows a wrapped line takes, by 0-based line. */
  rows: Record<number, number>;
  /** 0-based blank lines a line above flows into: drawn as its rows, not numbered. */
  continuation: number[];
  /** Of those, the ones the wrapped line's own text fills (plain text): drawn at no height. */
  collapsed: number[];
  /** A variable line's rest, read-only, by the 0-based blank line it shows on (from the preview). */
  values: Record<number, string>;
  /**
   * Where the board breaks a variable line inside its own text (FABLE-2685
   * M2): for each continuation row, the number of the line's characters from
   * its end where that row starts. Its blank lines are collapsed like plain text's.
   */
  breaks: Record<number, number[]>;
}

/**
 * Where each continuation row starts in a variable line's own text after its
 * last data part, matched from the end: characters from the line's end, or
 * null when a row does not start in that text (the break falls inside a value).
 */
function sourceBreaks(text: string, rows: readonly string[]): number[] | null {
  const close = text.lastIndexOf("}}");
  const tailStart = close < 0 ? 0 : close + 2;
  if (text.slice(tailStart).includes("{")) return null;
  let end = text.trimEnd().length;
  const starts: number[] = [];
  for (let k = rows.length - 1; k >= 0; k--) {
    const row = rows[k];
    const at = end - row.length;
    if (at < tailStart || text.slice(at, end) !== row) return null;
    // A row starts at a word: after a space, or right after the data part.
    if (at > tailStart && text[at - 1] !== " ") return null;
    starts.unshift(text.length - at);
    end = text.slice(0, at).trimEnd().length;
  }
  return starts;
}

/**
 * The board rows each wrapping line takes in the template. A plain-text line
 * is broken where the board breaks it (boardBreaks), its continuation rows
 * being the blank lines under it it flows into. A line with variables or a
 * formula draws the preview's text in those blank rows, when the preview has
 * rendered them; without a preview it is drawn as it is.
 */
/**
 * The value a `{{…}}` part shows today (its body, as written between the
 * braces), or undefined when the editor has not seen it rendered.
 */
export type PartValue = (body: string) => string | undefined;

interface LineCell {
  /** What the board draws for it, upper-cased; null when unknown (a part with no value, a tile code). */
  text: string | null;
  space: boolean;
  part: boolean;
}

/** A line as the editor's cells: a character or tile each, a `{{…}}` part as one cell with its value. */
function lineCells(text: string, valueOf: PartValue): LineCell[] {
  const cells: LineCell[] = [];
  const literal = (segment: string) => {
    for (const tile of textTiles(segment)) {
      cells.push({ text: tile.startsWith("{") ? null : tile.toUpperCase(), space: tile === " ", part: false });
    }
  };
  let at = 0;
  for (const match of text.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    literal(text.slice(at, match.index));
    const value = valueOf(match[1]);
    cells.push({ text: value === undefined ? null : value.toUpperCase(), space: false, part: true });
    at = (match.index ?? 0) + match[0].length;
  }
  literal(text.slice(at));
  return cells;
}

/**
 * Where each continuation row starts when the board breaks a variable line at
 * a part's edge or before it (FABLE-2687 M4: `NOW LAST DAY OF SCHOOL` /
 * `2026`): matched from the end against the parts' values, in cells from the
 * line's end (a part is one cell, as the editor counts it). Null when a row
 * does not start at a cell edge after a space or a part, or a value is unknown.
 */
function partBreaks(text: string, rows: readonly string[], valueOf: PartValue): number[] | null {
  const cells = lineCells(text, valueOf);
  let end = cells.length;
  while (end > 0 && cells[end - 1].space) end--;
  const starts: number[] = [];
  for (let k = rows.length - 1; k >= 0; k--) {
    const row = rows[k].toUpperCase();
    let drawn = "";
    let start = -1;
    for (let s = end - 1; s > 0; s--) {
      const cell = cells[s];
      if (cell.text === null) return null;
      drawn = cell.text + drawn;
      if (drawn.length > row.length) break;
      const edge = cells[s - 1].space || cells[s - 1].part || cell.part;
      if (drawn === row && edge) {
        start = s;
        break;
      }
    }
    if (start < 0) return null;
    starts.unshift(cells.length - start);
    end = start;
    while (end > 0 && cells[end - 1].space) end--;
  }
  return starts;
}

export function boardWrapRows(
  lines: readonly string[],
  wraps: readonly boolean[],
  cols: number,
  preview?: readonly string[] | null,
  valueOf?: PartValue,
): WrapRows {
  const result: WrapRows = { rows: {}, continuation: [], collapsed: [], values: {}, breaks: {} };
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i] ?? "";
    if (!wraps[i] || isBlank(text)) continue;
    let count = 0;
    if (!hasDataParts(text)) {
      const want = boardBreaks(lineTiles(text), cols).length;
      while (count < want && isBlank(lines[i + 1 + count]) && i + 1 + count < lines.length) count++;
      for (let k = 1; k <= count; k++) result.collapsed.push(i + k);
    } else if (preview) {
      const rest: string[] = [];
      while (i + 1 + count < lines.length && isBlank(lines[i + 1 + count]) && !isBlank(preview[i + 1 + count])) {
        rest.push((preview[i + 1 + count] ?? "").trim());
        count++;
      }
      // The board broke in the line's own text: break the source there, once.
      const breaks =
        count > 0 ? (sourceBreaks(text, rest) ?? (valueOf ? partBreaks(text, rest, valueOf) : null)) : null;
      if (breaks) {
        result.breaks[i] = breaks;
        for (let k = 1; k <= count; k++) result.collapsed.push(i + k);
      } else {
        // The break falls inside a value: draw only that value's rest, read-only.
        rest.forEach((row, k) => (result.values[i + 1 + k] = row));
      }
    }
    if (count === 0) continue;
    result.rows[i] = 1 + count;
    for (let k = 1; k <= count; k++) result.continuation.push(i + k);
    i += count;
  }
  return result;
}

const CUT_QUOTE_MAX = 24;

/**
 * The text the board cuts off a plain-text line, for the H4 card's title
 * (X-1): the characters past the board's width, the last 24 when there are
 * more. Null for a line with variables, whose text is the hub's to render.
 */
export function overflowCutText(text: string, cols: number): string | null {
  if (hasDataParts(text)) return null;
  const tiles = textTiles(text.trimEnd());
  if (tiles.length <= cols) return null;
  const cut = tiles.slice(cols).join("").trim();
  return cut.length > CUT_QUOTE_MAX ? cut.slice(-CUT_QUOTE_MAX).trim() : cut;
}

/** What `Wrap line N` does to the template (X-1): wrap pushes, as in Docs. */
export interface WrapPlan {
  /** One-based template line. */
  line: number;
  /** Rows the line takes once it wraps. */
  rowsNeeded: number;
  /** Blank rows inserted under the line (the same number of blank rows drop elsewhere). */
  insert: number;
  /** The board has the rows: wrapping loses no text. */
  fits: boolean;
  /** Rows the template needs after the wrap (the reason when it does not fit). */
  needsRows: number;
  /** The template lines with text that move, one-based, by how many rows and which way; null when none moves. */
  moved: { from: number; to: number; rows: number; direction: "down" | "up" } | null;
  /**
   * A line with variables or formulas cannot push (its length is the hub's):
   * the one-based line under it that stops it, or null.
   */
  blockedBy: number | null;
}

const isBlank = (line: string | undefined) => (line ?? "").trim() === "";

interface PlannedRows {
  plan: WrapPlan;
  /** Original row index per row after the wrap; -1 for an inserted blank row. */
  order: number[];
}

/**
 * The blank rows other lines' wraps already flow into: under a wrapping line,
 * the rows its text takes (for a line with variables or formulas, every blank
 * row under it, as its length is the hub's). They are neither free for
 * another wrap nor a row to drop (FABLE-2680 M1).
 */
/**
 * The columns the hub measured a line with variables or a formula at (the
 * overflow card's "32 of 22 columns"), by the line's text; undefined when it
 * has none (FABLE-WALK-4 Y-7).
 */
export type MeasuredWidth = ((text: string) => number | undefined) & {
  /**
   * Wrap ahead of growth (Z-1, "Wrap in case it grows"): the width is today's,
   * so nothing moves now, and the toast says the line will wrap when it grows.
   */
  ahead?: boolean;
  /**
   * `Wrap line N again` (Z-5): the board is full, so the wrap takes its rows
   * anyway and pushes the lines below past the last row (wrapAgain).
   */
  again?: boolean;
  /** With `again` on a line with variables: the shown render's report of it. */
  report?: MeasuredLine | null;
};

/** Rows a line takes when it wraps: its text's, or for data parts the measured width's. */
function rowsWhenWrapped(text: string, cols: number, measure?: MeasuredWidth): number | null {
  if (!hasDataParts(text)) return wrapRowCount(text, cols);
  const columns = measure?.(text);
  return columns === undefined ? null : Math.max(1, Math.ceil(columns / Math.max(1, cols)));
}

function takenRows(
  lines: readonly string[],
  wraps: readonly boolean[],
  n: number,
  cols: number,
  except: number,
  measure?: MeasuredWidth,
): Set<number> {
  const taken = new Set<number>();
  for (let j = 0; j < n; j++) {
    if (j === except || !wraps[j] || isBlank(lines[j])) continue;
    const text = lines[j] ?? "";
    const extra = (rowsWhenWrapped(text, cols, measure) ?? n + 1) - 1;
    for (let k = j + 1; k < n && k <= j + extra && isBlank(lines[k]); k++) taken.add(k);
  }
  return taken;
}

function planRows(
  lines: readonly string[],
  wraps: readonly boolean[],
  line: number,
  rows: number,
  cols: number,
  measure?: MeasuredWidth,
): PlannedRows {
  const n = rows;
  const index = line - 1;
  const text = lines[index] ?? "";
  // A line with variables plans from the width the hub measured (Y-7); without
  // one its length is unknown, so it only takes the blank rows below as before
  // (the hub says if it stops short).
  const measured = rowsWhenWrapped(text, cols, measure);
  const data = measured === null;
  const rowsNeeded = measured ?? 1;
  const taken = takenRows(lines, wraps, n, cols, index, measure);
  // Only a truly blank row no other wrap flows into is free: a row with text would be covered.
  let free = 0;
  while (index + 1 + free < n && isBlank(lines[index + 1 + free]) && !taken.has(index + 1 + free)) free++;
  // A line with variables cannot push: text right under it is in the way.
  const blockedBy = data && free === 0 && index + 1 < n && !isBlank(lines[index + 1]) ? index + 2 : null;
  const insert = data ? 0 : Math.max(0, rowsNeeded - 1 - free);
  const keep = (i: number) => (i >= index && i <= index + free) || taken.has(i);
  const removable: number[] = [];
  for (let i = n - 1; i >= 0; i--) if (!keep(i) && isBlank(lines[i])) removable.push(i);
  const needsRows = n - removable.length + insert;
  const fits = blockedBy === null && insert <= removable.length;
  const dropped = new Set(fits ? removable.slice(0, insert) : []);
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!dropped.has(i)) order.push(i);
    if (i === index && fits) for (let k = 0; k < insert; k++) order.push(-1);
  }
  // The lines with text that change rows: pushed down, or pulled up when the
  // only blank rows were above them. Down wins: it is what the reader expects.
  const shifted = (direction: "down" | "up"): WrapPlan["moved"] => {
    let range: WrapPlan["moved"] = null;
    order.forEach((from, to) => {
      if (from < 0 || isBlank(lines[from]) || (direction === "down" ? to <= from : to >= from)) return;
      const rowsBy = Math.abs(to - from);
      range = range
        ? {
            from: Math.min(range.from, from + 1),
            to: Math.max(range.to, from + 1),
            rows: Math.max(range.rows, rowsBy),
            direction,
          }
        : { from: from + 1, to: from + 1, rows: rowsBy, direction };
    });
    return range;
  };
  const moved = fits && insert > 0 ? (shifted("down") ?? shifted("up")) : null;
  return { plan: { line, rowsNeeded, insert, fits, needsRows, moved, blockedBy }, order };
}

/**
 * How `Wrap line N` makes room (X-1): it inserts the blank rows the wrap needs
 * under the line and drops as many blank rows from the bottom of the board
 * up, so every line below is pushed down, never covered. It fits while the
 * board has that many blank rows anywhere (used rows + extra rows ≤ board rows).
 */
export function wrapPlan(
  lines: readonly string[],
  wraps: readonly boolean[],
  line: number,
  rows: number,
  cols: number,
  measure?: MeasuredWidth,
): WrapPlan {
  return planRows(lines, wraps, line, rows, cols, measure).plan;
}

/**
 * Wrap these lines (one-based, as the template stood), top first, each with
 * its own plan on the template the ones above left: the result of `Wrap line
 * N` and `Wrap all that fit` as one change. A line that no longer fits is
 * skipped. Rows past the board stay as they are.
 */
export function applyWrapPlans<A>(
  state: TemplateRowsState<A>,
  lineNumbers: readonly number[],
  rows: number,
  cols: number,
  blankAlignment: A,
  measure?: MeasuredWidth,
): { state: TemplateRowsState<A>; wrapped: number[]; at: number[]; rowsMoved: number } {
  const n = rows;
  const pad = <T>(values: readonly T[], fill: T) => Array.from({ length: n }, (_, i) => values[i] ?? fill);
  let lines = pad(state.lines, "");
  let alignments = pad(state.alignments, blankAlignment);
  let wraps = pad(state.wraps, false);
  // Where each original row is now.
  let at = Array.from({ length: n }, (_, i) => i);
  const wrapped: number[] = [];
  let rowsMoved = 0;
  for (const original of [...lineNumbers].sort((x, y) => x - y)) {
    const index = at[original - 1];
    if (index === undefined || index < 0) continue;
    const { plan, order } = planRows(lines, wraps, index + 1, n, cols, measure);
    if (!plan.fits) continue;
    const remap = new Map(order.map((from, to) => [from, to] as const));
    const target = remap.get(index);
    lines = order.map((from) => (from < 0 ? "" : lines[from]));
    alignments = order.map((from) => (from < 0 ? blankAlignment : alignments[from]));
    wraps = order.map((from, to) => (to === target ? true : from < 0 ? false : wraps[from]));
    at = at.map((now) => (now < 0 ? -1 : (remap.get(now) ?? -1)));
    wrapped.push(original);
    rowsMoved += plan.insert;
  }
  return {
    state: {
      lines: [...lines, ...state.lines.slice(n)],
      alignments: [...alignments, ...state.alignments.slice(n)],
      wraps: [...wraps, ...state.wraps.slice(n)],
    },
    wrapped,
    // Where each wrapped line is now, one-based (a pull up renumbers it).
    at: wrapped.map((original) => at[original - 1] + 1),
    rowsMoved,
  };
}

/**
 * A plain-text wrap the rows under it stop short (Z-5, 464:75980): typed
 * longer on a full board, its last words have no row. What the card says.
 */
export interface WrapCutShort {
  /** One-based template line. */
  line: number;
  /** Rows the line needs, and the rows it has (itself and the blank rows under it). */
  needs: number;
  has: number;
  /** The words the board does not show. */
  hidden: string;
  /** Rows the page needs for the whole wrap. */
  pageNeeds: number;
}

/**
 * Null when the line wraps whole into its rows. A line with variables or a
 * formula is measured by the shown render's line report (FABLE-2687 B: a
 * value that grew past the rows a wrap has); without one, null.
 */
export function wrapCutShort(
  lines: readonly string[],
  wraps: readonly boolean[],
  line: number,
  rows: number,
  cols: number,
  report?: MeasuredLine | null,
): WrapCutShort | null {
  const index = line - 1;
  const text = lines[index] ?? "";
  if (!wraps[index] || isBlank(text)) return null;
  const data = hasDataParts(text);
  if (data && (!report?.rows_wanted || report.rows_shown === undefined || report.rows_shown >= report.rows_wanted))
    return null;
  const tiles = lineTiles(text);
  const breaks = data ? [] : boardBreaks(tiles, cols);
  const needs = data ? (report?.rows_wanted ?? 1) : breaks.length + 1;
  const taken = takenRows(lines, wraps, Math.max(rows, lines.length), cols, index);
  let free = 0;
  while (index + 1 + free < rows && isBlank(lines[index + 1 + free]) && !taken.has(index + 1 + free)) free++;
  const has = data ? Math.min(needs, report?.rows_shown ?? 1) : Math.min(needs, 1 + free);
  if (has >= needs) return null;
  const hidden = data
    ? (report?.hidden ?? []).join(" ").replace(/\s+/g, " ").trim()
    : tiles
        .slice(breaks[has - 1])
        .join("")
        .trim();
  return {
    line,
    needs,
    has,
    // The last words that fit the quote, never a word cut in half.
    hidden: hidden.length > CUT_QUOTE_MAX ? hidden.slice(-CUT_QUOTE_MAX).replace(/^\S*\s+/, "") : hidden,
    pageNeeds: usedLineCount(lines) + needs - has,
  };
}

/**
 * `Wrap line N again` on a full board (Z-5): the line gets every row it
 * needs, taking the blank rows lower down first and then pushing the lines
 * below past the board's last row (the "past the last row" card follows).
 * `pastBoard` lists the one-based lines, as they stood, that leave the board.
 */
export function wrapAgain<A>(
  state: TemplateRowsState<A>,
  line: number,
  rows: number,
  cols: number,
  blankAlignment: A,
  report?: MeasuredLine | null,
): {
  state: TemplateRowsState<A>;
  at: number;
  pastBoard: number[];
  /** Lines with text, one-based as they stood, pushed down but still on the board, and by how many rows. */
  movedDown: { lines: number[]; rows: number };
} | null {
  const short = wrapCutShort(state.lines, state.wraps, line, rows, cols, report);
  if (!short) return null;
  const index = line - 1;
  const n = Math.max(rows, state.lines.length);
  const lines = Array.from({ length: n }, (_, i) => state.lines[i] ?? "");
  const insert = short.needs - short.has;
  const taken = takenRows(lines, state.wraps, n, cols, index);
  const removable: number[] = [];
  for (let i = rows - 1; i > index + short.has - 1; i--) if (isBlank(lines[i]) && !taken.has(i)) removable.push(i);
  const dropped = new Set(removable.slice(0, insert));
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!dropped.has(i)) order.push(i);
    if (i === index + short.has - 1) for (let k = 0; k < insert; k++) order.push(-1);
  }
  const pastBoard = order.flatMap((from, to) =>
    from >= 0 && from < rows && to >= rows && !isBlank(lines[from]) ? [from + 1] : [],
  );
  const movedDown = { lines: [] as number[], rows: 0 };
  order.forEach((from, to) => {
    if (from < 0 || to <= from || to >= rows || isBlank(lines[from])) return;
    movedDown.lines.push(from + 1);
    movedDown.rows = Math.max(movedDown.rows, to - from);
  });
  return {
    state: {
      lines: order.map((from) => (from < 0 ? "" : lines[from])),
      alignments: order.map((from) => (from < 0 ? blankAlignment : (state.alignments[from] ?? blankAlignment))),
      wraps: order.map((from, to) => (to === index ? true : from < 0 ? false : (state.wraps[from] ?? false))),
    },
    at: line,
    pastBoard,
    movedDown,
  };
}

/**
 * Template rows the board will draw something on: up to the last row with
 * content. Blank rows after it (a smaller board's padding) are not lines the
 * board limit applies to (BB-E-18), as the hub's `beyond_board` check counts.
 */
export function usedLineCount(lines: readonly string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() !== "") return i + 1;
  }
  return 0;
}

/** Ruler marks after each Note column of a note array (04b `127:135751`). */
export function noteSeamMarks(notesWide: number, label: string): ColumnRulerMark[] {
  return Array.from({ length: Math.max(0, notesWide - 1) }, (_, k) => ({
    id: `seam-${k + 1}`,
    type: "seam" as const,
    column: NOTE_COLUMNS * (k + 1),
    label,
  }));
}

export interface SeamStraddle {
  /** One-based board row. */
  row: number;
  /** The last column before the seam. */
  column: number;
  word: string;
}

/** Words the rendered board splits across a Note's physical seam (found client-side, as 04b notes). */
export function seamStraddles(rendered: readonly string[], notesWide: number): SeamStraddle[] {
  const found: SeamStraddle[] = [];
  rendered.forEach((line, i) => {
    for (let k = 1; k < notesWide; k++) {
      const seam = NOTE_COLUMNS * k;
      const before = line[seam - 1];
      const after = line[seam];
      if (!before || !after || before === " " || after === " ") continue;
      let start = seam - 1;
      while (start > 0 && line[start - 1] !== " ") start--;
      let end = seam;
      while (end < line.length && line[end] !== " ") end++;
      found.push({ row: i + 1, column: seam, word: line.slice(start, end) });
    }
  });
  return found;
}

/**
 * Wrapped lines with variables or a formula that the shown render stopped
 * short (FABLE-2687 B): the hub's validate cannot see a value grow, so the
 * editor says it from the render's line report.
 */
export function stoppedDataWraps(
  lines: readonly string[],
  wraps: readonly boolean[],
  rows: number,
  cols: number,
  reports: readonly MeasuredLine[] | null | undefined,
): WrapCutShort[] {
  return (reports ?? []).flatMap((report) => {
    if (!hasDataParts(lines[report.line - 1] ?? "")) return [];
    const short = wrapCutShort(lines, wraps, report.line, rows, cols, report);
    return short ? [short] : [];
  });
}
