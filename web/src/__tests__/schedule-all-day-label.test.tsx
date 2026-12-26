// B11: an open-ended entry runs to the end of its day (ScheduleEntry
// docstring), so one starting at 12:00 AM fills the day. Every view says so
// the same way, "All day", instead of "12:00 AM – 12:00 AM" in List and the
// gap card and "to 11:59 PM" in Week.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ScheduleAgenda } from "@/components/schedule/schedule-agenda";
import { ScheduleWorkspace } from "@/components/schedule/schedule-workspace";
import type { Page, ScheduleEntry } from "@/lib/api";

const pages = [
  { id: "morning", name: "Morning page", device_type: "flagship" },
  { id: "fallback", name: "Fallback page", device_type: "flagship" },
] as Page[];
const openAllDay = {
  id: "open",
  page_id: "morning",
  start_time: "00:00",
  end_time: null,
  enabled: true,
  day_pattern: "all",
} as unknown as ScheduleEntry;

function workspace(schedules: ScheduleEntry[]) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ScheduleWorkspace
        view="calendar"
        schedules={schedules}
        pages={pages}
        collections={[]}
        boardId="b1"
        boardName="Kitchen"
        timezone="UTC"
        defaultPageId={null}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleEnabled={vi.fn()}
        onCreate={vi.fn()}
        onSilenceClick={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("an entry or gap that fills the day reads All day (B11)", () => {
  it("in the List and Day agenda", () => {
    render(<ScheduleAgenda date={new Date(2026, 10, 16)} schedules={[openAllDay]} pages={pages} onEdit={vi.fn()} />);
    const row = screen.getByRole("button", { name: /Morning page/ });
    expect(row).toHaveTextContent("All day");
    expect(row).not.toHaveTextContent("12:00 AM – 12:00 AM");
  });

  it("on the gap card", () => {
    render(
      <ScheduleAgenda
        date={new Date(2026, 10, 16)}
        schedules={[]}
        pages={pages}
        defaultPageId="fallback"
        gaps={[{ start_time: "00:00", end_time: "23:59", days: ["monday"] }]}
        onEdit={vi.fn()}
      />,
    );
    expect(screen.getByText(/^All day · Default page$/)).toBeInTheDocument();
    expect(screen.queryByText(/12:00 AM – 12:00 AM/)).not.toBeInTheDocument();
  });

  it("in the Week inspector", () => {
    workspace([openAllDay]);
    fireEvent.click(screen.getAllByRole("button", { name: /Morning page/ })[0]);
    expect(screen.getByText(/^All day · Kitchen$/)).toBeInTheDocument();
  });

  it("an open-ended entry from 9:00 AM ends at 12:00 AM in Week, as in List, not 11:59 PM", () => {
    workspace([{ ...openAllDay, start_time: "09:00" }]);
    fireEvent.click(screen.getAllByRole("button", { name: /Morning page/ })[0]);
    expect(screen.getByText("9:00 AM – 12:00 AM · Kitchen")).toBeInTheDocument();
    expect(screen.queryByText(/11:59 PM/)).not.toBeInTheDocument();
  });
});
