// B10: a sunrise/sunset entry is marked as one wherever it is listed, and
// without a location its times are said to be the saved fallback, never as
// if they were today's sunrise ("Today: 09:00").
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ScheduleAgenda } from "@/components/schedule/schedule-agenda";
import { ScheduleEntryAdapter } from "@/components/schedule/schedule-entry-adapter";
import type { Page, ScheduleEntry } from "@/lib/api";

vi.mock("@/components/current-board-context", () => ({
  useCurrentBoard: () => ({ currentBoard: { id: "b1", name: "Kitchen", device_type: "flagship" } }),
}));

const pages = [{ id: "morning", name: "Morning page", device_type: "flagship" }] as Page[];
const sunrise = {
  id: "sun",
  page_id: "morning",
  start_type: "sunrise",
  start_sun_offset: 0,
  start_time: "09:00",
  resolved_start_time: "09:00",
  end_time: "17:00",
  end_type: "fixed",
  enabled: true,
  day_pattern: "all",
} as ScheduleEntry;

describe("solar entries (B10)", () => {
  it("are marked in the agenda when today's sun times are known", () => {
    render(
      <ScheduleAgenda
        date={new Date(2026, 10, 16)}
        schedules={[sunrise]}
        pages={pages}
        onEdit={vi.fn()}
        sunTimesMap={{ "2026-11-16": { sunrise: "06:45", sunset: "16:50" } }}
      />,
    );
    expect(screen.getByRole("button", { name: /Morning page/ })).toHaveTextContent("Starts at sunrise");
  });

  it("say they need a location and which fallback they use in the agenda", () => {
    render(
      <ScheduleAgenda
        date={new Date(2026, 10, 16)}
        schedules={[sunrise]}
        pages={pages}
        onEdit={vi.fn()}
        sunUnavailable
      />,
    );
    expect(screen.getByRole("button", { name: /Morning page/ })).toHaveTextContent(
      "Sunrise (needs a location) · using 9:00 AM",
    );
  });

  it("never call the fallback today's time in the edit sheet when there is no location", () => {
    render(
      <ScheduleEntryAdapter schedule={sunrise} pages={pages} onSubmit={vi.fn()} onCancel={vi.fn()} sunUnavailable />,
    );
    expect(screen.getByText("Sunrise (needs a location) · using 09:00")).toBeInTheDocument();
    expect(screen.queryByText("Today: 09:00")).not.toBeInTheDocument();
  });

  it("keep today's resolved time in the edit sheet when the location is set", () => {
    render(<ScheduleEntryAdapter schedule={sunrise} pages={pages} onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText("Today: 09:00")).toBeInTheDocument();
  });
});
