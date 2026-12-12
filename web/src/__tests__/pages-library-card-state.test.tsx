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

function renderLibrary() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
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
        // Kitchen: Show now holds Evening commute until 21:00. Den: Manual Mode pins Den family.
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
                  expires_at: new Date(2024, 0, 1, 21, 0).toISOString(),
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
    renderLibrary();
    await screen.findByText("Evening commute");
    await waitFor(() => expect(meta("live")).toHaveTextContent(/Live on Kitchen board\s*until 9:00/));
  });

  it("says Live on a board whose Manual Mode pins the page, until you change it", async () => {
    renderLibrary();
    await screen.findByText("Den family");
    await waitFor(() => expect(meta("den")).toHaveTextContent(/Live on Den TV\s*until you change it/));
  });

  it("says Scheduled with the window for a page a schedule shows", async () => {
    renderLibrary();
    await screen.findByText("Kitchen morning");
    await waitFor(() => expect(meta("sched")).toHaveTextContent(/Scheduled\s*7:00\s*AM–9:00\s*AM/));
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
});
