// Canvas stage A1 (spec R4): the editor places a canvas on the board exactly as
// core does. The fixtures are generated from src/canvas/geometry.py and also
// checked by tests/canvas/test_placement_fixtures.py, so the port can't drift.
import { readFileSync } from "node:fs";
import path from "node:path";

import { ledGridLayout } from "@fiestaboard/ui";
import { describe, expect, it } from "vitest";

import type { Canvas, CanvasBleedSide } from "@/lib/api";
import { areaRect, canvasPixelSize, canvasPlacement } from "@/lib/canvas-editing";

interface FixtureCase {
  board: { width: number; height: number; font: "5x7" | "3x5" };
  grid: { rows: number; cols: number; origin_x: number; origin_y: number };
  canvas: { area: Canvas["area"]; bleed: CanvasBleedSide[]; scale: number };
  rect: { x: number; y: number; w: number; h: number } | null;
  placement: { x: number; y: number; width: number; height: number; scale: number } | null;
}

const FIXTURES = path.resolve(__dirname, "../../../tests/fixtures/canvas_placement.json");
const CASES = (JSON.parse(readFileSync(FIXTURES, "utf8")) as { cases: FixtureCase[] }).cases;

const canvasOf = (c: FixtureCase): Canvas => ({
  id: "c",
  area: c.canvas.area,
  bleed: c.canvas.bleed,
  scale: c.canvas.scale,
  text: "hide",
  content: {},
});
const label = (c: FixtureCase) =>
  `${c.board.width}x${c.board.height} ${c.board.font} r${c.canvas.area.row}c${c.canvas.area.col} ` +
  `${c.canvas.area.rows}x${c.canvas.area.cols} [${c.canvas.bleed.join("+")}] s${c.canvas.scale}`;

describe("the client canvas_placement port", () => {
  it("reads the shared fixtures, bleed, scale 3 and both fonts included", () => {
    expect(CASES.length).toBeGreaterThan(100);
    expect(new Set(CASES.map((c) => c.board.font))).toEqual(new Set(["5x7", "3x5"]));
    expect(CASES.some((c) => c.canvas.scale === 3)).toBe(true);
    expect(CASES.some((c) => c.canvas.bleed.includes("all"))).toBe(true);
  });

  it.each(CASES.map((c) => [label(c), c] as const))("%s", (_name, c) => {
    const board = { width: c.board.width, height: c.board.height, font: c.board.font };
    const grid = ledGridLayout(board);
    expect({ rows: grid.rows, cols: grid.cols, origin_x: grid.originX, origin_y: grid.originY }).toEqual(c.grid);
    expect(areaRect(c.canvas.area, c.canvas.bleed, board)).toEqual(c.rect);
    expect(canvasPlacement(canvasOf(c), board)).toEqual(c.placement);
  });

  it("sizes 20 x 7 cells on 5x7 as 119 x 55 canvas pixels", () => {
    const canvas: Canvas = { ...canvasOf(CASES[0]), area: { row: 1, col: 1, rows: 7, cols: 20 }, bleed: [], scale: 1 };
    expect(canvasPixelSize(canvas, { width: 192, height: 104, font: "5x7" })).toEqual({ width: 119, height: 55 });
  });
});
