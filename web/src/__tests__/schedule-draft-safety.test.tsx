/**
 * Schedule › the entry sheet and "Move or resize entries" keep what the user
 * typed and never write over newer data.
 *
 * Review 2026-12-16 (source review + runtime confirmation):
 * - X, Escape, Cancel, Back and reload dropped a changed draft silently;
 *   Delete entry → Cancel in the confirmation left the editor closed.
 * - A drag shared the form's success path, so a late drag closed whatever
 *   entry the user had opened since.
 * - The drag grid drew the browser's Sunday week while the header named the
 *   hub's Monday week (and kept doing so after Next).
 * - A drop on another day rewrote the original day's times; a drag sent no
 *   expected_revision; a start-only resize gave an open-ended entry an end.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { type ComponentType, createRef, useEffect, useLayoutEffect } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScheduleEntryAdapter } from "@/components/schedule/schedule-entry-adapter";
import {
  ScheduleEditorBridgeProvider,
  type ScheduleFormHandle,
  useScheduleEditorBridge,
} from "@/components/schedule-editor-bridge-context";
import type { ScheduleStaging } from "@/lib/ai-choreography/types";
import type { ScheduleEntry } from "@/lib/api";
import type { CalendarEvent } from "@/lib/schedule-calendar";

import SchedulePage from "../../app/routes/schedule";
import { server } from "./mocks/server";

vi.unmock("react-router");

type ToastOptions = { action?: { onClick: () => Promise<void> } } & Record<string, unknown>;
const toastIds = vi.hoisted(() => ({ next: 0 }));
const toasts = vi.hoisted(() => ({
  success: vi.fn((_message: unknown, _options?: ToastOptions): string | number => `toast-${++toastIds.next}`),
  error: vi.fn(),
  warning: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toasts }));

const board = vi.hoisted(() => ({
  currentBoardId: "board-1",
  currentBoard: { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
  boards: [{ id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" }],
  // The display list's own answer: loading, or a failed read (FABLE-2717 S1).
  isLoading: false,
  isError: false,
}));
vi.mock("@/components/current-board-context", () => ({ useCurrentBoard: () => board }));

/** The props the drag calendar was last rendered with (the real calendar still renders). */
type CapturedProps = {
  date: Date;
  events: CalendarEvent[];
  onEventDrop: (args: { event: CalendarEvent; start: Date; end: Date }) => void;
  onEventResize: (args: { event: CalendarEvent; start: Date; end: Date }) => void;
  onSelectEvent: (event: CalendarEvent) => void;
};
const dnd = vi.hoisted(() => ({ props: null as unknown }));
vi.mock("react-big-calendar/lib/addons/dragAndDrop", async () => {
  const { createElement } = await import("react");
  return {
    default: (Calendar: ComponentType<Record<string, unknown>>) =>
      function CapturedDnDCalendar(props: Record<string, unknown>) {
        dnd.props = props;
        return createElement(Calendar, props);
      },
  };
});
const calendar = () => dnd.props as CapturedProps;

const monday = {
  id: "mon",
  page_id: "page-a",
  board_id: "board-1",
  start_time: "09:00",
  end_time: "10:00",
  day_pattern: "custom",
  custom_days: ["monday"],
  recurrence_type: "weekly",
  enabled: true,
  start_type: "fixed",
  end_type: "fixed",
  revision: "mon-r1",
  edit_protocol: "schedule-revision-v1",
};
const weekdays = {
  ...monday,
  id: "wkd",
  page_id: "page-b",
  start_time: "14:00",
  end_time: "15:00",
  day_pattern: "weekdays",
  custom_days: null,
  revision: "wkd-r1",
};
const openEnded = {
  ...monday,
  id: "open",
  page_id: "page-c",
  start_time: "20:00",
  end_time: null,
  revision: "open-r1",
};

let schedules: Record<string, unknown>[];
let scheduleReads = 0;
type Write = { method: string; id: string; body: Record<string, unknown> | null };
let writes: Write[];
/** One gate per entry id: a write for it waits until released. */
let holds: Record<string, { release: () => void; promise: Promise<void> }>;
let fail: Record<string, number>;

function hold(id: string) {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  holds[id] = { release, promise };
  return () => act(() => release());
}

beforeEach(() => {
  toastIds.next = 0;
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-16T12:00:00Z") });
  vi.clearAllMocks();
  dnd.props = null;
  localStorage.setItem("schedule-view-mode", "list");
  schedules = [monday, weekdays];
  scheduleReads = 0;
  writes = [];
  holds = {};
  fail = {};
  server.use(
    http.get("/api/settings/all", () =>
      HttpResponse.json({ general: { timezone: "UTC" }, silence_schedule: { config: { enabled: false } } }),
    ),
    http.get("/api/v1/schedules", () => {
      scheduleReads += 1;
      return HttpResponse.json({ schedules, enabled: true, default_page_id: null });
    }),
    http.get("/api/v1/pages", () =>
      HttpResponse.json({
        pages: [
          { id: "page-a", name: "Morning page", device_type: "flagship" },
          { id: "page-b", name: "Afternoon page", device_type: "flagship" },
          { id: "page-c", name: "Evening page", device_type: "flagship" },
        ],
      }),
    ),
    http.post("/api/schedules/validate", () => HttpResponse.json({ overlaps: [], gaps: [] })),
    http.get("/api/settings/location/sun-times", () => HttpResponse.json({ location_configured: false })),
    http.get("/api/settings/location/sun-times-week", () =>
      HttpResponse.json({ location_configured: false, dates: {} }),
    ),
    http.put("/api/v1/schedules/:id", async ({ request, params }) => {
      const id = String(params.id);
      const body = (await request.json()) as Record<string, unknown>;
      writes.push({ method: "PUT", id, body });
      await holds[id]?.promise;
      if (fail[id]) return HttpResponse.json({ detail: "Schedule changed elsewhere" }, { status: fail[id] });
      const current = schedules.find((entry) => entry.id === id)!;
      return HttpResponse.json({ ...current, ...body, revision: `${id}-r2`, warnings: [] });
    }),
    http.delete("/api/v1/schedules/:id", async ({ params }) => {
      const id = String(params.id);
      writes.push({ method: "DELETE", id, body: null });
      await holds[id]?.promise;
      if (fail[id]) return HttpResponse.json({ detail: "disk full" }, { status: fail[id] });
      return HttpResponse.json({ deleted: true });
    }),
  );
});
afterEach(() => vi.useRealTimers());

const bridge = { staging: null as ScheduleStaging | null };
function BridgeProbe() {
  const { staging } = useScheduleEditorBridge();
  useEffect(() => {
    bridge.staging = staging;
  }, [staging]);
  return null;
}

function renderSchedule(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter(
    [
      { path: "/schedule", element: <SchedulePage /> },
      { path: "/other", element: <p>Other page</p> },
    ],
    { initialEntries: ["/schedule"] },
  );
  render(
    <QueryClientProvider client={client}>
      <ScheduleEditorBridgeProvider>
        <BridgeProbe />
        <RouterProvider router={router} />
      </ScheduleEditorBridgeProvider>
    </QueryClientProvider>,
  );
  return router;
}

async function openEntry(name: RegExp) {
  fireEvent.click((await screen.findAllByRole("button", { name }))[0]);
  return screen.findByRole("dialog", { name: "Edit Schedule" });
}
const sheet = () => screen.queryByRole("dialog", { name: /Schedule$/ });
const pattern = (name: string) => screen.getByRole("radio", { name });
const unloadPrevented = () => {
  const event = new Event("beforeunload", { cancelable: true });
  act(() => void window.dispatchEvent(event));
  return event.defaultPrevented;
};

describe("Entry sheet keeps a changed draft", () => {
  it("closes a clean entry with Cancel without asking", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before Cancel drops a change; Keep editing keeps the exact choice", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
  });

  it("asks before Escape drops a change, and Discard closes and forgets it", async () => {
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.keyDown(dialog, { key: "Escape" });
    const ask = await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" });
    // The destructive choice looks destructive, as in Compose (FABLE-2717 S4).
    expect(within(ask).getByRole("button", { name: "Discard changes" })).toHaveAttribute("data-variant", "destructive");
    fireEvent.click(within(ask).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    await openEntry(/Afternoon page/);
    expect(pattern("Mon–Fri")).toHaveAttribute("aria-checked", "true");
    expect(writes).toEqual([]);
  });

  it("asks before the sheet's close button drops a change", async () => {
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
  });

  it("treats a change put back as clean", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(pattern("Mon–Fri"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the editor and its draft when the delete confirmation is cancelled", async () => {
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Schedule" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    expect(writes).toEqual([]);
  });

  it("keeps the editor and its draft when the delete fails", async () => {
    fail.wkd = 500;
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Schedule" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith("disk full"));
    expect(writes).toEqual([{ method: "DELETE", id: "wkd", body: null }]);
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
  });

  it("closes the editor once the entry is deleted", async () => {
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the draft and its protection after a failed save", async () => {
    fail.wkd = 500;
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(await screen.findByText("Schedule changed elsewhere")).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    expect(unloadPrevented()).toBe(true);
  });

  it("asks before leaving the route and the browser before a reload, only while changed", async () => {
    const router = renderSchedule();
    await openEntry(/Afternoon page/);
    expect(unloadPrevented()).toBe(false);
    fireEvent.click(pattern("Sat–Sun"));
    expect(unloadPrevented()).toBe(true);
    act(() => void router.navigate("/other"));
    const ask = await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(router.state.location.pathname).toBe("/schedule");
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(writes[0].body).toMatchObject({ day_pattern: "weekends", expected_revision: "wkd-r1" });
    expect(unloadPrevented()).toBe(false);
    act(() => void router.navigate("/other"));
    expect(await screen.findByText("Other page")).toBeInTheDocument();
  });
});

describe("The AI walkthrough and a user's changed draft", () => {
  it("asks before replacing it, lends no form meanwhile, and its close leaves the draft alone", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    act(() => bridge.staging!.openEntry("mon"));
    expect(await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" })).toBeInTheDocument();
    // Nothing the walkthrough sets can land in the user's draft while it waits.
    act(() => bridge.staging!.setField("day_pattern", "all"));
    act(() => bridge.staging!.close());
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
  });

  it("closes its own staged form without asking", async () => {
    renderSchedule();
    await screen.findAllByRole("button", { name: /Afternoon page/ });
    act(() => bridge.staging!.openEntry("wkd"));
    await screen.findByRole("dialog", { name: "Edit Schedule" });
    act(() => bridge.staging!.setField("day_pattern", "weekends"));
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    act(() => bridge.staging!.close());
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("A late write never closes a different draft", () => {
  it("a form save that finishes after the user moved on leaves the newer draft open", async () => {
    const release = hold("wkd");
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    // While it saves, the user leaves (discarding) and opens another entry.
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Edit Schedule" }), { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    await openEntry(/Morning page/);
    fireEvent.click(pattern("All"));
    release();
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Edit Schedule" })).toBeInTheDocument();
    expect(pattern("All")).toHaveAttribute("aria-checked", "true");
  });

  it("a drag that finishes after the user opened another entry leaves that draft open and intact", async () => {
    localStorage.setItem("schedule-view-mode", "calendar");
    const release = hold("mon");
    renderSchedule();
    fireEvent.click(await screen.findByRole("button", { name: "Move or resize entries" }));
    await waitFor(() => expect(calendar()).not.toBeNull());
    const event = calendar().events.find((item) => item.id.startsWith("mon-"))!;
    act(() =>
      calendar().onEventResize({
        event,
        start: event.start,
        end: new Date(event.end.getTime() + 30 * 60_000),
      }),
    );
    await waitFor(() => expect(writes).toHaveLength(1));
    const other = calendar().events.find((item) => item.id.startsWith("wkd-"))!;
    act(() => calendar().onSelectEvent(other));
    await screen.findByRole("dialog", { name: "Edit Schedule" });
    fireEvent.click(pattern("Sat–Sun"));
    release();
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Edit Schedule" })).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({
      id: "wkd",
      body: expect.objectContaining({ day_pattern: "weekends", expected_revision: "wkd-r1" }),
    });
  });
});

describe("Move or resize entries", () => {
  async function openDrag() {
    localStorage.setItem("schedule-view-mode", "calendar");
    renderSchedule();
    fireEvent.click(await screen.findByRole("button", { name: "Move or resize entries" }));
    await waitFor(() => expect(calendar()).not.toBeNull());
  }
  const day = (date: Date) => date.toISOString().slice(0, 10);

  it("draws the same Monday-first week the header names, and follows Next", async () => {
    schedules = [weekdays, { ...monday, id: "once", recurrence_type: "one_off_date", one_off_date: "2026-12-22" }];
    await openDrag();
    expect(screen.getByText(/December 14\s*–\s*20, 2026/)).toBeInTheDocument();
    const weekDays = () =>
      calendar()
        .events.filter((e) => e.id.startsWith("wkd-"))
        .map((e) => day(e.start));
    expect(weekDays()).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(day(calendar().date) >= "2026-12-14" && day(calendar().date) <= "2026-12-20").toBe(true);
    expect(calendar().events.some((e) => e.id.startsWith("once-"))).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(await screen.findByText(/December 21\s*–\s*27, 2026/)).toBeInTheDocument();
    await waitFor(() => expect(weekDays()[0]).toBe("2026-12-21"));
    expect(day(calendar().date) >= "2026-12-21" && day(calendar().date) <= "2026-12-27").toBe(true);
    expect(
      calendar()
        .events.filter((e) => e.id.startsWith("once-"))
        .map((e) => day(e.start)),
    ).toEqual(["2026-12-22"]);
  });

  it("refuses a drop on another day and says why, writing nothing", async () => {
    await openDrag();
    const event = calendar().events.find((item) => item.id.startsWith("mon-"))!;
    const tuesday = new Date(event.start.getTime() + 24 * 3_600_000 + 2 * 3_600_000);
    act(() => calendar().onEventDrop({ event, start: tuesday, end: new Date(tuesday.getTime() + 3_600_000) }));
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "An entry can only move within its own day here. Edit the entry to change its days.",
      ),
    );
    expect(writes).toEqual([]);
  });

  it("sends the displayed revision and, on a conflict, refreshes and says so", async () => {
    fail.mon = 412;
    await openDrag();
    const reads = scheduleReads;
    const event = calendar().events.find((item) => item.id.startsWith("mon-"))!;
    const later = new Date(event.start.getTime() + 2 * 3_600_000);
    act(() => calendar().onEventDrop({ event, start: later, end: new Date(later.getTime() + 3_600_000) }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({
      method: "PUT",
      id: "mon",
      body: { start_time: "11:00", end_time: "12:00", expected_revision: "mon-r1" },
    });
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        "This entry changed somewhere else. The calendar now shows its latest times.",
      ),
    );
    await waitFor(() => expect(scheduleReads).toBeGreaterThan(reads));
    expect(sheet()).not.toBeInTheDocument();
  });

  it("keeps an open-ended entry open-ended when only its start moves", async () => {
    schedules = [openEnded];
    await openDrag();
    const event = calendar().events.find((item) => item.id.startsWith("open-"))!;
    const earlier = new Date(event.start.getTime() - 3_600_000);
    act(() => calendar().onEventResize({ event, start: earlier, end: event.end }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ start_time: "19:00", expected_revision: "open-r1" });
  });

  it("keeps an open-ended entry open-ended when it is moved", async () => {
    schedules = [openEnded];
    await openDrag();
    const event = calendar().events.find((item) => item.id.startsWith("open-"))!;
    const earlier = new Date(event.start.getTime() - 3_600_000);
    const duration = event.end.getTime() - event.start.getTime();
    act(() => calendar().onEventDrop({ event, start: earlier, end: new Date(earlier.getTime() + duration) }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual({ start_time: "19:00", expected_revision: "open-r1" });
  });

  it("opens an entry's editor with Enter or Space on the focused event, not other keys", async () => {
    await openDrag();
    const [entry] = await screen.findAllByRole("button", { name: /Afternoon page/, hidden: false });
    const focusable = entry.closest(".rbc-event") as HTMLElement;
    expect(focusable).not.toBeNull();
    focusable.focus();
    fireEvent.keyDown(focusable, { key: "a" });
    expect(sheet()).not.toBeInTheDocument();
    fireEvent.keyDown(focusable, { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: "Edit Schedule" })).toBeInTheDocument();
    expect(pattern("Mon–Fri")).toHaveAttribute("aria-checked", "true");
  });
});

describe("Days: Custom starts from the preset that was showing", () => {
  it("checks Mon–Fri when a weekdays entry switches to Custom, and saves those days", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Custom"));
    const group = screen.getByRole("group", { name: "Select custom days" });
    const pressed = within(group)
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);
    expect(pressed).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri"]);
    fireEvent.click(within(group).getByRole("button", { name: "Sat" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({
      day_pattern: "custom",
      custom_days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
    });
  });

  it("clears a stale custom day list when the entry leaves Custom", async () => {
    renderSchedule();
    await openEntry(/Morning page/);
    fireEvent.click(pattern("Mon–Fri"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toHaveProperty("custom_days", null);
    expect(writes[0].body).toMatchObject({ day_pattern: "weekdays" });
  });
});

// Independent follow-up review of 54964fadb (2026-12-16).
describe("Schedule follow-up: walkthrough, delayed delete, retries, slow display switch", () => {
  it("never lends the user's kept draft to the walkthrough after Keep editing", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    act(() => bridge.staging!.openEntry("mon"));
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // The walkthrough carries on after the question: it must not reach this draft.
    act(() => bridge.staging!.setField("day_pattern", "all"));
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    expect(pattern("All")).toHaveAttribute("aria-checked", "false");
  });

  it("locks the entry while its delete is in flight, so no newer edit can vanish with it", async () => {
    const release = hold("wkd");
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => expect(writes).toEqual([{ method: "DELETE", id: "wkd", body: null }]));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    // While the delete is out, the draft cannot change.
    fireEvent.click(pattern("Sat–Sun"));
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "false");
    expect(unloadPrevented()).toBe(false);
    await release();
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  });

  it.each([
    ["a save", "PUT"],
    ["a delete", "DELETE"],
  ])("does not repeat %s that failed (a retried write can duplicate or overwrite)", async (_name, method) => {
    fail.wkd = 500;
    renderSchedule(
      new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: 2, retryDelay: 1 } } }),
    );
    const dialog = await openEntry(/Afternoon page/);
    if (method === "PUT") {
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Save/ }));
    } else {
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
      fireEvent.click(
        within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
          name: "Delete",
        }),
      );
    }
    await waitFor(() => expect(toasts.error).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(writes.filter((write) => write.method === method)).toHaveLength(1);
  });

  it("never shows the previous display's entries under the newly chosen display while its list loads", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    let releaseDen!: () => void;
    const denGate = new Promise<void>((resolve) => (releaseDen = resolve));
    server.use(
      http.get("/api/v1/schedules", async ({ request }) => {
        scheduleReads += 1;
        if (new URL(request.url).searchParams.get("board_id") === "board-2") {
          await denGate;
          return HttpResponse.json({ schedules: [], enabled: true, default_page_id: null });
        }
        return HttpResponse.json({ schedules, enabled: true, default_page_id: null });
      }),
    );
    try {
      const router = renderSchedule();
      expect((await screen.findAllByRole("button", { name: /Afternoon page/ })).length).toBeGreaterThan(0);
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?board=den");
      });
      // Den's list has not arrived: Kitchen's entries are not shown (or editable) as Den's.
      expect(screen.queryAllByRole("button", { name: /Afternoon page/ })).toHaveLength(0);
      await act(async () => releaseDen());
    } finally {
      Object.assign(board, saved);
    }
  });

  // CI e2e board-switch-ux (2026-12-26): hiding Kitchen's list collapsed the
  // whole page to the first-load skeleton, so the header remounted and the
  // board switch replayed the page's entrance instead of sliding.
  it("keeps the page header mounted, with Schedule Mode unavailable, while the new display's list loads", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    let releaseDen!: () => void;
    const denGate = new Promise<void>((resolve) => (releaseDen = resolve));
    server.use(
      http.get("/api/v1/schedules", async ({ request }) => {
        scheduleReads += 1;
        if (new URL(request.url).searchParams.get("board_id") === "board-2") {
          await denGate;
          return HttpResponse.json({ schedules: [], enabled: true, default_page_id: null });
        }
        return HttpResponse.json({ schedules, enabled: true, default_page_id: null });
      }),
    );
    try {
      const router = renderSchedule();
      expect((await screen.findAllByRole("button", { name: /Afternoon page/ })).length).toBeGreaterThan(0);
      const heading = screen.getByRole("heading", { level: 1, name: "Schedule" });
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?board=den");
      });
      expect(screen.queryAllByRole("button", { name: /Afternoon page/ })).toHaveLength(0);
      // The same header node: the page did not remount to a skeleton.
      expect(screen.getByRole("heading", { level: 1, name: "Schedule" })).toBe(heading);
      // A board-level write has no list to stand on yet.
      expect(screen.getByTestId("schedule-enabled-toggle")).toBeDisabled();
      await act(async () => releaseDen());
      await waitFor(() => expect(screen.getByTestId("schedule-enabled-toggle")).toBeEnabled());
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Independent review of f6ce325a (2026-12-16).
describe("Schedule f6ce325a review: display switches, ownership, pending writes", () => {
  function twoDisplays() {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    // Each display answers its own list: Den has none of Kitchen's entries.
    server.use(
      http.get("/api/v1/schedules", ({ request }) =>
        HttpResponse.json({
          schedules: new URL(request.url).searchParams.get("board_id") === "board-2" ? [] : schedules,
          enabled: true,
          default_page_id: null,
        }),
      ),
    );
    return () => Object.assign(board, saved);
  }
  async function switchTo(router: ReturnType<typeof renderSchedule>, id: "board-1" | "board-2") {
    board.currentBoardId = id;
    board.currentBoard = board.boards.find((entry) => entry.id === id)!;
    await act(async () => {
      await router.navigate(`/schedule?to=${id}`);
    });
  }

  it("keeps the open sheet and its draft through a cold display switch, and refuses to save it under the new display", async () => {
    const restore = twoDisplays();
    let releaseDen!: () => void;
    const denGate = new Promise<void>((resolve) => (releaseDen = resolve));
    server.use(
      http.get("/api/v1/schedules", async ({ request }) => {
        if (new URL(request.url).searchParams.get("board_id") === "board-2") {
          await denGate;
          return HttpResponse.json({ schedules: [], enabled: true, default_page_id: null });
        }
        return HttpResponse.json({ schedules, enabled: true, default_page_id: null });
      }),
    );
    try {
      const router = renderSchedule();
      await openEntry(/Afternoon page/);
      fireEvent.click(pattern("Sat–Sun"));
      await switchTo(router, "board-2");
      expect(sheet()).toBeInTheDocument();
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
      await act(async () => releaseDen());
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Edit Schedule" })).getByRole("button", { name: /^Save/ }),
      );
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(0);
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    } finally {
      restore();
    }
  });

  it("refuses to delete an entry opened under another display", async () => {
    const restore = twoDisplays();
    try {
      const router = renderSchedule();
      await openEntry(/Afternoon page/);
      await switchTo(router, "board-2");
      // Queried again: the sheet must still be the same open editor.
      const dialog = await screen.findByRole("dialog", { name: "Edit Schedule" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
      fireEvent.click(
        within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
          name: "Delete",
        }),
      );
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(writes.filter((write) => write.method === "DELETE")).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("does not let the walkthrough open another display's entry", async () => {
    const restore = twoDisplays();
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      await switchTo(router, "board-2");
      act(() => bridge.staging!.openEntry("wkd"));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(sheet()).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("makes a walkthrough-opened form the user's once they change it", async () => {
    renderSchedule();
    await screen.findAllByRole("button", { name: /Afternoon page/ });
    act(() => bridge.staging!.openEntry("wkd"));
    await screen.findByRole("dialog", { name: "Edit Schedule" });
    fireEvent.click(pattern("Sat–Sun")); // the user's own change
    // The walkthrough's close now leaves the user's draft alone (no silent close).
    act(() => bridge.staging!.close());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(sheet()).toBeInTheDocument();
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    act(() => bridge.staging!.setField("day_pattern", "all"));
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
  });

  it("ignores programmatic field changes (the overlap repair, the walkthrough) while the entry's save is in flight", async () => {
    const handle = createRef<ScheduleFormHandle>();
    let finish!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(
      <ScheduleEntryAdapter
        ref={handle}
        schedule={weekdays as unknown as ScheduleEntry}
        pages={[{ id: "page-b", name: "Afternoon page", device_type: "flagship" } as never]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(pattern("Sat–Sun"));
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // What the repair button does (formRef.setField), mid-save.
    act(() => handle.current!.setField("day_pattern", "all"));
    expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    expect(pattern("All")).toHaveAttribute("aria-checked", "false");
    await act(async () => finish());
  });
});

// Independent review of 6bc03662 (2026-12-16, round 2).
describe("Schedule round 2 review: owners, staged opens, repairs, finished deletes", () => {
  function twoDisplays() {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    server.use(
      http.get("/api/v1/schedules", ({ request }) =>
        HttpResponse.json({
          schedules: new URL(request.url).searchParams.get("board_id") === "board-2" ? [] : schedules,
          enabled: true,
          default_page_id: null,
        }),
      ),
    );
    return () => Object.assign(board, saved);
  }
  async function switchTo(router: ReturnType<typeof renderSchedule>, id: "board-1" | "board-2") {
    board.currentBoardId = id;
    board.currentBoard = board.boards.find((entry) => entry.id === id)!;
    await act(async () => {
      await router.navigate(`/schedule?to=${id}-${Math.random()}`);
    });
  }
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

  it("refuses a workspace delete confirmed after the display changed", async () => {
    localStorage.setItem("schedule-view-mode", "calendar");
    const restore = twoDisplays();
    try {
      const router = renderSchedule();
      fireEvent.click((await screen.findAllByRole("button", { name: /Afternoon page/ }))[0]);
      fireEvent.click(await screen.findByRole("button", { name: "Delete entry…" }));
      await screen.findByRole("alertdialog", { name: "Delete Schedule" });
      await switchTo(router, "board-2");
      // The question is still open after the switch (queried again).
      const confirm = await screen.findByRole("alertdialog", { name: "Delete Schedule" });
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(writes.filter((write) => write.method === "DELETE")).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("does not run a walkthrough open staged on one display after a switch to another", async () => {
    const restore = twoDisplays();
    try {
      const router = renderSchedule();
      await openEntry(/Morning page/);
      fireEvent.click(pattern("Sat–Sun")); // the user's own draft
      act(() => bridge.staging!.openEntry("wkd"));
      const ask = await screen.findByRole("alertdialog", { name: "Discard changes to this entry?" });
      await switchTo(router, "board-2");
      fireEvent.click(within(ask).getByRole("button", { name: "Discard changes" }));
      await settle();
      expect(sheet()).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("refuses to create a new entry on a display other than the one it was started on", async () => {
    const restore = twoDisplays();
    const posts: unknown[] = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push({ url: request.url, body: await request.json() });
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun")); // now the user's
      await switchTo(router, "board-2");
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(posts).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("creates a new entry on the display it was started on (control)", async () => {
    const restore = twoDisplays();
    const posts: Array<{ board_id?: string }> = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push((await request.json()) as { board_id?: string });
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].board_id).toBe("board-1");
    } finally {
      restore();
    }
  });

  it("still saves an entry opened before a second display appeared, while its display stays selected", async () => {
    renderSchedule();
    await openEntry(/Afternoon page/);
    fireEvent.click(pattern("Sat–Sun"));
    const restore = twoDisplays(); // Kitchen (the same primary) stays selected
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      fireEvent.click(pattern("Mon–Fri"));
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Edit Schedule" })).getByRole("button", { name: /^Save/ }),
      );
      await waitFor(() => expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1));
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("makes the walkthrough's form the user's once they accept an overlap repair", async () => {
    schedules = [
      monday,
      { ...monday, id: "mon2", page_id: "page-c", start_time: "09:30", end_time: "11:00", revision: "mon2-r1" },
    ];
    server.use(
      http.post("/api/schedules/validate", () =>
        HttpResponse.json({
          overlaps: [
            { schedule1_id: "mon", schedule2_id: "mon2", day: "monday", start_time: "09:30", end_time: "10:00" },
          ],
          gaps: [],
        }),
      ),
    );
    renderSchedule();
    await screen.findAllByRole("button", { name: /Morning page/ });
    act(() => bridge.staging!.openEntry("mon"));
    await screen.findByRole("dialog", { name: "Edit Schedule" });
    const repair = await screen.findByRole("button", { name: /^(Start|End) at / });
    fireEvent.click(repair);
    act(() => bridge.staging!.close());
    await settle();
    expect(sheet()).toBeInTheDocument();
  });

  it("drops a deleted entry from the list at once, even while the refreshed list is still coming", async () => {
    renderSchedule();
    const dialog = await openEntry(/Afternoon page/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
    let releaseList!: () => void;
    const listGate = new Promise<void>((resolve) => (releaseList = resolve));
    server.use(
      http.get("/api/v1/schedules", async () => {
        await listGate;
        return HttpResponse.json({ schedules: [monday], enabled: true, default_page_id: null });
      }),
    );
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    await settle();
    expect(screen.queryAllByRole("button", { name: /Afternoon page/ })).toHaveLength(0);
    await act(async () => releaseList());
  });
});

// Independent review of e5792830 (preliminary): "Add to Schedule" from Pages
// opens the form from URL prefill, outside openForm.
describe("Schedule e5792830 review: a prefilled form belongs to the display it opened on", () => {
  function renderAt(url: string) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter([{ path: "/schedule", element: <SchedulePage /> }], { initialEntries: [url] });
    render(
      <QueryClientProvider client={client}>
        <ScheduleEditorBridgeProvider>
          <RouterProvider router={router} />
        </ScheduleEditorBridgeProvider>
      </QueryClientProvider>,
    );
  }
  const PREFILL = "/schedule?prefill_page_id=page-a&prefill_start=06:00&prefill_end=07:00&prefill_days=all";
  function capturePosts() {
    const posts: Array<{ board_id?: string }> = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push((await request.json()) as { board_id?: string });
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    return posts;
  }
  async function save() {
    const form = await screen.findByRole("dialog", { name: /Schedule$/ });
    await waitFor(() => expect(within(form).getByRole("button", { name: /^(Save|Create|Add)/ })).toBeEnabled());
    fireEvent.click(within(form).getByRole("button", { name: /^(Save|Create|Add)/ }));
  }

  it("saves a prefilled new entry on a single display", async () => {
    const posts = capturePosts();
    renderAt(PREFILL);
    await save();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("saves a prefilled new entry on the selected one of two displays", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    board.currentBoardId = "board-2";
    board.currentBoard = board.boards[1];
    try {
      const posts = capturePosts();
      renderAt(PREFILL);
      await save();
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].board_id).toBe("board-2");
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Full review of e5792830: an owner recorded before the displays resolved is
// pinned to the first primary, not reinterpreted against a later one.
describe("Schedule e5792830 review: an early form's owner does not drift to a new primary", () => {
  it("refuses to save a form opened before displays loaded once its primary is replaced", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.boards = [];
    // Not answered yet (loading), which is not "no displays".
    board.isLoading = true;
    board.currentBoardId = "";
    board.currentBoard = undefined as never;
    const posts: unknown[] = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push(await request.json());
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun"));
      // Kitchen resolves as the primary…
      board.boards = [{ id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" }];
      board.currentBoardId = "board-1";
      board.currentBoard = board.boards[0];
      await act(async () => {
        await router.navigate("/schedule?resolved=1");
      });
      // …then Den replaces it as the sole display.
      board.boards = [{ id: "board-9", name: "Den", device_type: "flagship", board_color: "black" }];
      board.currentBoardId = "board-9";
      board.currentBoard = board.boards[0];
      await act(async () => {
        await router.navigate("/schedule?replaced=1");
      });
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(posts).toHaveLength(0);
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Review of 4dc87c01: nothing is written before the displays are known (an
// unscoped write would land on the default display, whatever was selected).
describe("Schedule 4dc87c01 review: no write before the displays resolve", () => {
  it("refuses to save a new entry while no display is known, and saves it on the selected one once known", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.boards = [];
    // Not answered yet (loading), which is not "no displays".
    board.isLoading = true;
    board.currentBoardId = "";
    board.currentBoard = undefined as never;
    const posts: Array<{ board_id?: string }> = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push((await request.json()) as { board_id?: string });
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/displays/i)));
      expect(posts).toHaveLength(0);
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
      // Recovery: the displays arrive with Den (a secondary) selected.
      board.isLoading = false;
      board.boards = [
        { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
        { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
      ];
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?resolved=1");
      });
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0].board_id).toBe("board-2");
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Review of 0f7871cb: an existing entry opened before the displays resolved
// is the default display's entry, not the remembered selection's.
describe("Schedule 0f7871cb review: an early existing entry keeps its own display", () => {
  it("refuses to save a default-list entry under a remembered secondary that resolves later", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.boards = [];
    // Not answered yet (loading), which is not "no displays".
    board.isLoading = true;
    board.currentBoardId = "";
    board.currentBoard = undefined as never;
    const legacy = { ...weekdays, board_id: undefined };
    schedules = [monday, legacy];
    try {
      const router = renderSchedule();
      const dialog = await openEntry(/Afternoon page/);
      fireEvent.click(within(dialog).getByRole("radio", { name: "Sat–Sun" }));
      // Kitchen is the primary (the default list's display); Den was remembered.
      board.isLoading = false;
      board.boards = [
        { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
        { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
      ];
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?resolved=den");
      });
      const sheetNow = await screen.findByRole("dialog", { name: "Edit Schedule" });
      fireEvent.click(within(sheetNow).getByRole("button", { name: /^Save/ }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Kitchen")));
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(0);
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Review of 0f7871cb: Schedule Mode and the gap default wait for the displays
// (before then they would PATCH /v1/boards/primary, whatever is remembered).
describe("Schedule 0f7871cb review: board-level settings wait for the displays", () => {
  it("keeps Schedule Mode and the gap default unavailable until a display is known, then writes to the selected one", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.boards = [];
    // Not answered yet (loading), which is not "no displays".
    board.isLoading = true;
    board.currentBoardId = "";
    board.currentBoard = undefined as never;
    const patches: string[] = [];
    server.use(
      http.patch("/api/v1/boards/:board", ({ params }) => {
        patches.push(String(params.board));
        return HttpResponse.json({ id: String(params.board) });
      }),
    );
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      const mode = screen.getByTestId("schedule-enabled-toggle");
      // The write itself first: nothing reaches /v1/boards/primary.
      fireEvent.click(mode);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(patches).toEqual([]);
      // And why: the controls are unavailable until then.
      expect(mode).toBeDisabled();
      expect(screen.getByTestId("gap-default-select")).toBeDisabled();
      // Recovery: the displays arrive with Den (a secondary) selected.
      board.isLoading = false;
      board.boards = [
        { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
        { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
      ];
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?resolved=den");
      });
      await waitFor(() => expect(screen.getByTestId("schedule-enabled-toggle")).toBeEnabled());
      expect(screen.getByTestId("gap-default-select")).toBeEnabled();
      fireEvent.click(screen.getByTestId("schedule-enabled-toggle"));
      await waitFor(() => expect(patches).toEqual(["board-2"]));
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Reviews of 84f6e6de/945a861b (P1) + feasibility report: an entry with no
// board_id is the primary's (the default slot). When the primary changes
// while it is open, it is no longer the selected display's: refuse.
describe("Schedule 945a861b review: a default-slot entry and a primary change", () => {
  it("refuses to save a default-slot entry after the primary changed under it, though the selection did not", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    schedules = [monday, { ...weekdays, board_id: undefined }];
    try {
      const router = renderSchedule();
      const dialog = await openEntry(/Afternoon page/);
      fireEvent.click(within(dialog).getByRole("radio", { name: "Sat–Sun" }));
      // Den becomes the primary; Kitchen stays selected.
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?reordered=1");
      });
      fireEvent.click(
        within(screen.getByRole("dialog", { name: "Edit Schedule" })).getByRole("button", { name: /^Save/ }),
      );
      await waitFor(() => expect(toasts.error).toHaveBeenCalled());
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(0);
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    } finally {
      Object.assign(board, saved);
    }
  });

  it("refuses to delete a default-slot entry after the primary changed under it", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    schedules = [monday, { ...weekdays, board_id: undefined }];
    try {
      const router = renderSchedule();
      await openEntry(/Afternoon page/);
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?reordered=2");
      });
      const dialog = await screen.findByRole("dialog", { name: "Edit Schedule" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
      fireEvent.click(
        within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
          name: "Delete",
        }),
      );
      await waitFor(() => expect(toasts.error).toHaveBeenCalled());
      expect(writes.filter((write) => write.method === "DELETE")).toHaveLength(0);
    } finally {
      Object.assign(board, saved);
    }
  });

  it("still saves a default-slot entry while the primary is unchanged (control)", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    schedules = [monday, { ...weekdays, board_id: undefined }];
    try {
      renderSchedule();
      const dialog = await openEntry(/Afternoon page/);
      fireEvent.click(within(dialog).getByRole("radio", { name: "Sat–Sun" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Save/ }));
      await waitFor(() => expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1));
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Review of 5c76c02e (P1): a cached default-slot row opened after the
// primary changed is the new primary's, not the selected display's.
describe("Schedule 5c76c02e review: a cached default-slot row opened after the primary changed", () => {
  it("refuses to save it while another display than the primary is selected", async () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    schedules = [monday, { ...weekdays, board_id: undefined }];
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      // Den becomes the primary; Kitchen stays selected; the cached list is unchanged.
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?reordered=3");
      });
      const dialog = await openEntry(/Afternoon page/);
      fireEvent.click(within(dialog).getByRole("radio", { name: "Sat–Sun" }));
      fireEvent.click(within(dialog).getByRole("button", { name: /^Save/ }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Den")));
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(0);
    } finally {
      Object.assign(board, saved);
    }
  });
});

// Review of 995c7bc6 (residuals) and of the workspace's overlap repair: a
// default-slot entry (no board_id) is the primary's. The delete path for a
// cached row opened after the primary changed was not gated, and the
// one-tap repair wrote `board_id: <selected display>` into such an entry,
// moving it out of the default slot (onto a non-primary display, even).
describe("Schedule 995c7bc6 review: default-slot delete and the workspace repair", () => {
  const twoDisplays = () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    return () => Object.assign(board, saved);
  };
  const slot = {
    ...monday,
    id: "slot",
    board_id: undefined,
    page_id: "page-b",
    start_time: "12:00",
    end_time: "15:00",
    day_pattern: "all",
    custom_days: null,
    revision: "slot-r1",
  };
  const other = {
    ...slot,
    id: "other",
    board_id: "board-1",
    page_id: "page-a",
    start_time: "10:00",
    end_time: "13:00",
  };
  const withOverlap = () => {
    localStorage.setItem("schedule-view-mode", "calendar");
    schedules = [slot, other];
    server.use(
      http.post("/api/schedules/validate", () =>
        HttpResponse.json({
          overlaps: [{ schedule1_id: "slot", schedule2_id: "other", conflict_description: "Weekly overlap" }],
          gaps: [],
        }),
      ),
    );
  };
  const repairSlot = async () => {
    fireEvent.click((await screen.findAllByRole("button", { name: /Afternoon page/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
  };

  it("repairs a default-slot entry without giving it a display of its own", async () => {
    withOverlap();
    renderSchedule();
    await repairSlot();
    await waitFor(() => expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1));
    const body = writes[0].body!;
    expect(body).toMatchObject({ start_time: "13:00", expected_revision: "slot-r1" });
    expect(body).not.toHaveProperty("board_id");
  });

  it("refuses to repair a cached default-slot row once the primary is another display than the selected one", async () => {
    const restore = twoDisplays();
    withOverlap();
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      // Den becomes the primary; Kitchen stays selected; the cached list is unchanged.
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?reordered=r");
      });
      await repairSlot();
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Den")));
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(0);
    } finally {
      restore();
    }
  });

  it("refuses to delete a cached default-slot row opened after the primary changed", async () => {
    const restore = twoDisplays();
    schedules = [monday, { ...weekdays, board_id: undefined }];
    try {
      const router = renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?reordered=d");
      });
      const dialog = await openEntry(/Afternoon page/);
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry…" }));
      fireEvent.click(
        within(await screen.findByRole("alertdialog", { name: "Delete Schedule" })).getByRole("button", {
          name: "Delete",
        }),
      );
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("Den")));
      expect(writes.filter((write) => write.method === "DELETE")).toHaveLength(0);
    } finally {
      restore();
    }
  });
});

// Review of ecb55bc4 (request changes): the repair's Undo checked the
// displays as they were when the repair ran (a closure), so after the primary
// changed it restored the old start on what is now another display's
// default-slot entry.
describe("Schedule ecb55bc4 review: the repair's Undo and a display change", () => {
  const setup = () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    localStorage.setItem("schedule-view-mode", "calendar");
    const slot = {
      ...monday,
      id: "slot",
      board_id: undefined,
      page_id: "page-b",
      start_time: "12:00",
      end_time: "15:00",
      day_pattern: "all",
      custom_days: null,
      revision: "slot-r1",
    };
    const other = {
      ...slot,
      id: "other",
      board_id: "board-1",
      page_id: "page-a",
      start_time: "10:00",
      end_time: "13:00",
    };
    schedules = [slot, other];
    server.use(
      http.post("/api/schedules/validate", () =>
        HttpResponse.json({
          overlaps: [{ schedule1_id: "slot", schedule2_id: "other", conflict_description: "Weekly overlap" }],
          gaps: [],
        }),
      ),
    );
    return () => Object.assign(board, saved);
  };
  const repairAndGetUndo = async () => {
    fireEvent.click((await screen.findAllByRole("button", { name: /Afternoon page/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
    await waitFor(() => expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1));
    const call = await waitFor(() => {
      const found = toasts.success.mock.calls.find((args) => args[1]?.action?.onClick);
      expect(found).toBeDefined();
      return found!;
    });
    return call[1]!.action!.onClick;
  };

  it("refuses Undo once the primary changed after the repair (the slot entry is now the new primary's)", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      const undo = await repairAndGetUndo();
      // Den becomes the primary; Kitchen stays selected.
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?promoted=den");
      });
      await act(async () => {
        await undo();
      });
      expect(toasts.error).toHaveBeenCalled();
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it("refuses Undo once another display is selected", async () => {
    const restore = setup();
    const savedId = board.currentBoardId;
    const savedBoard = board.currentBoard;
    try {
      const router = renderSchedule();
      const undo = await repairAndGetUndo();
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await router.navigate("/schedule?selected=den");
      });
      await act(async () => {
        await undo();
      });
      expect(toasts.error).toHaveBeenCalled();
      expect(writes.filter((write) => write.method === "PUT")).toHaveLength(1);
    } finally {
      board.currentBoardId = savedId;
      board.currentBoard = savedBoard;
      restore();
    }
  });

  it("undoes while nothing changed (control): the old start, its revision, still no board_id", async () => {
    const restore = setup();
    try {
      renderSchedule();
      const undo = await repairAndGetUndo();
      await act(async () => {
        await undo();
      });
      const puts = writes.filter((write) => write.method === "PUT");
      expect(puts).toHaveLength(2);
      expect(puts[1].body).toMatchObject({ start_time: "12:00", expected_revision: "slot-r2" });
      expect(puts[1].body).not.toHaveProperty("board_id");
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

// Review of 3b6438a5 (request changes): the Undo toast outlives the Schedule
// page (the toast host is app-wide), so after leaving the page its refs stop
// following the displays and a late Undo could still write; a repair answered
// after leaving still offered an Undo. A refusal also read "switch back to
// Kitchen to save or delete it", which is wrong for an Undo.
describe("Schedule 3b6438a5 review: the repair's Undo after leaving the page", () => {
  const UNDO_GONE =
    "Undo is no longer available: the displays changed after this fix. Open the entry to change its start time.";
  const setup = () => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    localStorage.setItem("schedule-view-mode", "calendar");
    const slot = {
      ...monday,
      id: "slot",
      board_id: undefined,
      page_id: "page-b",
      start_time: "12:00",
      end_time: "15:00",
      day_pattern: "all",
      custom_days: null,
      revision: "slot-r1",
    };
    const other = {
      ...slot,
      id: "other",
      board_id: "board-1",
      page_id: "page-a",
      start_time: "10:00",
      end_time: "13:00",
    };
    schedules = [slot, other];
    server.use(
      http.post("/api/schedules/validate", () =>
        HttpResponse.json({
          overlaps: [{ schedule1_id: "slot", schedule2_id: "other", conflict_description: "Weekly overlap" }],
          gaps: [],
        }),
      ),
    );
    return () => Object.assign(board, saved);
  };
  const clickRepair = async () => {
    fireEvent.click((await screen.findAllByRole("button", { name: /Afternoon page/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
  };
  const undoAction = () => toasts.success.mock.calls.find((args) => args[1]?.action?.onClick)?.[1]?.action?.onClick;
  const puts = () => writes.filter((write) => write.method === "PUT");

  it("writes nothing for an Undo clicked after leaving Schedule, and takes the Undo away on leaving", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoAction()).toBeDefined());
      await act(async () => {
        await router.navigate("/other");
      });
      expect(toasts.dismiss).toHaveBeenCalledWith("toast-1");
      await act(async () => {
        await undoAction()!();
      });
      expect(puts()).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it("writes nothing for an Undo after leaving Schedule and selecting another display", async () => {
    const restore = setup();
    const savedId = board.currentBoardId;
    const savedBoard = board.currentBoard;
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoAction()).toBeDefined());
      await act(async () => {
        await router.navigate("/other");
      });
      board.currentBoardId = "board-2";
      board.currentBoard = board.boards[1];
      await act(async () => {
        await undoAction()!();
      });
      expect(puts()).toHaveLength(1);
    } finally {
      board.currentBoardId = savedId;
      board.currentBoard = savedBoard;
      restore();
    }
  });

  it("offers no Undo for a repair answered after leaving Schedule", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      const release = hold("slot");
      await clickRepair();
      await waitFor(() => expect(puts()).toHaveLength(1));
      await act(async () => {
        await router.navigate("/other");
      });
      await release();
      // The late answer has been handled once its "repaired" toast is shown.
      await waitFor(() =>
        expect(toasts.success.mock.calls.some((args) => args[0] === "Entry start updated")).toBe(true),
      );
      const repairedCalls = toasts.success.mock.calls.filter((args) => args[0] === "Entry start updated");
      expect(repairedCalls).toHaveLength(1);
      expect(repairedCalls[0][1]?.action).toBeUndefined();
      expect(undoAction()).toBeUndefined();
    } finally {
      restore();
    }
  });

  it("says an Undo is no longer available, not to switch displays, when refused", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoAction()).toBeDefined());
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?promoted=den");
      });
      await act(async () => {
        await undoAction()!();
      });
      expect(toasts.error).toHaveBeenCalledWith(UNDO_GONE);
      expect(puts()).toHaveLength(1);
    } finally {
      restore();
    }
  });
});

// Review of the r6 tests (6ec0966d): distinct toast ids, the exact Undo
// target, an explicit-owner control, an empty display list, and a click that
// lands after a display change commits but before passive effects run.
const undoProbe = vi.hoisted(() => ({ undo: null as null | (() => Promise<void>) }));
/** Clicks a staged Undo from its own layout effect on the commit that promotes Den. */
function UndoAtCommit() {
  const { search } = useLocation();
  useLayoutEffect(() => {
    if (!search.includes("promoted=den") || !undoProbe.undo) return;
    const undo = undoProbe.undo;
    undoProbe.undo = null;
    void undo();
  }, [search]);
  return null;
}

describe("Schedule r6 review: Undo toasts, targets and the commit window", () => {
  const UNDO_GONE =
    "Undo is no longer available: the displays changed after this fix. Open the entry to change its start time.";
  const setup = (owner: { board_id?: string; selected?: string } = {}) => {
    const saved = { ...board, boards: [...board.boards] };
    board.isLoading = false;
    board.boards = [
      { id: "board-1", name: "Kitchen", device_type: "flagship", board_color: "black" },
      { id: "board-2", name: "Den", device_type: "flagship", board_color: "black" },
    ];
    if (owner.selected) {
      board.currentBoardId = owner.selected;
      board.currentBoard = board.boards.find((item) => item.id === owner.selected)!;
    }
    localStorage.setItem("schedule-view-mode", "calendar");
    const slot = {
      ...monday,
      id: "slot",
      board_id: owner.board_id,
      page_id: "page-b",
      start_time: "12:00",
      end_time: "15:00",
      day_pattern: "all",
      custom_days: null,
      revision: "slot-r1",
    };
    const other = {
      ...slot,
      id: "other",
      board_id: owner.board_id ?? "board-1",
      page_id: "page-a",
      start_time: "10:00",
      end_time: "13:00",
    };
    schedules = [slot, other];
    server.use(
      http.post("/api/schedules/validate", () =>
        HttpResponse.json({
          overlaps: [{ schedule1_id: "slot", schedule2_id: "other", conflict_description: "Weekly overlap" }],
          gaps: [],
        }),
      ),
    );
    return () => Object.assign(board, saved);
  };
  const clickRepair = async () => {
    fireEvent.click((await screen.findAllByRole("button", { name: /Afternoon page/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
  };
  const undoCalls = () => toasts.success.mock.calls.filter((args) => args[1]?.action?.onClick);
  const puts = () => writes.filter((write) => write.method === "PUT");

  it("takes every one of its Undo toasts away on leaving, each by its own id", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
      await waitFor(() => expect(undoCalls()).toHaveLength(2));
      await act(async () => {
        await router.navigate("/other");
      });
      expect(toasts.dismiss).toHaveBeenCalledWith("toast-1");
      expect(toasts.dismiss).toHaveBeenCalledWith("toast-2");
    } finally {
      restore();
    }
  });

  it("does not take away again an Undo already used; only the remaining one", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      fireEvent.click(await screen.findByRole("button", { name: "Start at 1:00 PM instead" }));
      await waitFor(() => expect(undoCalls()).toHaveLength(2));
      await act(async () => {
        await undoCalls()[0][1]!.action!.onClick();
      });
      await act(async () => {
        await router.navigate("/other");
      });
      expect(toasts.dismiss).toHaveBeenCalledWith("toast-2");
      expect(toasts.dismiss).not.toHaveBeenCalledWith("toast-1");
    } finally {
      restore();
    }
  });

  it("undoes exactly the repaired entry (control): its id, the old start, the repair's revision", async () => {
    const restore = setup();
    try {
      renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      await act(async () => {
        await undoCalls()[0][1]!.action!.onClick();
      });
      expect(puts()).toHaveLength(2);
      expect(puts()[1].id).toBe("slot");
      expect(puts()[1].body).toMatchObject({ start_time: "12:00", expected_revision: "slot-r2" });
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });

  it("undoes an entry with its own display while that display stays selected (explicit-owner control)", async () => {
    const savedId = board.currentBoardId;
    const savedBoard = board.currentBoard;
    const restore = setup({ board_id: "board-2", selected: "board-2" });
    try {
      renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      expect(puts()[0].body).toMatchObject({ board_id: "board-2", start_time: "13:00" });
      await act(async () => {
        await undoCalls()[0][1]!.action!.onClick();
      });
      expect(puts()).toHaveLength(2);
      expect(puts()[1].id).toBe("slot");
      expect(puts()[1].body).toMatchObject({ board_id: "board-2", start_time: "12:00", expected_revision: "slot-r2" });
      expect(toasts.error).not.toHaveBeenCalled();
    } finally {
      board.currentBoardId = savedId;
      board.currentBoard = savedBoard;
      restore();
    }
  });

  it("refuses Undo, saying so, while no display is known", async () => {
    const restore = setup();
    try {
      const router = renderSchedule();
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      board.boards = [];
      // Not answered yet (loading), which is not "no displays".
      board.isLoading = true;
      await act(async () => {
        await router.navigate("/schedule?displays=none");
      });
      await act(async () => {
        await undoCalls()[0][1]!.action!.onClick();
      });
      expect(toasts.error).toHaveBeenCalledWith(UNDO_GONE);
      expect(puts()).toHaveLength(1);
    } finally {
      restore();
    }
  });

  it("refuses an Undo clicked in the same commit that promoted Den, before passive effects run", async () => {
    const restore = setup();
    try {
      const router = createMemoryRouter(
        [
          {
            path: "/schedule",
            element: (
              <>
                <SchedulePage />
                <UndoAtCommit />
              </>
            ),
          },
        ],
        { initialEntries: ["/schedule"] },
      );
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <ScheduleEditorBridgeProvider>
            <RouterProvider router={router} />
          </ScheduleEditorBridgeProvider>
        </QueryClientProvider>,
      );
      await clickRepair();
      await waitFor(() => expect(undoCalls()).toHaveLength(1));
      undoProbe.undo = undoCalls()[0][1]!.action!.onClick;
      board.boards = [board.boards[1], board.boards[0]];
      await act(async () => {
        await router.navigate("/schedule?promoted=den");
      });
      expect(undoProbe.undo).toBeNull(); // the probe did click
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(UNDO_GONE));
      expect(puts()).toHaveLength(1);
    } finally {
      undoProbe.undo = null;
      restore();
    }
  });
});

// FABLE-2717 S1: "loading", "none" and "the read failed" are three answers.
// Only loading waits. With genuinely no displays an entry goes to the default
// slot as on v11; a failed read says so instead of "still loading" forever.
describe("Schedule FABLE-2717 S1: no displays is not loading", () => {
  function noDisplays(state: { isLoading: boolean; isError: boolean }) {
    board.boards = [];
    board.currentBoardId = "";
    board.currentBoard = undefined as never;
    board.isLoading = state.isLoading;
    board.isError = state.isError;
  }

  it("saves a new entry to the default slot (no board_id) on an install with no displays", async () => {
    const saved = { ...board, boards: [...board.boards] };
    noDisplays({ isLoading: false, isError: false });
    const posts: Array<{ board_id?: string }> = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push((await request.json()) as { board_id?: string });
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      expect(screen.getByTestId("schedule-enabled-toggle")).toBeEnabled();
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() => expect(posts).toHaveLength(1));
      expect(posts[0]).not.toHaveProperty("board_id");
      expect(toasts.error).not.toHaveBeenCalledWith(expect.stringMatching(/still loading/i));
    } finally {
      Object.assign(board, saved);
    }
  });

  it("says the display list could not be read, rather than 'still loading', and writes nothing", async () => {
    const saved = { ...board, boards: [...board.boards] };
    noDisplays({ isLoading: false, isError: true });
    const posts: unknown[] = [];
    server.use(
      http.post("/api/v1/schedules", async ({ request }) => {
        posts.push(await request.json());
        return HttpResponse.json({ id: "new", warnings: [] });
      }),
    );
    try {
      renderSchedule();
      await screen.findAllByRole("button", { name: /Afternoon page/ });
      expect(screen.getByRole("alert")).toHaveTextContent(/couldn.t load your displays/i);
      expect(screen.getByTestId("schedule-enabled-toggle")).toBeDisabled();
      act(() => bridge.staging!.openEmpty());
      await screen.findByRole("dialog", { name: /Schedule$/ });
      act(() => bridge.staging!.setField("page_id", "page-a"));
      fireEvent.click(pattern("Sat–Sun"));
      fireEvent.click(within(sheet()!).getByRole("button", { name: /^(Save|Create|Add)/ }));
      await waitFor(() =>
        expect(toasts.error).toHaveBeenCalledWith(expect.stringMatching(/couldn.t load your displays/i)),
      );
      expect(toasts.error).not.toHaveBeenCalledWith(expect.stringMatching(/still loading/i));
      expect(posts).toHaveLength(0);
      // The draft is kept.
      expect(pattern("Sat–Sun")).toHaveAttribute("aria-checked", "true");
    } finally {
      Object.assign(board, saved);
    }
  });
});
