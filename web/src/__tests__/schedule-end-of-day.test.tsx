// An entry that ends at "23:59" (the latest time the pickers offer) runs
// through the end of its day on the hub, the same as an open-ended entry.
// The calendar draws it to the end of the day and labels its end 12:00 AM,
// not 11:59 PM.
import { render, screen } from "@testing-library/react";
import { endOfDay, startOfWeek } from "date-fns";
import type { EventProps } from "react-big-calendar";
import { describe, expect, it } from "vitest";

import { ScheduleEvent } from "@/components/schedule/schedule-event";
import type { Page, ScheduleEntry } from "@/lib/api";
import { type CalendarEvent, scheduleToCalendarEvents } from "@/lib/schedule-calendar";

const WEEK_START = startOfWeek(new Date(2025, 0, 5), { weekStartsOn: 0 });
const pages = [{ id: "page1", name: "Night Page", device_type: "flagship" }] as Page[];
const entry = (end: string | null) =>
  ({
    id: "sched-1",
    page_id: "page1",
    start_time: "20:00",
    end_time: end,
    day_pattern: "all",
    enabled: true,
    created_at: "2025-01-01T00:00:00Z",
  }) as ScheduleEntry;

describe('an entry ending "23:59" runs to the end of the day', () => {
  it("ends its calendar event at the end of the day, like an open-ended entry", () => {
    const events = scheduleToCalendarEvents(entry("23:59"), WEEK_START, pages);
    expect(events).toHaveLength(7);
    for (const event of events) expect(event.end.getTime()).toBe(endOfDay(event.start).getTime());
  });

  it("labels the end 12:00am in the week calendar, not 11:59pm", () => {
    const [event] = scheduleToCalendarEvents(entry("23:59"), WEEK_START, pages);
    render(<ScheduleEvent {...({ event, title: event.title } as unknown as EventProps<CalendarEvent>)} />);
    expect(screen.getByText("8:00pm - 12:00am")).toBeInTheDocument();
    expect(screen.queryByText(/11:59pm/)).not.toBeInTheDocument();
  });

  it("labels an open-ended entry's end 12:00am too", () => {
    const [event] = scheduleToCalendarEvents(entry(null), WEEK_START, pages);
    render(<ScheduleEvent {...({ event, title: event.title } as unknown as EventProps<CalendarEvent>)} />);
    expect(screen.getByText("8:00pm - 12:00am")).toBeInTheDocument();
  });
});
