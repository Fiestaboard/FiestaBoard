// Where a new canvas starts, and which of the page's text a canvas covers
// (FABLE-WALK-8 · L8-2). Lines are read as the board draws them: one line
// per row, one tile per column. A colour code (`{63}`, `{red}`) is one tile,
// a closing code (`{/red}`) none, and a variable (`{{weather.temp}}`) fills
// the rest of its row, since its value is only known when it renders.

import type { CanvasArea } from "@/lib/api";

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

/** Which cells of a *rows* × *cols* board hold text (`true`), 0-based. */
export function textCells(lines: string[], rows: number, cols: number): boolean[][] {
  return Array.from({ length: rows }, (_, r) => {
    const tiles = lineTiles(lines[r] ?? "", cols);
    return Array.from({ length: cols }, (_, c) => tiles[c] != null);
  });
}

/**
 * Where a new canvas starts (L8-2, 04b 508:164059): it keeps half the board
 * (7 × 16 on a 13 × 32 panel) at Column 1, on the first rows that hold no
 * text (Row 5 on a four-line page). A row with any text counts as taken,
 * since its alignment and its variables' values decide where that text
 * lands. With no such rows, Row 1, Column 1, and the form says what it covers.
 */
export function placeNewCanvas({ lines, rows, cols }: { lines: string[]; rows: number; cols: number }): CanvasArea {
  const size = { rows: Math.max(1, Math.ceil(rows / 2)), cols: Math.max(1, Math.ceil(cols / 2)) };
  const taken = textCells(lines, rows, cols).map((cells) => cells.some(Boolean));
  for (let row = 0; row + size.rows <= rows; row++) {
    if (!taken.slice(row, row + size.rows).some(Boolean)) return { row: row + 1, col: 1, ...size };
  }
  return { row: 1, col: 1, ...size };
}

/** How many characters of the first covered line the sentence quotes. */
const QUOTE_LENGTH = 8;

/**
 * The text *area* covers: the start of what is under it on its first covered
 * line, and the first and last covered lines (1-based). Null when it covers none.
 */
export function coveredText(area: CanvasArea, lines: string[]): { text: string; first: number; last: number } | null {
  let first = 0;
  let last = 0;
  let text = "";
  for (let row = area.row; row < area.row + area.rows; row++) {
    const tiles = lineTiles(lines[row - 1] ?? "", area.col + area.cols - 1).slice(area.col - 1);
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
