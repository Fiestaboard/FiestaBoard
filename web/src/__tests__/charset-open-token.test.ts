import { describe, expect, it } from "vitest";

import type { CharsetIssue } from "@/lib/api";
import { drawnDifferently } from "@/lib/charset-issues";
import { warningsFromCharset } from "@/lib/ide/problems";

// FABLE-2681 S4: while `{{ti` is being typed the board would draw "{" as "_",
// and the editor warned twice that the board can't show "{". An open token at
// the end of its line is half-typed syntax, not text.

const brace = (row: number, col: number): CharsetIssue => ({
  row,
  col,
  token: { type: "char", value: "{" },
  reason: "char",
  fallback: { type: "char", value: "_" },
});

describe("charset warnings and an open {{ token", () => {
  it("drops the braces of a token still being typed at the end of its line", () => {
    expect(drawnDifferently([brace(0, 4), brace(0, 5)], ["NOW {{ti", ""])).toEqual([]);
  });

  it("keeps a brace on a line whose token is closed or absent", () => {
    const issues = [brace(0, 0), brace(1, 0)];
    expect(drawnDifferently(issues, ["{ HI", "{{x}} {"])).toEqual(issues);
  });

  it("keeps warning without the template lines", () => {
    expect(drawnDifferently([brace(0, 4)])).toHaveLength(1);
  });

  it("keeps the Console quiet about the open token too", () => {
    const words = { space: "space", dropped: (from: string) => `${from} dropped` };
    expect(warningsFromCharset([brace(0, 4)], words, ["NOW {{"])).toEqual([]);
  });
});
