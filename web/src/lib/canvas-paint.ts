// Painting on the canvas stage (canvas stage spec rev 3, C; Figma 07c 3.13,
// 4.15, 5.11): what Brush, Eraser, Fill and Pick colour do to a canvas's
// pixels. Pure: the stage calls these with content pixels, and commits the
// result as one step of the page's canvases history.

import type { Canvas, CanvasContent } from "@/lib/api";
import type { Point } from "@/lib/canvas-draw";
import { encodePixels, floodFill, MAX_PIXELS, type PixelColor, type PixelGrid } from "@/lib/canvas-editing";

/** The stage's paint tools (spec "Tools and modes"): B, E, G, I. */
export type PaintTool = "brush" | "eraser" | "fill" | "picker";
export const PAINT_TOOLS: readonly PaintTool[] = ["brush", "eraser", "fill", "picker"];
export const isPaintTool = (tool: string): tool is PaintTool => (PAINT_TOOLS as readonly string[]).includes(tool);

/** Brush sizes: a square brush 1, 2 or 3 content pixels wide. */
export type BrushSize = 1 | 2 | 3;

/**
 * The pixels a brush of *size* covers at *at*: size 2 is anchored at its
 * top-left (the pixel and the ones right and below), size 3 is centred.
 */
export function brushPixels(at: Point, size: BrushSize): Point[] {
  const from = size === 3 ? -1 : 0;
  const to = size === 1 ? 0 : 1;
  const out: Point[] = [];
  for (let dy = from; dy <= to; dy++) for (let dx = from; dx <= to; dx++) out.push({ x: at.x + dx, y: at.y + dy });
  return out;
}

/** Every pixel on the line from *a* to *b*, both ends included (Bresenham): a fast drag leaves no gap. */
export function linePixels(a: Point, b: Point): Point[] {
  const out: Point[] = [];
  let { x, y } = a;
  const dx = Math.abs(b.x - a.x);
  const dy = -Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push({ x, y });
    if (x === b.x && y === b.y) return out;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

/**
 * *grid* with *points* set to *color* (`null`: transparent, the eraser).
 * Points off the canvas are skipped. The same grid when nothing changes.
 */
export function paintGrid(grid: PixelGrid, points: readonly Point[], color: PixelColor): PixelGrid {
  let next: PixelGrid | null = null;
  for (const { x, y } of points) {
    const row = grid[y];
    if (!row || x < 0 || x >= row.length || (next ?? grid)[y][x] === color) continue;
    next ??= grid.map((r) => [...r]);
    next[y][x] = color;
  }
  return next ?? grid;
}

/** A brush of *size* dragged from *from* to *to*: every pixel it passes over. */
export function paintSegment(grid: PixelGrid, from: Point, to: Point, size: BrushSize, color: PixelColor): PixelGrid {
  return paintGrid(
    grid,
    linePixels(from, to).flatMap((p) => brushPixels(p, size)),
    color,
  );
}

/** A four-connected fill from *at* (the same grid when *at* is off the canvas or already that colour). */
export function strokeFill(grid: PixelGrid, at: Point, color: PixelColor): PixelGrid {
  if (!grid[at.y] || at.x < 0 || at.x >= grid[at.y].length) return grid;
  return floodFill(grid, at.x, at.y, color);
}

/** A shape's colour where it is drawn, for Pick colour: its box in content pixels, top-most last. */
export interface PickShape {
  box: { x: number; y: number; w: number; h: number };
  color: string;
}

/**
 * The colour at *at*: a painted pixel first (pixels are drawn on top), then
 * the top-most shape whose box holds it; `null` on a transparent pixel with
 * nothing under it.
 */
export function pickColor(grid: PixelGrid, at: Point, shapes: readonly PickShape[]): string | null {
  const painted = grid[at.y]?.[at.x];
  if (painted) return painted;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const { box, color } = shapes[i];
    if (at.x >= box.x && at.x < box.x + box.w && at.y >= box.y && at.y < box.y + box.h) return color;
  }
  return null;
}

export type PaintCommit = { ok: true; content: CanvasContent } | { ok: false; reason: "tooManyColors" };

/**
 * *canvas*'s content with *grid* as its pixels: palette keys are reused, new
 * colours get free keys, and a canvas with no `size` gets *size* (the first
 * paint pins it, as the pad did) — unless *size* is past the hub's 128 × 128
 * content limit: such a canvas keeps no `size`, so the hub draws its content
 * 1:1 at the canvas's own size and its first 128 columns and rows can be
 * painted (FABLE-2712 must-fix 1). More than 62 colours is refused.
 */
export function commitPaint(canvas: Canvas, grid: PixelGrid, size: readonly [number, number]): PaintCommit {
  const content = canvas.content ?? {};
  const references = [content.background, ...(content.shapes ?? []).flatMap((shape) => Object.values(shape))].filter(
    (value): value is string => typeof value === "string",
  );
  try {
    const { palette, pixels } = encodePixels(grid, content.palette ?? {}, references);
    const pin = !content.size && size[0] <= MAX_PIXELS && size[1] <= MAX_PIXELS;
    return { ok: true, content: { ...content, ...(pin && { size: [size[0], size[1]] }), palette, pixels } };
  } catch {
    return { ok: false, reason: "tooManyColors" };
  }
}
