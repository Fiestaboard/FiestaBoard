import { describe, expect, it } from "vitest";

import { cutCells, stoppedCells } from "@/components/complex-editing/preview-cut-markers";

describe("cutCells (BB-E-10)", () => {
  const overflow = (line: number, cut = 2) => ({ line, columns: 22 + cut, maxColumns: 22, cut });
  it("marks the last tile of each cut row", () => {
    expect(cutCells([overflow(4), overflow(1, 5)], 6, 22, [])).toEqual([
      { line: 4, cut: 2, row: 3, col: 21 },
      { line: 1, cut: 5, row: 0, col: 21 },
    ]);
  });
  it("skips a wrapping line and a line below the board", () => {
    expect(cutCells([overflow(2), overflow(7)], 6, 22, [false, true])).toEqual([]);
  });
});

describe("cutCells · measured today (Z-1)", () => {
  const longest = { line: 1, columns: 31, maxColumns: 22, cut: 9 };
  it("marks nothing on a line that fits today", () => {
    expect(cutCells([longest], 6, 22, [], () => 15)).toEqual([]);
  });
  it("counts what is cut today on a line cut today", () => {
    expect(cutCells([longest], 6, 22, [], () => 26)).toEqual([{ line: 1, cut: 4, row: 0, col: 21 }]);
  });
});

describe("stoppedCells (FABLE-2687 B)", () => {
  it("marks the last tile a grown wrapped value has, counting what doesn't show", () => {
    const lines = ["NOW {{countdown.event_name}} {{date_time.year}}", "OK", "", "", "", ""];
    const report = { line: 1, widest: 22, rows_wanted: 2, rows_shown: 1, hidden: ["2026"] };
    expect(stoppedCells(lines, [true], 6, 22, [report])).toEqual([{ line: 1, cut: 4, row: 0, col: 21 }]);
  });
});
