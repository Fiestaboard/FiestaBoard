// Where a new canvas starts, and which of the page's text a canvas covers
// (FABLE-WALK-8 · L8-2). Lines are read as the board draws them: one line
// per row, one tile per column. A colour code (`{63}`, `{red}`) is one tile,
// a closing code (`{/red}`) none, and a variable (`{{weather.temp}}`) fills
// the rest of its row, since its value is only known when it renders.

import type { Canvas, CanvasArea } from "@/lib/api";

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
function textCells(lines: string[], rows: number, cols: number): boolean[][] {
  return Array.from({ length: rows }, (_, r) => {
    const tiles = lineTiles(lines[r] ?? "", cols);
    return Array.from({ length: cols }, (_, c) => tiles[c] != null);
  });
}

/**
 * The largest area of free cells no bigger than *maxRows* × *maxCols*; the
 * topmost, then leftmost, wins a tie. Null when no cell is free.
 */
function largestFree(free: boolean[][], maxRows: number, maxCols: number): CanvasArea | null {
  const rows = free.length;
  const cols = free[0]?.length ?? 0;
  let best: CanvasArea | null = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // Grow downwards; the width is the narrowest run of free cells so far.
      let width = Math.min(maxCols, cols - c);
      for (let h = 1; h <= Math.min(maxRows, rows - r) && width > 0; h++) {
        let run = 0;
        while (run < width && free[r + h - 1][c + run]) run++;
        width = run;
        if (width > 0 && (!best || h * width > best.rows * best.cols)) {
          best = { row: r + 1, col: c + 1, rows: h, cols: width };
        }
      }
    }
  }
  return best;
}

/**
 * Where a new canvas starts: the largest empty area up to half the board,
 * clear of the page's text and its other canvases; else clear of the text
 * alone; else the top-left half, as before.
 */
export function placeNewCanvas({
  lines,
  rows,
  cols,
  canvases,
}: {
  lines: string[];
  rows: number;
  cols: number;
  canvases: Canvas[];
}): CanvasArea {
  const maxRows = Math.max(1, Math.ceil(rows / 2));
  const maxCols = Math.max(1, Math.ceil(cols / 2));
  const noText = textCells(lines, rows, cols).map((row) => row.map((cell) => !cell));
  const underCanvas = (r: number, c: number) =>
    canvases.some(({ area }) => r >= area.row && r < area.row + area.rows && c >= area.col && c < area.col + area.cols);
  const clear = noText.map((row, r) => row.map((free, c) => free && !underCanvas(r + 1, c + 1)));
  return (
    largestFree(clear, maxRows, maxCols) ??
    largestFree(noText, maxRows, maxCols) ?? { row: 1, col: 1, rows: maxRows, cols: maxCols }
  );
}

/** How many characters of the first covered line the sentence quotes. */
const QUOTE_LENGTH = 12;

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
