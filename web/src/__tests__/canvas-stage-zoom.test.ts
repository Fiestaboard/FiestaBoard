// Canvas stage A1 (spec "Zoom rule"): one whole-number rule for desktop and
// phone. Fit shows the whole board with a 24 px margin; below the working
// minimum (4 desktop, 3 touch) the stage opens on the canvas instead.
import { describe, expect, it } from "vitest";

import { fitZoom, openingZoom, stepZoom, zoomOnSelect } from "@/lib/canvas-stage-zoom";

const LED_DEMO = { width: 192, height: 104 }; // 32 × 13 cells of 5×7
const PITCH = { pitchX: 6, pitchY: 8 };
const DEFAULT_CANVAS = { x: 0, y: 0, w: 119, h: 55 }; // 7 × 20 cells

describe("the stage's zoom rule", () => {
  it("fits a 32 × 13 board at 4× on a 916 × 560 desktop stage", () => {
    expect(fitZoom({ width: 916, height: 560 }, LED_DEMO)).toBe(4);
    expect(
      openingZoom({
        stage: { width: 916, height: 560 },
        board: LED_DEMO,
        canvas: DEFAULT_CANVAS,
        pitch: PITCH,
        touch: false,
      }),
    ).toEqual({
      zoom: 4,
      on: "board",
    });
  });

  it("falls back to the canvas at the touch minimum, 3×, on a 390-wide phone stage", () => {
    expect(fitZoom({ width: 390, height: 342 }, LED_DEMO)).toBe(1);
    expect(
      openingZoom({
        stage: { width: 390, height: 342 },
        board: LED_DEMO,
        canvas: DEFAULT_CANVAS,
        pitch: PITCH,
        touch: true,
      }),
    ).toEqual({
      zoom: 3,
      on: "canvas",
    });
  });

  it("opens on a small canvas at the largest zoom (up to 8×) that fits it and a cell around it", () => {
    const small = { x: 0, y: 0, w: 17, h: 7 }; // 3 × 1 cells
    expect(
      openingZoom({ stage: { width: 390, height: 342 }, board: LED_DEMO, canvas: small, pitch: PITCH, touch: true }),
    ).toEqual({
      zoom: 8,
      on: "canvas",
    });
  });

  it("with no canvas yet, a phone stage opens the board at the touch minimum, not at 1× (4.20)", () => {
    expect(
      openingZoom({ stage: { width: 390, height: 376 }, board: LED_DEMO, canvas: null, pitch: PITCH, touch: true }),
    ).toEqual({ zoom: 3, on: "board" });
  });

  it("selecting the canvas returns to Fit only when Fit is at least 2×", () => {
    expect(zoomOnSelect(3, 1)).toBe(3);
    expect(zoomOnSelect(6, 2)).toBe(2);
    expect(zoomOnSelect(6, 4)).toBe(4);
  });

  it("steps in whole numbers between 1× and 8×", () => {
    expect(stepZoom(4, 1)).toBe(5);
    expect(stepZoom(8, 1)).toBe(8);
    expect(stepZoom(1, -1)).toBe(1);
    expect(stepZoom(3.6, 0)).toBe(4);
  });
});
