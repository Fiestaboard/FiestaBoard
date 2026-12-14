// Drawing on the canvas stage (canvas stage spec rev 3, B; Figma 07c 3.11,
// 3.16, 4.11): what a drag with Rectangle, Ellipse or Line armed writes, and
// what a click places. Pure: the stage calls these with content pixels.
//
// A drag snaps to whole content pixels: the pixel under the press and the one
// under the pointer are both inside the shape, whichever way it was dragged.

import type { CanvasShape } from "@/lib/api";
import { panelToContent, type StageMap } from "@/lib/canvas-stage-shapes";

/** The stage's draw tools (Text places, it doesn't drag). */
export type DrawKind = "rect" | "ellipse" | "line";

export interface Point {
  x: number;
  y: number;
}

/** A kind's colour before any was used this session: as Layers "+ Add" starts them. */
export const DEFAULT_DRAW_COLORS = {
  rect: "#ff0000",
  ellipse: "#00aaff",
  line: "#ffffff",
  text: "#ffffff",
} as const;

/** The content pixel under panel point *(px, py)*: canvas pixels at any scale. */
export function pixelAt(map: StageMap, px: number, py: number): Point {
  const at = panelToContent(map, px, py);
  return { x: Math.floor(at.x), y: Math.floor(at.y) };
}

const pixel = (p: Point): Point => ({ x: Math.floor(p.x), y: Math.floor(p.y) });

/**
 * The pixels a drag from *from* to *to* covers, both ends inclusive; with
 * *square* the longer side, grown from the press the way the drag went.
 */
function dragBox(from: Point, to: Point, square: boolean) {
  const a = pixel(from);
  const b = pixel(to);
  let w = Math.abs(b.x - a.x) + 1;
  let h = Math.abs(b.y - a.y) + 1;
  if (square) w = h = Math.max(w, h);
  const x = b.x < a.x ? a.x - w + 1 : a.x;
  const y = b.y < a.y ? a.y - h + 1 : a.y;
  return { x, y, w, h };
}

/**
 * The shape a drag draws. A rectangle's two corners are the pressed pixels; an
 * ellipse sits in that rectangle (Shift: a circle in a square); a line runs
 * from pixel to pixel, one wide. Filled kinds get a fill and no stroke; a line
 * gets a stroke.
 */
export function drawnShape(
  kind: DrawKind,
  from: Point,
  to: Point,
  { shift = false }: { shift?: boolean },
  color: string,
): CanvasShape {
  if (kind === "line") {
    const a = pixel(from);
    const b = pixel(to);
    return { type: "line", x1: a.x, y1: a.y, x2: b.x, y2: b.y, width: 1, stroke: color };
  }
  const { x, y, w, h } = dragBox(from, to, shift);
  if (kind === "rect") return { type: "rect", x, y, w, h, fill: color };
  if (shift) return { type: "circle", cx: x + w / 2, cy: y + h / 2, r: w / 2, fill: color };
  return { type: "ellipse", cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, fill: color };
}

/**
 * What a click (no drag) places at pixel *at*: a 10 × 6 rectangle, a 10 × 6
 * ellipse (rx 5, ry 3) or a 10-pixel horizontal line, starting at that pixel,
 * the way a drag from it would start.
 */
export function defaultDrawnShape(kind: DrawKind, at: Point, color: string): CanvasShape {
  const p = pixel(at);
  if (kind === "line") return { type: "line", x1: p.x, y1: p.y, x2: p.x + 9, y2: p.y, width: 1, stroke: color };
  return drawnShape(kind, p, { x: p.x + 9, y: p.y + 5 }, {}, color);
}
