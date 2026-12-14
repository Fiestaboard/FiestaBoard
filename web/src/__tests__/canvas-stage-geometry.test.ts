// Canvas stage A1: a canvas moves and resizes on the stage in whole cells, and
// on touch its handles keep 24 px from the screen's edges (spec "Touch rules").
import { describe, expect, it } from "vitest";

import { areaFromDrag, touchHandles } from "@/lib/canvas-stage-geometry";

const GRID = { rows: 13, cols: 32 };
const START = { row: 4, col: 3, rows: 7, cols: 20 };

describe("areaFromDrag", () => {
  it("moves the whole canvas by whole cells and keeps it on the grid", () => {
    expect(areaFromDrag(START, "move", -2, 1, GRID)).toEqual({ row: 2, col: 4, rows: 7, cols: 20 });
    expect(areaFromDrag(START, "move", 99, 99, GRID)).toEqual({ row: 7, col: 13, rows: 7, cols: 20 });
  });

  it("a top edge moves the start row and keeps the bottom where it was", () => {
    expect(areaFromDrag(START, "n", -1, 0, GRID)).toEqual({ row: 3, col: 3, rows: 8, cols: 20 });
    // It can't pass the bottom: at least one row stays.
    expect(areaFromDrag(START, "n", 20, 0, GRID)).toEqual({ row: 10, col: 3, rows: 1, cols: 20 });
  });

  it("a corner resizes both ways; a bottom-right corner can't run off the grid", () => {
    expect(areaFromDrag(START, "nw", -1, -1, GRID)).toEqual({ row: 3, col: 2, rows: 8, cols: 21 });
    expect(areaFromDrag(START, "se", 50, 50, GRID)).toEqual({ row: 4, col: 3, rows: 10, cols: 30 });
  });
});

describe("touchHandles", () => {
  const viewport = { left: 0, top: 0, width: 390, height: 342 };

  it("puts handles 16 px outside a big canvas when there is room, 8 when every gap is at least 44", () => {
    const handles = touchHandles({ x: 60, y: 60, w: 200, h: 150 }, viewport);
    expect(handles).toHaveLength(8);
    const e = handles.find((h) => h.edge === "e")!;
    expect(e).toMatchObject({ x: 276, y: 135, placement: "outside" });
  });

  it("moves a handle 16 px inside the box when its outside spot is under 24 px from the screen edge", () => {
    // The default canvas at 3× on a 390 px phone: its right edge is at 357.
    const handles = touchHandles({ x: 0, y: 30, w: 357, h: 165 }, viewport);
    const e = handles.find((h) => h.edge === "e")!;
    expect(e).toMatchObject({ x: 341, placement: "inside" });
    for (const h of handles.filter((h) => h.placement !== "tab")) {
      expect(h.x).toBeGreaterThanOrEqual(24);
      expect(h.x).toBeLessThanOrEqual(390 - 24);
    }
  });

  it("uses an edge tab only when there is no room inside either (the side is off screen)", () => {
    const handles = touchHandles({ x: 100, y: 30, w: 600, h: 165 }, viewport);
    expect(handles.find((h) => h.edge === "e")).toMatchObject({ placement: "tab" });
  });

  it("shows fewer handles on a small canvas: 4 at the edges, or 2 for a thin one", () => {
    expect(touchHandles({ x: 100, y: 100, w: 60, h: 60 }, viewport).map((h) => h.edge)).toEqual(["n", "e", "s", "w"]);
    expect(touchHandles({ x: 100, y: 100, w: 120, h: 20 }, viewport).map((h) => h.edge)).toEqual(["e", "s"]);
  });
});
