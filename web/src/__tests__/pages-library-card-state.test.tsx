/**
 * Z-3 (FABLE-WALK-5, Figma 466:76032): a library card says what the editor
 * says. Line 1 is the display and the size; line 2 is the editor's display
 * chip with its detail, and an amber Draft chip while the hub holds a draft.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { LibraryCardStatus } from "@/components/pages/library-card-status";
import type { ActiveScheduleResponse, BoardInstance, Page, ScheduleEntry } from "@/lib/api";
import { libraryPageState } from "@/lib/library-page-state";

import PagesPage from "../../app/routes/pages._index";
import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/smart-link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const page = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type: "template",
  device_type: "flagship",
  template: ["HELLO"],
  duration_seconds: 300,
  created_at: "2024-01-01T00:00:00Z",
  updated_at: "2024-01-03T00:00:00Z",
  ...extra,
});

const pages = [
  page("live", "Evening commute"),
  page("sched", "Kitchen morning"),
  page("idle", "Pizza"),
  page("den", "Den family", { device_type: "panel", grid_rows: 14, grid_cols: 34 }),
];

const boards = [
  { id: "kitchen", name: "Kitchen board", device_type: "flagship", board_color: "black" },
  { id: "den", name: "Den TV", device_type: "panel", grid_rows: 14, grid_cols: 34, board_color: "black" },
];

const quiet = { active: false, page_id: null, expires_at: null, remaining_seconds: null };

let activeCalls: string[];
let draftCalls: number;
let scheduleCalls: number;

function renderLibrary(
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={client}>
      <CurrentBoardProvider>
        <PagesPage />
      </CurrentBoardProvider>
    </QueryClientProvider>,
  );
}

const card = (id: string) => document.querySelector<HTMLElement>(`[data-section-item="${id}"]`)!;
const meta = (id: string) => card(id).querySelector<HTMLElement>("[data-card-meta]")!;

describe("Pages library card state (Z-3)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("fiestaboard_pages_view_mode", "grid");
    localStorage.setItem("fiestaboard_current_board", "kitchen");
    activeCalls = [];
    draftCalls = 0;
    scheduleCalls = 0;
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ board_type: "black", devices: ["flagship"], boards })),
      http.get("/api/v1/pages", () => HttpResponse.json({ pages, total: pages.length })),
      http.get("/api/v1/collections", () => HttpResponse.json({ collections: [], total: 0 })),
      http.get("/api/panels", () => HttpResponse.json({ panels: [], total: 0 })),
      http.post("/api/pages/preview/batch", () => HttpResponse.json({ previews: {}, total: 0, successful: 0 })),
      http.get("/api/v1/schedules", () => {
        scheduleCalls += 1;
        return HttpResponse.json({
          schedules: [
            { id: "s1", page_id: "sched", board_id: "kitchen", start_time: "07:00", end_time: "09:00", enabled: true },
          ],
          total: 1,
        });
      }),
      http.get("/api/pages/drafts", () => {
        draftCalls += 1;
        return HttpResponse.json({
          drafts: [
            { page_id: "sched", saved_at: "2024-01-04T00:00:00Z", stale: false },
            { page_id: "den", saved_at: "2024-01-04T00:00:00Z", stale: false },
          ],
        });
      }),
      http.get("/api/schedules/active/page", ({ request }) => {
        const board = new URL(request.url).searchParams.get("board_id") ?? "";
        activeCalls.push(board);
        // Kitchen: Show now holds Evening commute until 07:00Z (21:00 on a
        // Pacific/Kiritimati hub). Den: Manual Mode pins Den family.
        return HttpResponse.json(
          board === "kitchen"
            ? {
                page_id: "sched",
                source: "schedule",
                schedule_enabled: true,
                current_time: "20:00",
                current_day: "monday",
                default_page_id: null,
                temporary_override: {
                  active: true,
                  page_id: "live",
                  expires_at: "2024-01-01T07:00:00Z",
                  remaining_seconds: 3600,
                },
              }
            : {
                page_id: "den",
                source: "manual",
                schedule_enabled: false,
                current_time: null,
                current_day: null,
                default_page_id: null,
                temporary_override: quiet,
              },
        );
      }),
      http.get("/api/v1/boards/:board", ({ params }) =>
        HttpResponse.json({ id: params.board, active_page_id: null, resolved_page_id: null, paused: false }),
      ),
    );
  });

  it("says Live on the board that shows a page by Show now, with when it ends", async () => {
    // The end is read on the hub's clock (FABLE-2690 S2), not the browser's:
    // pin a hub zone far from the runner's so only the hub reading matches.
    server.use(
      http.get("/api/settings/all", () =>
        HttpResponse.json({ general: { timezone: "Pacific/Kiritimati" }, silence_schedule: { config: {} } }),
      ),
    );
    renderLibrary();
    await screen.findByText("Evening commute");
    await waitFor(() => expect(meta("live")).toHaveTextContent(/Live on Kitchen board\s*until 9:00\s*PM/));
  });

  it("says Live on a board whose Manual Mode pins the page, until you change it", async () => {
    renderLibrary();
    await screen.findByText("Den family");
    await waitFor(() => expect(meta("den")).toHaveTextContent(/Live on Den TV\s*until you change it/));
  });

  it("says Scheduled with the window for a page a schedule shows", async () => {
    renderLibrary();
    await screen.findByText("Kitchen morning");
    await waitFor(() => expect(meta("sched")).toHaveTextContent(/Scheduled\s*(?:\w{3} )?7:00\s*AM–9:00\s*AM/));
  });

  it("says Not scheduled with the edit date for a page nothing shows", async () => {
    renderLibrary();
    await screen.findByText("Pizza");
    await waitFor(() => expect(meta("idle")).toHaveTextContent(/Not scheduled\s*Edited /));
  });

  it("adds a Draft chip to every page the hub holds a draft for, and only those", async () => {
    renderLibrary();
    await screen.findByText("Kitchen morning");
    await waitFor(() => expect(within(meta("sched")).getByText("Draft")).toBeInTheDocument());
    expect(within(meta("den")).getByText("Draft")).toBeInTheDocument();
    expect(within(meta("idle")).queryByText("Draft")).not.toBeInTheDocument();
    expect(within(meta("live")).queryByText("Draft")).not.toBeInTheDocument();
  });

  it("names the display and the size on line 1, without the model or a fit note", async () => {
    renderLibrary();
    await screen.findByText("Den family");
    await waitFor(() => expect(meta("den")).toHaveTextContent(/Den TV\s*·\s*34\s*×\s*14/));
    expect(meta("den")).not.toHaveTextContent(/Panel|Fits|FiestaPanel/);
    expect(meta("idle")).toHaveTextContent(/Kitchen board\s*·\s*22\s*×\s*6/);
  });

  it("drops the old Now showing badge for the state chip", async () => {
    renderLibrary();
    await screen.findByText("Evening commute");
    await waitFor(() => expect(meta("live")).toHaveTextContent(/Live on Kitchen board/));
    expect(within(card("live")).queryByText("Now showing")).not.toBeInTheDocument();
  });

  it("reads schedules and drafts once and each board once, not once per card", async () => {
    renderLibrary();
    await screen.findByText("Pizza");
    await waitFor(() => expect(meta("sched")).toHaveTextContent(/Draft/));
    expect(draftCalls).toBe(1);
    expect(scheduleCalls).toBe(1);
    expect([...activeCalls].sort()).toEqual(["den", "kitchen"]);
  });

  // #2686 follow-up (FABLE-2686 S3): the list view says what the grid says.
  it("carries the state chips and Draft in list view", async () => {
    localStorage.setItem("fiestaboard_pages_view_mode", "list");
    renderLibrary();
    await screen.findByText("Evening commute");
    await waitFor(() => expect(card("live")).toHaveTextContent(/Live on Kitchen board/));
    expect(card("idle")).toHaveTextContent(/Not scheduled/);
    await waitFor(() => expect(card("sched")).toHaveTextContent(/Scheduled/));
    expect(within(card("sched")).getByText("Draft")).toBeInTheDocument();
  });

  // FABLE-2686 M1: back from the editor is a remount on the app's cache (the
  // app's queries stay fresh for 60 s); the Draft chip must follow the hub.
  function appClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  }

  it("shows a draft made in the editor on the way back", async () => {
    const client = appClient();
    let drafts: { page_id: string; saved_at: string; stale: boolean }[] = [];
    server.use(http.get("/api/pages/drafts", () => HttpResponse.json({ drafts })));
    const first = renderLibrary(client);
    await screen.findByText("Pizza");
    await waitFor(() => expect(meta("idle")).toHaveTextContent(/Not scheduled/));
    first.unmount();
    drafts = [{ page_id: "idle", saved_at: "2024-01-04T00:00:00Z", stale: false }];
    renderLibrary(client);
    await waitFor(() => expect(within(meta("idle")).getByText("Draft")).toBeInTheDocument());
  });

  it("drops the Draft chip once the draft was saved or discarded in the editor", async () => {
    const client = appClient();
    let drafts = [{ page_id: "idle", saved_at: "2024-01-04T00:00:00Z", stale: false }];
    server.use(http.get("/api/pages/drafts", () => HttpResponse.json({ drafts })));
    const first = renderLibrary(client);
    await screen.findByText("Pizza");
    await waitFor(() => expect(within(meta("idle")).getByText("Draft")).toBeInTheDocument());
    first.unmount();
    drafts = [];
    renderLibrary(client);
    await screen.findByText("Pizza");
    await waitFor(() => expect(within(meta("idle")).queryByText("Draft")).not.toBeInTheDocument());
  });

  // FABLE-2686 S5: the Draft hint is part of the card's name, not hover-only.
  it("names the card's draft for a screen reader", async () => {
    renderLibrary();
    await screen.findByText("Kitchen morning");
    await waitFor(() =>
      expect(card("sched")).toHaveAccessibleName(expect.stringMatching(/Unsaved edits · open to keep or discard/)),
    );
  });
});

// FABLE-2686 S2: a window that is not today leads with its day.
describe("Library card window day", () => {
  it("names the day of a next window that is not today", () => {
    const at = new Date();
    at.setDate(at.getDate() + 2);
    at.setHours(6, 0, 0, 0);
    const day = at.toLocaleDateString("en", { weekday: "short" });
    render(
      <LibraryCardStatus
        edited={null}
        state={{
          display: "scheduled",
          liveBoard: null,
          liveUntil: null,
          pinned: false,
          window: { id: "s", page_id: "p", start_time: "06:00", end_time: "09:00", enabled: true } as ScheduleEntry,
          windowAt: at,
          windowToday: false,
          hasDraft: false,
          showing: [],
        }}
      />,
    );
    expect(screen.getByText(`${day} 6:00 AM–9:00 AM`)).toBeInTheDocument();
  });

  it("leaves today's window without a day", () => {
    const at = new Date();
    at.setHours(23, 0, 0, 0);
    render(
      <LibraryCardStatus
        edited={null}
        state={{
          display: "scheduled",
          liveBoard: null,
          liveUntil: null,
          pinned: false,
          window: { id: "s", page_id: "p", start_time: "23:00", end_time: null, enabled: true } as ScheduleEntry,
          windowAt: at,
          windowToday: true,
          hasDraft: false,
          showing: [],
        }}
      />,
    );
    expect(screen.getByText("11:00 PM")).toBeInTheDocument();
  });

  // #2686 follow-up (FABLE-2686 note 1): "today" is the hub's day. A window
  // the browser would call tomorrow is today on the display's clock.
  it("takes today from the hub's clock, not the browser's", () => {
    const at = new Date();
    at.setDate(at.getDate() + 1);
    at.setHours(12, 0, 0, 0);
    render(
      <LibraryCardStatus
        edited={null}
        state={{
          display: "scheduled",
          liveBoard: null,
          liveUntil: null,
          pinned: false,
          window: { id: "s", page_id: "p", start_time: "12:00", end_time: "13:30", enabled: true } as ScheduleEntry,
          windowAt: at,
          windowToday: true,
          hasDraft: false,
          showing: [],
        }}
      />,
    );
    expect(screen.getByText("12:00 PM–1:30 PM")).toBeInTheDocument();
  });
});

describe("Library next window on the hub's clock", () => {
  const input = (timezone: string | undefined) => ({
    schedules: [
      {
        id: "s",
        page_id: "p",
        board_id: "kitchen",
        start_time: "12:00",
        end_time: "13:30",
        day_pattern: "all",
        enabled: true,
      } as ScheduleEntry,
    ],
    collections: [],
    boards: [{ id: "kitchen", name: "Kitchen" } as BoardInstance],
    active: {},
    draftPageIds: new Set<string>(),
    pages: [{ id: "p", name: "Lunch" } as Page],
    // 16:45 UTC on Saturday is 08:45 on Saturday in Los Angeles: today's noon
    // window has passed for a UTC browser but not for the hub.
    now: new Date("2026-12-12T16:45:00Z"),
    timezone,
  });

  it("finds today's window that is still ahead on the hub", () => {
    const state = libraryPageState("p", input("America/Los_Angeles"));
    expect(state.windowToday).toBe(true);
    expect(state.windowAt?.getDay()).toBe(6);
    expect(state.windowAt?.getHours()).toBe(12);
  });

  it("counts a window later on the hub's day as today, ahead of UTC too", () => {
    // 23:30 UTC Saturday is 08:30 Sunday in Tokyo: noon Sunday is today there.
    const state = libraryPageState("p", { ...input("Asia/Tokyo"), now: new Date("2026-12-12T23:30:00Z") });
    expect(state.windowToday).toBe(true);
    expect(state.windowAt?.getDay()).toBe(0);
  });

  // FABLE-2690 S2: a Show now ends on the hub's clock; the card and the
  // delete confirm say that time, not the browser's.
  it("says when a hold ends on the hub's clock", () => {
    const state = libraryPageState("p", {
      ...input("America/Los_Angeles"),
      active: {
        kitchen: {
          page_id: "other",
          source: "schedule",
          schedule_enabled: true,
          current_time: "08:45",
          current_day: "saturday",
          default_page_id: null,
          temporary_override: { active: true, page_id: "p", expires_at: "2026-12-12T20:00:00Z", remaining_seconds: 60 },
        } as ActiveScheduleResponse,
      },
    });
    expect(state.liveUntil).toBe("12:00");
    expect(state.showing).toEqual([
      expect.objectContaining({ boardId: "kitchen", held: true, pinned: false, until: "12:00" }),
    ]);
  });
});
