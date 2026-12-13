import { describe, expect, it } from "vitest";

import type { Canvas } from "@/lib/api";
import { canvasOverflows } from "@/lib/canvas-overflows";
import { overflowCutText } from "@/lib/complex-editing";

// LED-A review (FABLE-2700 must-fix 6): a line cut both as text and by the
// flow canvas. The hub's text check lists it (37 of 32); the canvas render
// measures 43 with the six canvas cells it skips. The card must quote the 11
// cells that don't land, not the 5 past column 32 of the bare text.

const FLOW: Canvas = { id: "logo", area: { row: 1, col: 8, rows: 2, cols: 6 }, text: "flow" };
const LINE = "abcdefghijklmnopqrstuvwxyzwxyz0123456";
const report = { line: 2, widest: 43, cut: true };

describe("canvasOverflows on a line the hub already lists", () => {
  it("takes the canvas render's measure for it", () => {
    const [overflow] = canvasOverflows(
      [{ line: 2, columns: 37, maxColumns: 32, cut: 5 }],
      [FLOW],
      [report],
      ["", LINE],
      32,
      13,
    );
    expect(overflow).toEqual({ line: 2, columns: 43, maxColumns: 32, cut: 11, shown: 26 });
  });

  it("so the card quotes the eleven cells that won't show", () => {
    const [overflow] = canvasOverflows(
      [{ line: 2, columns: 37, maxColumns: 32, cut: 5 }],
      [FLOW],
      [report],
      ["", LINE],
      32,
      13,
    );
    expect(overflowCutText(LINE, overflow.shown ?? overflow.maxColumns)).toBe("wxyz0123456");
  });
});
