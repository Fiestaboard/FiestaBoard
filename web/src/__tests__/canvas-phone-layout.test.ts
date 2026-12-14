// Canvas stage A1 (spec "Phone: layout by rule", M1): header 52, the stage
// takes what's left (at least 240), the sheet is 120 / 172 / at most 40% and
// gives way first, the bar 64, then the safe area.
import { describe, expect, it } from "vitest";

import { phoneLayout, phoneTextLayout } from "@/components/canvas-editor/canvas-phone-shell";

describe("the phone's canvas layout", () => {
  it("at 390 × 664 with a 34 px safe area: a 172 px peek sheet leaves the stage 342", () => {
    expect(phoneLayout({ viewport: 664, safeArea: 34, sheet: "peek" })).toEqual({ stage: 342, sheet: 172 });
  });

  it("at 844 the same rule gives the stage 522", () => {
    expect(phoneLayout({ viewport: 844, safeArea: 34, sheet: "peek" })).toEqual({ stage: 522, sheet: 172 });
  });

  it("the sheet gives way to one row before the stage drops under 240", () => {
    // 560 - 52 - 64 - 34 = 410: a 172 sheet would leave 238.
    expect(phoneLayout({ viewport: 560, safeArea: 34, sheet: "peek" })).toEqual({ stage: 290, sheet: 120 });
  });

  it("never lets the sheet pass 40% of the viewport", () => {
    expect(phoneLayout({ viewport: 400, safeArea: 0, sheet: "row" }).sheet).toBeLessThanOrEqual(160);
  });

  it("with no sheet the stage has all the room", () => {
    expect(phoneLayout({ viewport: 664, safeArea: 34, sheet: "none" })).toEqual({ stage: 514, sheet: 0 });
  });
});

// Canvas stage B (4.13, 4.14): typing never hides the board. The header, the
// switch and the bar go; the sheet is one 56 px input row; the variable list
// takes the keyboard's place; searching it brings the keyboard back over a
// 160 px stage.
describe("the phone's layout while text is typed", () => {
  it("with the keyboard up (390 × 328 left): the input row is 56 and the stage 272", () => {
    expect(phoneTextLayout({ viewport: 328, safeArea: 0, mode: "typing", keyboard: true })).toEqual({
      stage: 272,
      sheet: 56,
    });
  });

  it("the variable list takes the keyboard's 336 under the input row, the stage keeping its 272", () => {
    expect(phoneTextLayout({ viewport: 664, safeArea: 0, mode: "list", keyboard: false })).toEqual({
      stage: 272,
      sheet: 392,
    });
  });

  it("searching the list over the keyboard leaves the stage 160", () => {
    expect(phoneTextLayout({ viewport: 328, safeArea: 0, mode: "search", keyboard: true })).toEqual({
      stage: 160,
      sheet: 168,
    });
  });

  it("without the keyboard the input row sits above the safe area", () => {
    expect(phoneTextLayout({ viewport: 664, safeArea: 34, mode: "typing", keyboard: false })).toEqual({
      stage: 574,
      sheet: 56,
    });
  });

  it("while the keyboard is still leaving for the list, the stage keeps the typing layout", () => {
    expect(phoneTextLayout({ viewport: 328, safeArea: 0, mode: "list", keyboard: true })).toEqual({
      stage: 272,
      sheet: 56,
    });
  });
});
