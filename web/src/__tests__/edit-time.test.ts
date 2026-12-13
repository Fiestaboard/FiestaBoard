import { describe, expect, it } from "vitest";

import { editTimeTitle, formatEditTime, formatBoardClock } from "@/lib/edit-time";

const words = {
  justNow: () => "just now",
  minutesAgo: (count: number) => `${count} min ago`,
  yesterday: (time: string) => `yesterday ${time}`,
};
// 6:15 AM local on Nov 28.
const now = new Date(2026, 10, 28, 6, 15);
const at = (h: number, m: number, day = 28, month = 10, year = 2026) => new Date(year, month, day, h, m);
const fmt = (date: Date | string) => formatEditTime(date, { locale: "en-US", now, words });

describe("formatEditTime (UX-1-3)", () => {
  it("says just now inside a minute, and for a clock slightly ahead", () => {
    expect(fmt(new Date(now.getTime() - 20_000))).toBe("just now");
    expect(fmt(new Date(now.getTime() + 5_000))).toBe("just now");
  });

  it("counts minutes within the hour", () => {
    expect(fmt(at(6, 13))).toBe("2 min ago");
    expect(fmt(at(5, 16))).toBe("59 min ago");
  });

  it("gives the clock time earlier today", () => {
    expect(fmt(at(5, 10))).toBe("5:10 AM");
  });

  it("names yesterday, so yesterday's 7:16 AM never reads as later than now", () => {
    expect(fmt(at(7, 16, 27))).toBe("yesterday 7:16 AM");
  });

  it("gives a short date before yesterday, with the year only when it differs", () => {
    expect(fmt(at(7, 16, 20))).toBe("Nov 20, 7:16 AM");
    expect(fmt(at(7, 16, 20, 10, 2025))).toBe("Nov 20, 2025, 7:16 AM");
  });

  it("accepts an ISO string and returns an unparseable one as is", () => {
    expect(fmt(at(6, 13).toISOString())).toBe("2 min ago");
    expect(fmt("not a date")).toBe("not a date");
  });

  it("titles the time with the full date", () => {
    expect(editTimeTitle(at(7, 16, 27), "en-US")).toBe("Friday, November 27, 2026 at 7:16 AM");
  });
});

// F8-6: a time read on the hub's clock says whose clock it is when this device's
// zone reads it differently ("as of 9:06 PM (Den TV’s time)"), and nothing more
// when the two agree.
describe("formatBoardClock (F8-6)", () => {
  const at = new Date("2026-12-13T05:06:00Z");
  const suffix = (time: string, board: string) => `${time} (${board}’s time)`;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const other = device === "Asia/Tokyo" ? "America/Los_Angeles" : "Asia/Tokyo";

  it("names the board's clock when the zones read the instant differently", () => {
    const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: other }).format(at);
    expect(formatBoardClock(at, "en-US", other, "Den TV", suffix)).toBe(`${time} (Den TV’s time)`);
  });

  it("says the time alone where the device's clock agrees, or with no board to name", () => {
    const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(at);
    expect(formatBoardClock(at, "en-US", device, "Den TV", suffix)).toBe(time);
    expect(formatBoardClock(at, "en-US", other, null, suffix)).not.toContain("’s time");
  });
});
