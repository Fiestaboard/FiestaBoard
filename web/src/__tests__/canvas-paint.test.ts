// Canvas stage C (spec rev 3 "Tools and modes", C; Figma 3.13, 4.15): what a
// brush, eraser, fill or pick does to a canvas's pixels, in content pixels.
// Pure: the stage calls these with the pixel under the pointer.
import { describe, expect, it } from "vitest";

import type { Canvas } from "@/lib/api";
import { decodePixels } from "@/lib/canvas-editing";
import {
  brushPixels,
  commitPaint,
  linePixels,
  paintGrid,
  paintSegment,
  pickColor,
  strokeFill,
} from "@/lib/canvas-paint";

const blank = (w: number, h: number) => decodePixels(null, w, h);
/** A grid as rows of keys: `.` transparent, else the first letter of the colour's name. */
const NAMES: Record<string, string> = { "#ff0000": "r", "#00ff00": "g", "#0000ff": "b" };
const rows = (grid: (string | null)[][]) => grid.map((row) => row.map((c) => (c ? (NAMES[c] ?? "?") : ".")).join(""));

describe("brush footprints", () => {
  it("size 1 is the pixel itself", () => {
    expect(brushPixels({ x: 4, y: 2 }, 1)).toEqual([{ x: 4, y: 2 }]);
  });

  it("size 2 is a 2 × 2 square anchored at its top-left", () => {
    expect(brushPixels({ x: 4, y: 2 }, 2)).toEqual([
      { x: 4, y: 2 },
      { x: 5, y: 2 },
      { x: 4, y: 3 },
      { x: 5, y: 3 },
    ]);
  });

  it("size 3 is a 3 × 3 square centred on the pixel", () => {
    expect(brushPixels({ x: 4, y: 2 }, 3)).toEqual([
      { x: 3, y: 1 },
      { x: 4, y: 1 },
      { x: 5, y: 1 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
      { x: 5, y: 2 },
      { x: 3, y: 3 },
      { x: 4, y: 3 },
      { x: 5, y: 3 },
    ]);
  });
});

describe("interpolation between pointer events", () => {
  it("a fast horizontal drag leaves no gap", () => {
    expect(linePixels({ x: 0, y: 0 }, { x: 4, y: 0 })).toEqual([0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })));
  });

  it("a steep diagonal touches one pixel per row, each next to the last", () => {
    const line = linePixels({ x: 0, y: 0 }, { x: 2, y: 4 });
    expect(line.map((p) => p.y)).toEqual([0, 1, 2, 3, 4]);
    expect(line.at(-1)).toEqual({ x: 2, y: 4 });
    expect(line.every((p, i) => i === 0 || Math.abs(p.x - line[i - 1].x) <= 1)).toBe(true);
  });

  it("runs backwards as well as forwards", () => {
    expect(linePixels({ x: 3, y: 1 }, { x: 0, y: 1 })).toEqual([3, 2, 1, 0].map((x) => ({ x, y: 1 })));
  });

  it("a segment paints every pixel the brush passes over", () => {
    const grid = paintSegment(blank(6, 1), { x: 0, y: 0 }, { x: 5, y: 0 }, 1, "#ff0000");
    expect(rows(grid)).toEqual(["rrrrrr"]);
  });
});

describe("painting", () => {
  it("a brush writes its colour", () => {
    expect(rows(paintGrid(blank(3, 2), [{ x: 1, y: 1 }], "#ff0000"))).toEqual(["...", ".r."]);
  });

  it("the eraser writes transparent", () => {
    const red = paintGrid(blank(2, 1), [{ x: 0, y: 0 }], "#ff0000");
    expect(rows(paintGrid(red, [{ x: 0, y: 0 }], null))).toEqual([".."]);
  });

  it("size 3 at a corner paints only the pixels on the canvas", () => {
    const grid = paintGrid(blank(3, 3), brushPixels({ x: 0, y: 0 }, 3), "#ff0000");
    expect(rows(grid)).toEqual(["rr.", "rr.", "..."]);
  });

  it("painting what is already there returns the same grid", () => {
    const red = paintGrid(blank(2, 1), [{ x: 0, y: 0 }], "#ff0000");
    expect(paintGrid(red, [{ x: 0, y: 0 }], "#ff0000")).toBe(red);
  });
});

describe("fill", () => {
  it("fills the four-connected region", () => {
    // A red wall at column 1 keeps the right side unfilled; the diagonal gap doesn't leak.
    let grid = paintGrid(
      blank(3, 3),
      [
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 2 },
      ],
      "#ff0000",
    );
    grid = strokeFill(grid, { x: 0, y: 0 }, "#0000ff");
    expect(rows(grid)).toEqual(["br.", "br.", "r.."]);
  });

  it("fills to the canvas edge from a pixel on it", () => {
    expect(rows(strokeFill(blank(3, 1), { x: 2, y: 0 }, "#00ff00"))).toEqual(["ggg"]);
  });

  it("fills a transparent region inside a painted one", () => {
    let grid = paintGrid(
      blank(3, 1),
      [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
      ],
      "#ff0000",
    );
    grid = strokeFill(grid, { x: 1, y: 0 }, "#0000ff");
    expect(rows(grid)).toEqual(["rbr"]);
  });

  it("a fill outside the canvas changes nothing", () => {
    const grid = blank(2, 2);
    expect(strokeFill(grid, { x: 5, y: 0 }, "#ff0000")).toBe(grid);
  });
});

describe("pick colour", () => {
  it("picks a painted pixel's colour", () => {
    const grid = paintGrid(blank(2, 1), [{ x: 1, y: 0 }], "#0000ff");
    expect(pickColor(grid, { x: 1, y: 0 }, [])).toBe("#0000ff");
  });

  it("picks the shape's colour under a transparent pixel", () => {
    expect(pickColor(blank(4, 4), { x: 2, y: 2 }, [{ box: { x: 1, y: 1, w: 3, h: 3 }, color: "#00ff00" }])).toBe(
      "#00ff00",
    );
  });

  it("picks the painted pixel over a shape (pixels are on top)", () => {
    const grid = paintGrid(blank(4, 4), [{ x: 2, y: 2 }], "#ff0000");
    expect(pickColor(grid, { x: 2, y: 2 }, [{ box: { x: 0, y: 0, w: 4, h: 4 }, color: "#00ff00" }])).toBe("#ff0000");
  });

  it("picks nothing on a transparent pixel with no shape under it", () => {
    expect(pickColor(blank(2, 2), { x: 0, y: 0 }, [])).toBeNull();
  });

  it("picks the top-most shape (the last listed)", () => {
    const shapes = [
      { box: { x: 0, y: 0, w: 4, h: 4 }, color: "#ff0000" },
      { box: { x: 0, y: 0, w: 4, h: 4 }, color: "#0000ff" },
    ];
    expect(pickColor(blank(4, 4), { x: 1, y: 1 }, shapes)).toBe("#0000ff");
  });
});

describe("committing a stroke", () => {
  const canvas = (content: Canvas["content"]): Canvas => ({
    id: "canvas1",
    area: { row: 1, col: 1, rows: 1, cols: 1 },
    content,
  });

  it("reuses the palette key of a colour already there", () => {
    const grid = paintGrid(
      blank(2, 1),
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      "#ff0000",
    );
    const result = commitPaint(canvas({ size: [2, 1], palette: { z: "#ff0000" }, pixels: ["z."] }), grid, [2, 1]);
    expect(result).toEqual({ ok: true, content: { size: [2, 1], palette: { z: "#ff0000" }, pixels: ["zz"] } });
  });

  it("adds a new colour under a free key", () => {
    const grid = paintGrid(
      decodePixels({ palette: { z: "#ff0000" }, pixels: ["z."] }, 2, 1),
      [{ x: 1, y: 0 }],
      "#0000ff",
    );
    const result = commitPaint(canvas({ size: [2, 1], palette: { z: "#ff0000" }, pixels: ["z."] }), grid, [2, 1]);
    expect(result.ok && result.content.pixels).toEqual(["za"]);
  });

  it("pins the content's size on a canvas that had none", () => {
    const grid = paintGrid(blank(3, 2), [{ x: 0, y: 0 }], "#ff0000");
    const result = commitPaint(canvas({ shapes: [] }), grid, [3, 2]);
    expect(result.ok && result.content.size).toEqual([3, 2]);
  });

  it("takes the 62nd colour", () => {
    const grid = blank(62, 1).map((row) => row.map((_, x) => `#0000${x.toString(16).padStart(2, "0")}`));
    expect(commitPaint(canvas(null), grid, [62, 1]).ok).toBe(true);
  });

  it("does not pin a size past 128: the hub draws such content at the canvas's own size", () => {
    const grid = paintGrid(blank(128, 55), [{ x: 2, y: 3 }], "#ff0000");
    const result = commitPaint(canvas({ shapes: [] }), grid, [143, 55]);
    expect(result.ok && result.content.size).toBeUndefined();
  });

  it("refuses a colour when every palette key is held for an expression's use", () => {
    // A shape or background bound to an expression may resolve to any key, so all are kept.
    const keys = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const palette = Object.fromEntries([...keys].map((k, i) => [k, `#0000${i.toString(16).padStart(2, "0")}`]));
    const grid = paintGrid(blank(2, 1), [{ x: 0, y: 0 }], "#ffffff");
    expect(commitPaint(canvas({ background: "{{weather.color}}", palette }), grid, [2, 1])).toEqual({
      ok: false,
      reason: "tooManyColors",
    });
  });

  it("refuses the 63rd colour", () => {
    const grid = blank(63, 1).map((row) => row.map((_, x) => `#0000${x.toString(16).padStart(2, "0")}`));
    expect(commitPaint(canvas(null), grid, [63, 1])).toEqual({ ok: false, reason: "tooManyColors" });
  });
});
