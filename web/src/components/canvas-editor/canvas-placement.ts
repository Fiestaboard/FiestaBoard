// Where a new canvas starts, and which of the page's text a canvas covers
// (FABLE-WALK-8 · L8-2). Lines are read as the board draws them: one line
// per row, one tile per column. A colour code (`{63}`, `{red}`) is one tile,
// a closing code (`{/red}`) none, and a variable (`{{weather.temp}}`) fills
// the rest of its row, since its value is only known when it renders.

import type { CanvasArea } from "@/lib/api";

/**
 * One of the page's lines as the board draws it (L8-2, FABLE-2702): its
 * text and the alignment the line carries (`line_metadata[i].alignment`).
 * A bare string is a left-aligned line. The host passes one per board row.
 */
export type CanvasBoardLine = string | { text: string; alignment?: "left" | "center" | "right" };

/** One tile of a line: the text it shows ("■" for a colour code); null for a space. */
type Tile = string | null;

const TOKEN = /\{\{[^}]*\}\}|\{\/[^}]*\}|\{[^}]*\}/y;

/** A line as tiles, *cols* at most. */
function lineTiles(line: string, cols: number): Tile[] {
  const tiles: Tile[] = [];
  let i = 0;
  while (i < line.length && tiles.length < cols) {
    TOKEN.lastIndex = i;
    const token = TOKEN.exec(line);
    if (token) {
      i += token[0].length;
      if (token[0].startsWith("{{")) {
        // A variable: its value's width is unknown, so the rest of the row is taken.
        tiles.push(token[0]);
        while (tiles.length < cols) tiles.push("");
      } else if (!token[0].startsWith("{/")) {
        tiles.push("■");
      }
      continue;
    }
    const char = line[i];
    tiles.push(/\s/.test(char) ? null : char);
    i += 1;
  }
  return tiles;
}

/**
 * A board line's tiles in its row, *cols* wide, aligned as core pads it
 * (`engine.py`: centre puts the odd space on the right). A variable's width
 * is unknown, so a centred or right-aligned line with one takes its row.
 */
function boardTiles(line: CanvasBoardLine | undefined, cols: number): Tile[] {
  const { text, alignment = "left" } = typeof line === "string" ? { text: line } : (line ?? { text: "" });
  const tiles = lineTiles(text, cols);
  if (alignment === "left") return tiles;
  if (/\{\{/.test(text)) return Array.from({ length: cols }, () => "");
  const spare = cols - tiles.length;
  const left = alignment === "center" ? Math.floor(spare / 2) : spare;
  return [...Array.from({ length: left }, (): Tile => null), ...tiles];
}

/** Which cells of a *rows* × *cols* board hold text (`true`), 0-based. */
export function textCells(lines: readonly CanvasBoardLine[], rows: number, cols: number): boolean[][] {
  return Array.from({ length: rows }, (_, r) => {
    const tiles = boardTiles(lines[r], cols);
    return Array.from({ length: cols }, (_, c) => tiles[c] != null);
  });
}

/**
 * Where a new canvas starts (L8-2, 07c 507:81864): it keeps half the board
 * (7 × 16 on a 13 × 32 panel) and takes the first place, rows top to bottom
 * and then columns left to right, whose cells hold no text: beside short
 * lines (Row 1, Column 13 next to `Good morning`), under the last line when
 * they are long. With none, Row 1, Column 1, and the form says what it covers.
 */
export function placeNewCanvas({
  lines,
  rows,
  cols,
}: {
  lines: readonly CanvasBoardLine[];
  rows: number;
  cols: number;
}): CanvasArea {
  const size = { rows: Math.max(1, Math.ceil(rows / 2)), cols: Math.max(1, Math.ceil(cols / 2)) };
  const text = textCells(lines, rows, cols);
  const clear = (row: number, col: number) =>
    text.slice(row, row + size.rows).every((cells) => !cells.slice(col, col + size.cols).some(Boolean));
  for (let row = 0; row + size.rows <= rows; row++) {
    for (let col = 0; col + size.cols <= cols; col++) {
      if (clear(row, col)) return { row: row + 1, col: col + 1, ...size };
    }
  }
  return { row: 1, col: 1, ...size };
}

/** How many characters of the first covered line the sentence quotes. */
const QUOTE_LENGTH = 8;

/**
 * The text *area* covers on a board *cols* wide: the start of what is under it on its first covered
 * line, and the first and last covered lines (1-based). Null when it covers none.
 */
export function coveredText(
  area: CanvasArea,
  lines: readonly CanvasBoardLine[],
  /** The board's width, where centred and right-aligned lines are placed; default: the area's right edge. */
  cols: number = area.col + area.cols - 1,
): { text: string; first: number; last: number } | null {
  let first = 0;
  let last = 0;
  let text = "";
  for (let row = area.row; row < area.row + area.rows; row++) {
    const tiles = boardTiles(lines[row - 1], cols).slice(area.col - 1, area.col - 1 + area.cols);
    if (!tiles.some((tile) => tile != null)) continue;
    if (!first) {
      first = row;
      text = tiles
        .map((tile) => tile ?? " ")
        .join("")
        .trim()
        .slice(0, QUOTE_LENGTH)
        .trim();
    }
    last = row;
  }
  return first ? { text, first, last } : null;
}
