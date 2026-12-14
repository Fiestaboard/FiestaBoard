// Canvas stage A1 (spec "Phone: layout by rule", M1): header 52, the stage
// takes what's left (at least 240), the sheet is 120 / 172 / at most 40% and
// gives way first, the bar 64, then the safe area.
import { describe, expect, it } from "vitest";

import { phoneLayout } from "@/components/canvas-editor/canvas-phone-shell";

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
