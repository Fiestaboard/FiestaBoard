// B14: a collection's duration reads as people say it: "2 min 15 sec", not "135 sec".
import { describe, expect, it } from "vitest";

import { formatDurationLabel } from "@/components/collection-schedule";

describe("formatDurationLabel (B14)", () => {
  it("splits seconds past a minute into minutes and seconds", () => {
    expect(formatDurationLabel(135, "en")).toBe("2 min 15 sec");
  });
  it("splits a mixed hour into hours, minutes and seconds", () => {
    expect(formatDurationLabel(3725, "en")).toBe("1 hr 2 min 5 sec");
  });
  it("keeps whole units as one part", () => {
    expect(formatDurationLabel(2400, "en")).toBe("40 min");
    expect(formatDurationLabel(3600, "en")).toBe("1 hr");
    expect(formatDurationLabel(45, "en")).toBe("45 sec");
  });
  it("speaks the reader's language", () => {
    expect(formatDurationLabel(135, "de")).toMatch(/2 Min\.?.*15 Sek\.?/);
  });
});
