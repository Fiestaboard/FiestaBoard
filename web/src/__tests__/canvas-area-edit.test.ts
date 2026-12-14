// Canvas stage A1 (spec "Canvas area", R4): only a top or left edge drag keeps
// the canvas's content where it is on the board. The shift comes from the old
// and new placement origins ÷ scale; literal coordinates and pixel rows move,
// bound ones don't, and a top/left shrink cuts the painted strip it removes.
import { describe, expect, it } from "vitest";

import type { Canvas, CanvasShape } from "@/lib/api";
import { areaEdit, paintedCount, setBleedKeepingContent } from "@/lib/canvas-area-edit";

/** LED Demo: 32 × 13 cells of 5×7 (a 6 × 8 pixel pitch), no margin. */
const BOARD = { width: 192, height: 104, font: "5x7" as const };

const shapes: CanvasShape[] = [
  { type: "rect", x: 2, y: 3, w: 10, h: 4, fill: "red" },
  { type: "line", x1: 0, y1: 1, x2: 5, y2: "{{progress.y}}", stroke: "white" },
  { type: "text", x: 1, y: "{{row}}", text: "Hi", color: "white" },
];
/** 3 rows of paint at the top-left of a 7 × 20-cell canvas (119 × 55). */
const pixels = ["aa..", "....", ".a.."];

function canvas(over: Partial<Canvas> = {}): Canvas {
  return {
    id: "canvas1",
    area: { row: 4, col: 3, rows: 7, cols: 20 },
    bleed: [],
    scale: 1,
    text: "hide",
    content: { size: [119, 55], palette: { a: "#ff0000" }, shapes, pixels },
    ...over,
  };
}

describe("areaEdit: a top or left edge drag keeps the content on the board", () => {
  it("moving the top edge up a row shifts literal y by +8 and pixel rows by 8, and leaves a bound y alone", () => {
    const {
      canvas: next,
      cut,
      inexact,
      shift,
    } = areaEdit(canvas(), { row: 3, col: 3, rows: 8, cols: 20 }, BOARD, "keep-on-board");
    expect(shift).toEqual({ dx: 0, dy: 8 });
    expect(cut).toBe(0);
    expect(inexact).toBe(false);
    const [rect, line, text] = next.content!.shapes!;
    expect(rect).toMatchObject({ x: 2, y: 11 });
    expect(line).toMatchObject({ x1: 0, y1: 9, x2: 5, y2: "{{progress.y}}" });
    expect(text).toMatchObject({ x: 1, y: "{{row}}" });
    expect(next.content!.pixels!.slice(0, 8).every((row) => /^\.*$/.test(row))).toBe(true);
    expect(next.content!.pixels!.slice(8)).toEqual(pixels);
    // 1:1 content follows the canvas's new size, so it never letterbox-scales.
    expect(next.content!.size).toEqual([119, 63]);
  });

  it("moving the left edge right a column cuts the painted strip it removes and says how many", () => {
    const {
      canvas: next,
      cut,
      shift,
    } = areaEdit(canvas(), { row: 4, col: 4, rows: 7, cols: 19 }, BOARD, "keep-on-board");
    expect(shift).toEqual({ dx: -6, dy: 0 });
    expect(cut).toBe(3); // "aa" and the "a" at x 1: all inside the first 6 columns
    expect(next.content!.pixels).toEqual(["", "", ""]);
    expect(next.content!.shapes![0]).toMatchObject({ x: -4, y: 3 });
  });

  it("a top shrink cuts the first rows of paint; a bottom shrink keeps every row", () => {
    const top = areaEdit(canvas(), { row: 5, col: 3, rows: 6, cols: 20 }, BOARD, "keep-on-board");
    expect(top.shift).toEqual({ dx: 0, dy: -8 });
    expect(top.cut).toBe(3);
    expect(top.canvas.content!.pixels).toEqual([]);

    const bottom = areaEdit(canvas(), { row: 4, col: 3, rows: 1, cols: 20 }, BOARD, "move-with-canvas");
    expect(bottom.cut).toBe(0);
    expect(bottom.shift).toEqual({ dx: 0, dy: 0 });
    expect(bottom.canvas.content!.pixels).toEqual(pixels);
  });

  it("at scale 3 a one-row top drag moves the content by a rounded amount and says so", () => {
    const scaled = canvas({ scale: 3, content: { shapes: [{ type: "rect", x: 2, y: 3, w: 4, h: 4 }] } });
    const {
      canvas: next,
      shift,
      inexact,
    } = areaEdit(scaled, { row: 3, col: 3, rows: 8, cols: 20 }, BOARD, "keep-on-board");
    expect(inexact).toBe(true);
    expect(shift.dy).toBe(3); // 8 LED pixels ÷ 3, rounded
    expect(next.content!.shapes![0]).toMatchObject({ y: 6 });
  });

  it("a move (fields, steppers, arrows, a body drag) carries the content with the canvas unchanged", () => {
    const {
      canvas: next,
      shift,
      cut,
    } = areaEdit(canvas(), { row: 1, col: 1, rows: 7, cols: 20 }, BOARD, "move-with-canvas");
    expect(shift).toEqual({ dx: 0, dy: 0 });
    expect(cut).toBe(0);
    expect(next.content!.shapes).toBe(shapes);
    expect(next.content!.pixels).toBe(pixels);
    expect(next.area).toEqual({ row: 1, col: 1, rows: 7, cols: 20 });
  });

  it("keeps a content size the canvas didn't have (a size mismatch stays one)", () => {
    const mismatched = canvas({ content: { size: [32, 32], pixels } });
    const { canvas: next } = areaEdit(mismatched, { row: 3, col: 3, rows: 8, cols: 20 }, BOARD, "keep-on-board");
    expect(next.content!.size).toEqual([32, 32]);
  });

  // FABLE-2706 must-fix 4: fitted art is in its own units; the stage leaves it alone.
  it("leaves a size-mismatched canvas's shapes and pixels alone on a top edge drag", () => {
    const mismatched = canvas({ content: { size: [32, 32], shapes, pixels } });
    const {
      canvas: next,
      shift,
      cut,
    } = areaEdit(mismatched, { row: 6, col: 3, rows: 5, cols: 20 }, BOARD, "keep-on-board");
    expect(shift).toEqual({ dx: 0, dy: 0 });
    expect(cut).toBe(0);
    expect(next.content!.shapes).toBe(shapes);
    expect(next.content!.pixels).toBe(pixels);
  });
});

describe("setBleedKeepingContent", () => {
  it("extending to the top edge moves the origin and applies the same shift", () => {
    const atTop = canvas({ area: { row: 1, col: 3, rows: 7, cols: 20 }, bleed: [] });
    // The grid starts at y 0 on this board, so extending the top moves nothing...
    expect(setBleedKeepingContent(atTop, ["top"], BOARD).shift).toEqual({ dx: 0, dy: 0 });
    // ...a Pixoo's 5x7 grid starts at x 2: extending the left moves the origin to 0,
    // so the content shifts right 2 to stay where it was on the board.
    const onPixoo = canvas({ area: { row: 1, col: 1, rows: 2, cols: 2 }, bleed: [], content: { shapes } });
    const { canvas: next, shift } = setBleedKeepingContent(onPixoo, ["left"], { width: 64, height: 64, font: "5x7" });
    expect(shift).toEqual({ dx: 2, dy: 0 });
    expect(next.bleed).toEqual(["left"]);
    expect(next.content!.shapes![0]).toMatchObject({ x: 4, y: 3 });
  });
});

describe("paintedCount", () => {
  it("counts every non-transparent pixel", () => {
    expect(paintedCount(pixels)).toBe(3);
    expect(paintedCount(undefined)).toBe(0);
  });
});
