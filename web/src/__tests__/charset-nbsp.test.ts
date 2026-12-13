import { describe, expect, it } from "vitest";

import type { CharsetIssue } from "@/lib/api";
import { drawnDifferently } from "@/lib/charset-issues";

// LED-A (FiestaUI#455 follow-up): the kit once wrote every typed space as
// U+00A0. Pages saved before its fix keep those until edited, and the hub
// reports each as a cell the board "can't show". A no-break space is a space.

const cell = (value: string, col: number): CharsetIssue => ({
  row: 0,
  col,
  token: { type: "char", value },
  reason: "char",
  fallback: { type: "char", value: " " },
});

describe("charset warnings and U+00A0", () => {
  it("drops a no-break space: an old page's spaces never warn", () => {
    expect(drawnDifferently([cell(" ", 4), cell(" ", 9)], ["Good morning all"])).toEqual([]);
  });

  it("keeps a real substitution on the same line", () => {
    const accent = cell("é", 3);
    expect(drawnDifferently([cell(" ", 4), accent], ["Café hours"])).toEqual([accent]);
  });
});
