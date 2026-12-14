// Canvas stage geometry (spec "Canvas area", "Touch rules"): a drag on the
// stage as a new area in whole cells, and where a touch handle goes.

import type { CanvasArea } from "@/lib/api";

/** A canvas handle: an edge or a corner, by compass point. */
export type StageHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";
/** What a drag on a selected canvas does: move it, or resize from a handle. */
export type StageDragKind = "move" | StageHandle;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * *start* after a drag of `dRows × dCols` whole cells by *kind*, on a
 * `rows × cols` grid. A move keeps the size and stays on the grid; an edge
 * keeps the opposite edge where it was and leaves at least one cell.
 */
export function areaFromDrag(
  start: CanvasArea,
  kind: StageDragKind,
  dRows: number,
  dCols: number,
  grid: { rows: number; cols: number },
): CanvasArea {
  const rows = Math.min(start.rows, grid.rows);
  const cols = Math.min(start.cols, grid.cols);
  if (kind === "move") {
    return {
      row: clamp(start.row + dRows, 1, grid.rows - rows + 1),
      col: clamp(start.col + dCols, 1, grid.cols - cols + 1),
      rows,
      cols,
    };
  }
  let top = start.row;
  let bottom = Math.min(start.row + start.rows - 1, grid.rows);
  let left = start.col;
  let right = Math.min(start.col + start.cols - 1, grid.cols);
  if (kind.includes("n")) top = clamp(start.row + dRows, 1, bottom);
  if (kind.includes("s")) bottom = clamp(bottom + dRows, top, grid.rows);
  if (kind.includes("w")) left = clamp(start.col + dCols, 1, right);
  if (kind.includes("e")) right = clamp(right + dCols, left, grid.cols);
  return { row: top, col: left, rows: bottom - top + 1, cols: right - left + 1 };
}

/** A drag that moved the top or left edge: the content stays put on the board (R4). */
export const movesOrigin = (kind: StageDragKind) => kind !== "move" && (kind.includes("n") || kind.includes("w"));

/** Screen room a touch handle keeps from the stage's edges. */
export const EDGE_ROOM = 24;
/** How far a touch handle sits from the box: outside, or inside when there's no room outside. */
export const HANDLE_OFFSET = 16;
/** The smallest gap between two touch handles. */
export const HANDLE_GAP = 44;

export interface TouchHandle {
  edge: StageHandle;
  x: number;
  y: number;
  /** `outside` the box (the default), `inside` it (no room outside), or an edge `tab` that pans to it. */
  placement: "outside" | "inside" | "tab";
}

/**
 * The touch handles for a canvas at *rect* (screen pixels) in *viewport*. Only
 * as many as fit with 44 px between them: 8 when every gap is 44 or more, 4 at
 * the edges, or 2 (right, bottom) for a thin one. Each sits 16 px outside the
 * box; one whose outside spot is under 24 px from the stage's edge moves 16 px
 * inside (kept 24 px in), and one with no room inside either is an edge tab.
 */
export function touchHandles(
  rect: { x: number; y: number; w: number; h: number },
  viewport: { left: number; top: number; width: number; height: number },
): TouchHandle[] {
  const edges: StageHandle[] =
    rect.w / 2 >= HANDLE_GAP && rect.h / 2 >= HANDLE_GAP
      ? ["nw", "n", "ne", "e", "se", "s", "sw", "w"]
      : rect.w >= HANDLE_GAP && rect.h >= HANDLE_GAP
        ? ["n", "e", "s", "w"]
        : ["e", "s"];
  const minX = viewport.left + EDGE_ROOM;
  const maxX = viewport.left + viewport.width - EDGE_ROOM;
  const minY = viewport.top + EDGE_ROOM;
  const maxY = viewport.top + viewport.height - EDGE_ROOM;
  /** One axis: the outside spot, else a spot inside the box kept on screen, else null. */
  const axis = (
    lo: number,
    hi: number,
    side: -1 | 0 | 1,
    min: number,
    max: number,
  ): { at: number; inside: boolean } | null => {
    if (side === 0) {
      // The handle sits on the edge's middle: the visible middle of the span.
      const from = Math.max(lo, min);
      const to = Math.min(hi, max);
      return from <= to ? { at: (from + to) / 2, inside: false } : null;
    }
    const edge = side < 0 ? lo : hi;
    const outside = edge + side * HANDLE_OFFSET;
    if (outside >= min && outside <= max) return { at: outside, inside: false };
    const spot = edge - side * HANDLE_OFFSET;
    const inside = clamp(spot, min, max);
    // Inside means within the box, near its edge (an edge that is itself off
    // screen gets a tab, not a handle far from it), and a side under 44 px has no room.
    const room = hi - lo >= HANDLE_GAP && inside >= lo && inside <= hi && Math.abs(inside - spot) <= HANDLE_OFFSET;
    return room ? { at: inside, inside: true } : null;
  };
  return edges.map((edge) => {
    const sx: -1 | 0 | 1 = edge.includes("w") ? -1 : edge.includes("e") ? 1 : 0;
    const sy: -1 | 0 | 1 = edge.includes("n") ? -1 : edge.includes("s") ? 1 : 0;
    const x = axis(rect.x, rect.x + rect.w, sx, minX, maxX);
    const y = axis(rect.y, rect.y + rect.h, sy, minY, maxY);
    if (!x || !y) {
      // An edge tab at the stage's edge on that side, level with the box where it can be.
      return {
        edge,
        x: sx < 0 ? minX : sx > 0 ? maxX : clamp(rect.x + rect.w / 2, minX, maxX),
        y: sy < 0 ? minY : sy > 0 ? maxY : clamp(rect.y + rect.h / 2, minY, maxY),
        placement: "tab" as const,
      };
    }
    return { edge, x: x.at, y: y.at, placement: x.inside || y.inside ? ("inside" as const) : ("outside" as const) };
  });
}
