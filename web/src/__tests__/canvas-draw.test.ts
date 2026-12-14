// Canvas stage B: what a drag (or a click) with a draw tool armed writes, and
// where the Text tool's caret sits. Pure: the stage calls these.
import { describe, expect, it } from "vitest";

import { DEFAULT_DRAW_COLORS, defaultDrawnShape, drawnShape, pixelAt } from "@/lib/canvas-draw";
import { charsThatFit, shapeBox, type StageMap, textCaret, textLines } from "@/lib/canvas-stage-shapes";

const RED = "#ff0000";

describe("drawnShape: a rectangle from the drag's two corners", () => {
  it("covers both pressed pixels dragging down-right", () => {
    expect(drawnShape("rect", { x: 4.2, y: 2.9 }, { x: 15.7, y: 7.1 }, {}, RED)).toEqual({
      type: "rect",
      x: 4,
      y: 2,
      w: 12,
      h: 6,
      fill: RED,
    });
  });
  it("is the same rectangle dragging up-left", () => {
    expect(drawnShape("rect", { x: 15.5, y: 7.5 }, { x: 4.5, y: 2.5 }, {}, RED)).toEqual({
      type: "rect",
      x: 4,
      y: 2,
      w: 12,
      h: 6,
      fill: RED,
    });
  });
  it("normalises a drag up-right", () => {
    expect(drawnShape("rect", { x: 4, y: 7 }, { x: 15, y: 2 }, {}, RED)).toMatchObject({ x: 4, y: 2, w: 12, h: 6 });
  });
  it("normalises a drag down-left", () => {
    expect(drawnShape("rect", { x: 15, y: 2 }, { x: 4, y: 7 }, {}, RED)).toMatchObject({ x: 4, y: 2, w: 12, h: 6 });
  });
  it("is one pixel for a drag that stays in one pixel", () => {
    expect(drawnShape("rect", { x: 3.1, y: 3.1 }, { x: 3.9, y: 3.9 }, {}, RED)).toMatchObject({ w: 1, h: 1 });
  });
  it("keeps its corners past the canvas's edge (it is clipped, not cut)", () => {
    expect(drawnShape("rect", { x: 30, y: 10 }, { x: 44.5, y: 30.5 }, {}, RED)).toMatchObject({
      x: 30,
      y: 10,
      w: 15,
      h: 21,
    });
  });
  it("is a square with Shift, the longer side, grown from the press", () => {
    expect(drawnShape("rect", { x: 4, y: 2 }, { x: 15, y: 7 }, { shift: true }, RED)).toMatchObject({
      x: 4,
      y: 2,
      w: 12,
      h: 12,
    });
  });
  it("grows a Shift square up-left from the press", () => {
    expect(drawnShape("rect", { x: 15, y: 13 }, { x: 4, y: 10 }, { shift: true }, RED)).toMatchObject({
      x: 4,
      y: 2,
      w: 12,
      h: 12,
    });
  });
  it("fills a rectangle and gives it no stroke", () => {
    const shape = drawnShape("rect", { x: 0, y: 0 }, { x: 3, y: 3 }, {}, "#00ff00");
    expect(shape).toMatchObject({ fill: "#00ff00" });
    expect(shape).not.toHaveProperty("stroke");
  });
});

describe("drawnShape: an ellipse in the drag's rectangle", () => {
  it("is centred in the dragged pixels", () => {
    expect(drawnShape("ellipse", { x: 4, y: 2 }, { x: 15, y: 7 }, {}, RED)).toEqual({
      type: "ellipse",
      cx: 10,
      cy: 5,
      rx: 6,
      ry: 3,
      fill: RED,
    });
  });
  it("paints exactly the dragged pixels' box", () => {
    const shape = drawnShape("ellipse", { x: 15, y: 7 }, { x: 4, y: 2 }, {}, RED) as unknown as Record<
      string,
      number | string
    >;
    expect(shapeBox("ellipse", shape, [40, 24])).toEqual({ x: 4, y: 2, w: 12, h: 6 });
  });
  it("is a circle with Shift", () => {
    expect(drawnShape("ellipse", { x: 4, y: 2 }, { x: 11, y: 5 }, { shift: true }, RED)).toEqual({
      type: "circle",
      cx: 8,
      cy: 6,
      r: 4,
      fill: RED,
    });
  });
  it("draws a Shift circle up-left from the press", () => {
    const shape = drawnShape("ellipse", { x: 11, y: 9 }, { x: 8, y: 2 }, { shift: true }, RED) as unknown as Record<
      string,
      number | string
    >;
    expect(shape.type).toBe("circle");
    expect(shapeBox("circle", shape, [40, 24])).toEqual({ x: 4, y: 2, w: 8, h: 8 });
  });
});

describe("drawnShape: a line between the pressed pixels", () => {
  it("runs from the press to the release, one pixel wide", () => {
    expect(drawnShape("line", { x: 2.5, y: 9.5 }, { x: 20.2, y: 3.8 }, {}, RED)).toEqual({
      type: "line",
      x1: 2,
      y1: 9,
      x2: 20,
      y2: 3,
      width: 1,
      stroke: RED,
    });
  });
  it("strokes a line and gives it no fill", () => {
    expect(drawnShape("line", { x: 0, y: 0 }, { x: 5, y: 0 }, {}, RED)).not.toHaveProperty("fill");
  });
});

describe("defaultDrawnShape: a click places the kind's default at the pixel", () => {
  it("is a 10 × 6 rectangle from the pixel", () => {
    expect(defaultDrawnShape("rect", { x: 7.6, y: 3.2 }, RED)).toEqual({
      type: "rect",
      x: 7,
      y: 3,
      w: 10,
      h: 6,
      fill: RED,
    });
  });
  it("is an ellipse 10 × 6 (rx 5, ry 3) whose box starts at the pixel", () => {
    const shape = defaultDrawnShape("ellipse", { x: 7, y: 3 }, RED);
    expect(shape).toEqual({ type: "ellipse", cx: 12, cy: 6, rx: 5, ry: 3, fill: RED });
    expect(shapeBox("ellipse", shape as unknown as Record<string, number | string>, [40, 24])).toEqual({
      x: 7,
      y: 3,
      w: 10,
      h: 6,
    });
  });
  it("is a 10-pixel horizontal line from the pixel", () => {
    expect(defaultDrawnShape("line", { x: 7, y: 3 }, RED)).toEqual({
      type: "line",
      x1: 7,
      y1: 3,
      x2: 16,
      y2: 3,
      width: 1,
      stroke: RED,
    });
  });
});

describe("the default colours", () => {
  // As Layers "+ Add" starts them.
  it("fill a rectangle red", () => expect(DEFAULT_DRAW_COLORS.rect).toBe("#ff0000"));
  it("fill an ellipse blue", () => expect(DEFAULT_DRAW_COLORS.ellipse).toBe("#00aaff"));
  it("stroke a line white", () => expect(DEFAULT_DRAW_COLORS.line).toBe("#ffffff"));
  it("write text white", () => expect(DEFAULT_DRAW_COLORS.text).toBe("#ffffff"));
});

describe("pixelAt: the content pixel under a panel point", () => {
  const map: StageMap = { x0: 6, y0: 3, scale: 3, fit: { x: 0, y: 0, width: 10, height: 8 }, content: [10, 8] };
  it("counts canvas pixels at scale 3", () => {
    // Panel x 6 + 3·4 = 18 is the left edge of canvas pixel 4; 20.9 is still inside it.
    expect(pixelAt(map, 20.9, 3 + 3 * 2 + 0.5)).toEqual({ x: 4, y: 2 });
  });
  it("is the next pixel at its left edge", () => {
    expect(pixelAt(map, 21, 3)).toEqual({ x: 5, y: 0 });
  });
});

describe("textLines and the caret (raster text_lines, R8)", () => {
  it("starts a left text at round(x)", () => {
    expect(textLines({ x: 2.5, y: 1, text: "ABC", font: "5x7" })[0]).toMatchObject({ left: 3, width: 17 });
  });
  it("ends a right text just before x", () => {
    expect(textLines({ x: 30, y: 1, text: "ABC", font: "5x7", align: "right" })[0]).toMatchObject({ left: 13 });
  });
  it("starts a centred odd-width text floor(width / 2) before x", () => {
    // 3 chars of 3×5: 3·4 − 1 = 11 wide, floor(11 / 2) = 5.
    expect(textLines({ x: 20, y: 1, text: "ABC", font: "3x5", align: "center" })[0]).toMatchObject({
      left: 15,
      width: 11,
    });
  });
  it("puts the caret in the column after the last glyph", () => {
    expect(textCaret({ x: 4, y: 2, text: "ABC", font: "5x7" })).toEqual({ x: 21, y: 2, w: 1, h: 7 });
  });
  it("puts an empty text's caret at x", () => {
    expect(textCaret({ x: 4, y: 2, text: "", font: "3x5" })).toEqual({ x: 4, y: 2, w: 1, h: 5 });
  });
  it("keeps a right text's caret at x as it grows leftward", () => {
    expect(textCaret({ x: 30, y: 2, text: "AB", font: "5x7", align: "right" }).x).toBe(30);
  });
});

describe("charsThatFit before the content's edge", () => {
  it("counts the room right of a left text", () => {
    // 40 − 4 = 36 pixels; a 5×7 character advances 6 and the last needs no gap: 37 / 6 → 6.
    expect(charsThatFit({ x: 4, font: "5x7" }, 40)).toBe(6);
  });
  it("counts the room left of a right text", () => {
    expect(charsThatFit({ x: 12, font: "5x7", align: "right" }, 40)).toBe(2);
  });
  it("counts the narrower side twice for a centred text", () => {
    expect(charsThatFit({ x: 10, font: "3x5", align: "center" }, 40)).toBe(5);
  });
  it("is 0 past the edge", () => {
    expect(charsThatFit({ x: 45, font: "5x7" }, 40)).toBe(0);
  });
});
