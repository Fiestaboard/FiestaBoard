// Canvas stage A2: the pure shape geometry behind the stage (spec "Hit-testing",
// M8; the shape-box port pinned to the raster by tests/fixtures/canvas_shape_boxes.json,
// which tests/canvas/test_shape_box_fixtures.py also checks).
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { Canvas, CanvasGeometry, CanvasShape, StageShape } from "@/lib/api";
import {
  boundFields,
  cleanName,
  contentRectToPanel,
  deleteLayer,
  duplicateLayer,
  fitRect,
  handleFields,
  hitShapes,
  moveLayer,
  panelToContent,
  pickShape,
  resizeShape,
  shapeBox,
  shapesEditable,
  type ShapeValues,
  stageMap,
  stageShapes,
} from "@/lib/canvas-stage-shapes";

interface BoxCase {
  type: CanvasShape["type"];
  values: ShapeValues;
  size: [number, number];
  box: { x: number; y: number; w: number; h: number } | null;
}
const FIXTURES = path.resolve(__dirname, "../../../tests/fixtures/canvas_shape_boxes.json");
const CASES = (JSON.parse(readFileSync(FIXTURES, "utf8")) as { cases: BoxCase[] }).cases;

describe("the client paint_bounds port", () => {
  it("reads the shared fixtures for every kind a handle resizes, and text", () => {
    expect(new Set(CASES.map((c) => c.type))).toEqual(
      new Set(["rect", "circle", "ellipse", "line", "gradient", "text"]),
    );
    expect(CASES).toHaveLength(174);
  });

  it.each(CASES.map((c) => [`${c.type} ${JSON.stringify(c.values)}`, c] as const))(
    "matches the raster: %s",
    (_label, c) => {
      expect(shapeBox(c.type, c.values, c.size)).toEqual(c.box);
    },
  );
});

describe("fitRect (raster fit_rect)", () => {
  it("is the whole canvas when the content is its size", () => {
    expect(fitRect(95, 55, 95, 55)).toEqual({ x: 0, y: 0, width: 95, height: 55 });
  });
  it("letterboxes a wider content, centred, floored", () => {
    expect(fitRect(40, 10, 30, 30)).toEqual({ x: 0, y: 11, width: 30, height: 7 });
  });
});

const board = { width: 192, height: 104, font: "5x7" as const };
const canvas = (patch: Partial<Canvas> = {}): Canvas => ({
  id: "canvas1",
  area: { row: 1, col: 1, rows: 7, cols: 20 },
  text: "hide",
  content: { shapes: [] },
  ...patch,
});
const geometry = (patch: Partial<CanvasGeometry> = {}): CanvasGeometry => ({
  canvas_id: "canvas1",
  bleed: [],
  placement: { x: 10, y: 20, width: 40, height: 20, scale: 2 },
  content_from: "content",
  content_size: [40, 20],
  fit: { x: 0, y: 0, width: 40, height: 20 },
  factor: { x: 1, y: 1 },
  shapes: [],
  ...patch,
});

describe("content pixels on the panel", () => {
  it("places a content rect through placement and scale", () => {
    const map = stageMap(canvas(), board, geometry())!;
    expect(contentRectToPanel(map, { x: 3, y: 4, w: 5, h: 2 })).toEqual({ x: 16, y: 28, w: 10, h: 4 });
  });

  it("places a fitted content through fit and its factor", () => {
    const map = stageMap(
      canvas(),
      board,
      geometry({
        content_size: [20, 10],
        fit: { x: 0, y: 0, width: 40, height: 20 },
        factor: { x: 2, y: 2 },
        placement: { x: 0, y: 0, width: 40, height: 20, scale: 1 },
      }),
    )!;
    expect(contentRectToPanel(map, { x: 1, y: 1, w: 3, h: 2 })).toEqual({ x: 2, y: 2, w: 6, h: 4 });
  });

  it("reads a panel point back in content pixels", () => {
    const map = stageMap(canvas(), board, geometry())!;
    expect(panelToContent(map, 16, 28)).toEqual({ x: 3, y: 4 });
  });

  it("works the map out from the canvas before the hub has answered", () => {
    const map = stageMap(canvas(), board, null)!;
    expect(map.content).toEqual([119, 55]);
    expect(map.fit).toEqual({ x: 0, y: 0, width: 119, height: 55 });
  });
});

const shape = (patch: Partial<StageShape> & Pick<StageShape, "index" | "type" | "box">): StageShape => ({
  instance: null,
  values: {},
  clipped: false,
  filled: true,
  stroked: false,
  skipped: null,
  ...patch,
});
const map1 = stageMap(canvas(), board, geometry({ placement: { x: 0, y: 0, width: 40, height: 20, scale: 1 } }))!;
const mouse = { zoom: 1, touch: false };

describe("hit rules", () => {
  it("hits a filled shape anywhere inside its box", () => {
    const shapes = [shape({ index: 0, type: "rect", box: { x: 0, y: 0, w: 20, h: 10 } })];
    expect(hitShapes(shapes, map1, 10, 5, mouse)).toEqual([{ index: 0, exact: true, distance: 0 }]);
  });

  it("misses an unfilled rect inside, away from its stroke", () => {
    const shapes = [shape({ index: 0, type: "rect", filled: false, stroked: true, box: { x: 0, y: 0, w: 20, h: 12 } })];
    expect(hitShapes(shapes, map1, 10, 6, mouse)).toEqual([]);
  });

  it("hits an unfilled rect on its stroke", () => {
    const shapes = [shape({ index: 0, type: "rect", filled: false, stroked: true, box: { x: 0, y: 0, w: 20, h: 12 } })];
    expect(hitShapes(shapes, map1, 10, 0.5, mouse)).toEqual([{ index: 0, exact: true, distance: 0 }]);
  });

  it("hits a line within the slop", () => {
    const shapes = [
      shape({
        index: 0,
        type: "line",
        filled: false,
        stroked: true,
        values: { x1: 0, y1: 5, x2: 30, y2: 5, width: 1 },
        box: { x: 0, y: 5, w: 31, h: 1 },
      }),
    ];
    const [hit] = hitShapes(shapes, map1, 15, 8.5, mouse);
    expect(hit).toMatchObject({ index: 0, exact: false });
    expect(hitShapes(shapes, map1, 15, 12, mouse)).toEqual([]);
  });

  it("puts an exact hit before a slop hit, whatever is on top", () => {
    const shapes = [
      shape({ index: 0, type: "rect", box: { x: 0, y: 0, w: 10, h: 10 } }),
      shape({ index: 1, type: "rect", box: { x: 12, y: 0, w: 10, h: 10 } }),
    ];
    expect(hitShapes(shapes, map1, 9, 5, mouse).map((h) => h.index)).toEqual([0, 1]);
  });

  it("puts the nearest slop hit before the top-most", () => {
    const shapes = [
      shape({ index: 0, type: "rect", box: { x: 0, y: 0, w: 10, h: 10 } }),
      shape({ index: 1, type: "rect", box: { x: 13, y: 0, w: 10, h: 10 } }),
    ];
    expect(hitShapes(shapes, map1, 11, 5, mouse).map((h) => h.index)).toEqual([0, 1]);
  });

  it("puts the top-most first among equal hits", () => {
    const shapes = [
      shape({ index: 0, type: "rect", box: { x: 0, y: 0, w: 20, h: 10 } }),
      shape({ index: 1, type: "rect", box: { x: 5, y: 0, w: 10, h: 10 } }),
    ];
    expect(hitShapes(shapes, map1, 8, 5, mouse).map((h) => h.index)).toEqual([1, 0]);
  });

  it("never hits a skipped shape", () => {
    const shapes = [
      shape({
        index: 0,
        type: "rect",
        box: { x: 0, y: 0, w: 20, h: 10 },
        skipped: { reason: "hidden", field: null, message: null },
      }),
    ];
    expect(hitShapes(shapes, map1, 5, 5, mouse)).toEqual([]);
  });

  it("gives a small shape a 44 px target on touch", () => {
    const shapes = [shape({ index: 0, type: "rect", box: { x: 10, y: 10, w: 2, h: 2 } })];
    expect(hitShapes(shapes, map1, 30, 11, { zoom: 1, touch: true })).toHaveLength(1);
    expect(hitShapes(shapes, map1, 30, 11, mouse)).toEqual([]);
  });

  it("selects the stored shape once for all its foreach copies", () => {
    const shapes = [
      shape({ index: 0, instance: 0, type: "rect", box: { x: 0, y: 0, w: 5, h: 5 } }),
      shape({ index: 0, instance: 1, type: "rect", box: { x: 3, y: 0, w: 5, h: 5 } }),
    ];
    expect(hitShapes(shapes, map1, 4, 2, mouse)).toEqual([{ index: 0, exact: true, distance: 0 }]);
  });
});

describe("pickShape", () => {
  const hits = [
    { index: 2, exact: true, distance: 0 },
    { index: 0, exact: true, distance: 0 },
  ];
  it("picks the best hit on a first click", () => {
    expect(pickShape(hits, null, false)).toBe(2);
  });
  it("cycles to the shape below on a repeat click", () => {
    expect(pickShape(hits, 2, true)).toBe(0);
  });
  it("wraps from the bottom back to the top", () => {
    expect(pickShape(hits, 0, true)).toBe(2);
  });
});

describe("stage shapes", () => {
  it("are the hub's when it has answered", () => {
    const answered = geometry({ shapes: [shape({ index: 0, type: "rect", box: { x: 1, y: 1, w: 2, h: 2 } })] });
    expect(stageShapes(canvas(), answered)).toBe(answered.shapes);
  });

  it("are none on a source canvas", () => {
    expect(stageShapes(canvas({ source: "{{art.canvas}}" }), geometry({ content_from: "source" }))).toEqual([]);
  });

  it("are worked out here for literal shapes before the hub answers", () => {
    const c = canvas({ content: { size: [40, 20], shapes: [{ type: "rect", x: 2, y: 3, w: 4, h: 5, fill: "#f00" }] } });
    expect(stageShapes(c, null)[0]).toMatchObject({ index: 0, box: { x: 2, y: 3, w: 4, h: 5 }, filled: true });
  });

  it("can't be selected on a source canvas or a mismatched size", () => {
    expect(shapesEditable(canvas({ source: "{{x.y}}" }), board)).toBe(false);
    expect(shapesEditable(canvas({ content: { size: [10, 10] } }), board)).toBe(false);
    expect(shapesEditable(canvas({ content: { size: [119, 55] } }), board)).toBe(true);
  });
});

describe("handles", () => {
  const rect: CanvasShape = { type: "rect", x: 2, y: 44, w: 116, h: 8, fill: "#fff" };

  it("edits x and w from a rect's left edge", () => {
    expect(handleFields(rect).w).toEqual(["x", "w"]);
    expect(resizeShape(rect, "w", 4, 0)).toMatchObject({ x: 6, y: 44, w: 112, h: 8 });
  });

  it("edits only h from a rect's bottom edge", () => {
    expect(handleFields(rect).s).toEqual(["h"]);
    expect(resizeShape(rect, "s", 3, 2)).toMatchObject({ x: 2, y: 44, w: 116, h: 10 });
  });

  it("keeps the ratio with Shift on a corner", () => {
    const square: CanvasShape = { type: "rect", x: 0, y: 0, w: 10, h: 5, fill: "#fff" };
    expect(resizeShape(square, "se", 10, 0, { keepRatio: true })).toMatchObject({ w: 20, h: 10 });
  });

  it("resizes from the centre with Alt", () => {
    expect(resizeShape(rect, "e", 4, 0, { fromCenter: true })).toMatchObject({ x: -2, w: 124 });
  });

  it("never makes a size under one pixel", () => {
    expect(resizeShape(rect, "e", -500, 0)).toMatchObject({ x: 2, w: 1 });
  });

  it("edits an ellipse's centre and radius on an axis", () => {
    const ellipse: CanvasShape = { type: "ellipse", cx: 10, cy: 8, rx: 6, ry: 3, fill: "#fff" };
    expect(handleFields(ellipse).e).toEqual(["cx", "rx"]);
    expect(resizeShape(ellipse, "e", 4, 0)).toMatchObject({ cx: 12, rx: 8, cy: 8, ry: 3 });
  });

  it("edits only a circle's radius, on four handles", () => {
    const circle: CanvasShape = { type: "circle", cx: 10, cy: 8, r: 4, fill: "#fff" };
    expect(Object.keys(handleFields(circle)).sort()).toEqual(["e", "n", "s", "w"]);
    expect(resizeShape(circle, "w", -3, 0)).toMatchObject({ cx: 10, cy: 8, r: 7 });
  });

  it("moves a line's endpoint alone", () => {
    const line: CanvasShape = { type: "line", x1: 0, y1: 0, x2: 8, y2: 8, stroke: "#fff" };
    expect(resizeShape(line, "p2", 2, -1)).toEqual({ ...line, x2: 10, y2: 7 });
  });

  it("gives text no handles", () => {
    expect(handleFields({ type: "text", x: 0, y: 0, text: "HI", color: "#fff" })).toEqual({});
  });

  it("names the bound fields a handle edits", () => {
    const bar: CanvasShape = { type: "rect", x: 2, y: 44, w: "{{progress.width}}", h: 8, fill: "#fff" };
    expect(boundFields(bar, handleFields(bar).e!)).toEqual(["w"]);
    expect(boundFields(bar, handleFields(bar).s!)).toEqual([]);
  });
});

describe("layers", () => {
  const shapes: CanvasShape[] = [
    { type: "rect", x: 0, y: 0, w: 1, h: 1, fill: "#f00" },
    { type: "rect", x: 1, y: 0, w: 1, h: 1, fill: "#0f0", name: "Green" },
    { type: "rect", x: 2, y: 0, w: 1, h: 1, fill: "#00f" },
  ];

  it("moves a layer and says where it went", () => {
    const { shapes: next, index } = moveLayer(shapes, 0, 1);
    expect(next.map((s) => (s as { fill?: string }).fill)).toEqual(["#0f0", "#f00", "#00f"]);
    expect(index).toBe(1);
  });

  it("duplicates a layer just above it, without its name", () => {
    const { shapes: next, index } = duplicateLayer(shapes, 1);
    expect(next).toHaveLength(4);
    expect(index).toBe(2);
    expect(next[2]).toEqual({ type: "rect", x: 1, y: 0, w: 1, h: 1, fill: "#0f0" });
  });

  it("deletes a layer and hands the selection to the row below it", () => {
    expect(deleteLayer(shapes, 2)).toMatchObject({ index: 1 });
    expect(deleteLayer(shapes, 0)).toMatchObject({ index: 0 });
    expect(deleteLayer([shapes[0]], 0)).toEqual({ shapes: [], index: null });
  });

  it("trims a name, stores an empty one as none and refuses a line break", () => {
    expect(cleanName("  Sun  ")).toBe("Sun");
    expect(cleanName("   ")).toBeNull();
    expect(cleanName("a\nb")).toBeUndefined();
  });
});
