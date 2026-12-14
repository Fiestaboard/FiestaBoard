// A canvas's area changes on the canvas stage (spec "Canvas area", R4).
//
// Moving the canvas (its Row / Column fields and steppers, arrow keys on a
// selected canvas, a drag inside its outline) carries the content with it:
// content coordinates are the canvas's own. Only an edge or corner drag on
// the stage keeps the content where it is *on the board*: a top or left edge
// moves the canvas origin, so literal coordinates and pixel rows / columns
// shift the other way by the change in the placement origin (÷ scale,
// rounded). Bound (`{{…}}`) coordinates are left alone. A top or left shrink
// cuts the painted strip it removes; a bottom or right shrink keeps every
// row (the rasteriser clips with `pixels[:height]`).

import type { Canvas, CanvasArea, CanvasBleedSide, CanvasContent, CanvasNum, CanvasShape } from "@/lib/api";
import { canvasPlacement, type PixelBoard } from "@/lib/canvas-editing";

/** `keep-on-board`: a top/left edge drag (content stays put). `move-with-canvas`: everything else. */
export type AreaEditMode = "keep-on-board" | "move-with-canvas";

export interface AreaEditResult {
  canvas: Canvas;
  /** Content offset applied, in canvas pixels. */
  shift: { dx: number; dy: number };
  /** Painted pixels the shift dropped off the top or left. */
  cut: number;
  /** The origin moved by a fraction of a canvas pixel (scale > 1): the content moved by a rounded amount. */
  inexact: boolean;
}

/** Non-transparent pixels in `pixels` rows. */
export function paintedCount(pixels: readonly string[] | null | undefined): number {
  let n = 0;
  for (const row of pixels ?? []) for (const ch of row) if (ch !== ".") n++;
  return n;
}

const shiftNum = (value: CanvasNum | undefined, by: number): CanvasNum | undefined =>
  typeof value === "number" && by !== 0 ? value + by : value;

/** *shape* moved by `(dx, dy)` canvas pixels: literal coordinates only, bound ones as they are. */
export function shiftShape(shape: CanvasShape, dx: number, dy: number): CanvasShape {
  if (dx === 0 && dy === 0) return shape;
  switch (shape.type) {
    case "rect":
    case "text":
      return { ...shape, x: shiftNum(shape.x, dx)!, y: shiftNum(shape.y, dy)! };
    case "gradient":
      return {
        ...shape,
        ...(shape.x !== undefined && { x: shiftNum(shape.x, dx) }),
        ...(shape.y !== undefined && { y: shiftNum(shape.y, dy) }),
      };
    case "circle":
    case "ellipse":
      return { ...shape, cx: shiftNum(shape.cx, dx)!, cy: shiftNum(shape.cy, dy)! };
    case "line":
      return {
        ...shape,
        x1: shiftNum(shape.x1, dx)!,
        y1: shiftNum(shape.y1, dy)!,
        x2: shiftNum(shape.x2, dx)!,
        y2: shiftNum(shape.y2, dy)!,
      };
    case "polygon":
      return typeof shape.points === "string"
        ? shape
        : { ...shape, points: shape.points.map(([x, y]) => [shiftNum(x, dx)!, shiftNum(y, dy)!]) };
    default:
      return shape;
  }
}

/** *pixels* moved by `(dx, dy)`: new rows / columns are transparent, those pushed past the top / left are cut. */
function shiftPixels(pixels: readonly string[], dx: number, dy: number): { pixels: string[]; cut: number } {
  if (pixels.length === 0 || (dx === 0 && dy === 0)) return { pixels: [...pixels], cut: 0 };
  let rows = [...pixels];
  let cut = 0;
  if (dy < 0) {
    cut += paintedCount(rows.slice(0, -dy));
    rows = rows.slice(-dy);
  } else if (dy > 0) {
    const width = Math.max(0, ...rows.map((row) => row.length));
    rows = [...Array.from({ length: dy }, () => ".".repeat(width)), ...rows];
  }
  if (dx < 0) {
    cut += paintedCount(rows.map((row) => row.slice(0, -dx)));
    rows = rows.map((row) => row.slice(-dx));
  } else if (dx > 0) {
    rows = rows.map((row) => ".".repeat(dx) + row);
  }
  return { pixels: rows, cut };
}

/** *content* moved by `(dx, dy)` canvas pixels. */
function shiftContent(content: CanvasContent, dx: number, dy: number): { content: CanvasContent; cut: number } {
  if (dx === 0 && dy === 0) return { content, cut: 0 };
  const next: CanvasContent = { ...content };
  if (content.shapes) next.shapes = content.shapes.map((shape) => shiftShape(shape, dx, dy));
  let cut = 0;
  if (content.pixels) {
    const shifted = shiftPixels(content.pixels, dx, dy);
    next.pixels = shifted.pixels;
    cut = shifted.cut;
  }
  return { content: next, cut };
}

/**
 * *canvas* placed as *next* (area and bleed) on *board*. In `keep-on-board`
 * mode its content shifts by the change in the placement origin so it stays
 * where it is on the board; either way a content `size` that matched the old
 * canvas follows the new one, so 1:1 content never starts letterbox-scaling.
 */
function placeKeeping(
  canvas: Canvas,
  next: { area: CanvasArea; bleed: CanvasBleedSide[] },
  board: PixelBoard,
  mode: AreaEditMode,
): AreaEditResult {
  const moved: Canvas = { ...canvas, area: next.area, bleed: next.bleed };
  const before = canvasPlacement(canvas, board);
  const after = canvasPlacement(moved, board);
  const content = canvas.content;
  if (!content || !before || !after) return { canvas: moved, shift: { dx: 0, dy: 0 }, cut: 0, inexact: false };
  const scale = canvas.scale ?? 1;
  let dx = 0;
  let dy = 0;
  let inexact = false;
  // A size-mismatched canvas is read-only on the stage (spec M11): its art is
  // fitted, in its own units, so its area moves and the art is left alone.
  const size = content.size;
  const mismatched = !!size && (size[0] !== before.width || size[1] !== before.height);
  if (mode === "keep-on-board" && !canvas.source?.trim() && !mismatched) {
    const ox = before.x - after.x;
    const oy = before.y - after.y;
    dx = Math.round(ox / scale);
    dy = Math.round(oy / scale);
    inexact = ox % scale !== 0 || oy % scale !== 0;
  }
  const shifted = shiftContent(content, dx, dy);
  const followsCanvas = !!size && size[0] === before.width && size[1] === before.height;
  const nextContent = followsCanvas
    ? { ...shifted.content, size: [after.width, after.height] as [number, number] }
    : shifted.content;
  return {
    canvas: { ...moved, content: nextContent },
    shift: { dx: dx || 0, dy: dy || 0 },
    cut: shifted.cut,
    inexact,
  };
}

/** *canvas* with a new *area*: see {@link AreaEditMode}. */
export function areaEdit(canvas: Canvas, area: CanvasArea, board: PixelBoard, mode: AreaEditMode): AreaEditResult {
  return placeKeeping(canvas, { area, bleed: canvas.bleed ?? [] }, board, mode);
}

/** *canvas* with new bleed sides; extending the top or left moves the origin, so the content shifts back. */
export function setBleedKeepingContent(canvas: Canvas, bleed: CanvasBleedSide[], board: PixelBoard): AreaEditResult {
  return placeKeeping(canvas, { area: canvas.area, bleed }, board, "keep-on-board");
}
