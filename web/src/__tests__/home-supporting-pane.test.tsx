import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HomeSupportingPane } from "@/components/home/home-supporting-pane";
import type { BoardDetail, BoardInstance } from "@/lib/api";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));
vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const board = { id: "board-2", name: "Office", device_type: "flagship", enabled: true } as BoardInstance;
const detail = (extra = {}) =>
  ({
    next_change_at: new Date(Date.now() + 3600000).toISOString(),
    next_change_reason: "schedule",
    next_page_id: "page-2",
    ...extra,
  }) as BoardDetail;
const refresh = vi.fn();
function draw(extra: Record<string, unknown> = {}) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}
    >
      <HomeSupportingPane
        board={board}
        scheduleEnabled={true}
        detail={detail()}
        pageName="Evening"
        nameOf={(id) => (id === "page-2" ? "Good night" : null)}
        refresh={refresh}
        {...extra}
      />
    </QueryClientProvider>,
  );
}
async function drawWithOthers() {
  const { CurrentBoardProvider } = await import("@/components/current-board-context");
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CurrentBoardProvider>
        <HomeSupportingPane
          board={board}
          scheduleEnabled={true}
          detail={detail()}
          pageName="Evening"
          nameOf={(id) => (id === "page-2" ? "Good night" : null)}
          refresh={refresh}
        />
      </CurrentBoardProvider>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
/** md and up (768 px): the heading names the display. */
function wide(matches = true) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matches && query.includes("min-width: 768"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}
// The heading says its label once: it rendered a phone and a desktop copy
// side by side, so its text read "Up nextUp next · Office".
describe("the Up next heading", () => {
  it("reads once, naming the display, from md up", () => {
    wide();
    draw();
    expect(screen.getByRole("heading", { name: /^Up next/ }).textContent).toBe("Up next · Office");
  });
  it("reads once, without the display, on a phone", () => {
    wide(false);
    draw();
    expect(screen.getByRole("heading", { name: /^Up next/ }).textContent).toBe("Up next");
  });
});
describe("Home supporting pane", () => {
  it("shows the one authoritative next event and display name", () => {
    wide();
    draw();
    expect(screen.getByText("Good night")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Up next · Office" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View Schedule" })).toHaveAttribute("href", "/schedule");
  });
  // FABLE-2693: Up next says the hub's hour (Los Angeles), as the card above it does; the
  // runner is in UTC.
  it("says each upcoming change on the hub's clock", async () => {
    server.use(
      http.get("/api/settings/all", () => HttpResponse.json({ general: { timezone: "America/Los_Angeles" } })),
    );
    const at = new Date(Date.now() + 2 * 3600000);
    const clock = (timeZone: string) =>
      new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(at);
    draw({ detail: detail({ next_change_at: at.toISOString() }) });
    const [event] = screen.getAllByTestId("home-next-event");
    await waitFor(() => expect(event).toHaveTextContent(clock("America/Los_Angeles")));
    expect(event).not.toHaveTextContent(clock("UTC"));
  });
  it("names Schedule resuming when H2 says override_ends", () => {
    draw({ detail: detail({ next_change_reason: "override_ends" }) });
    expect(screen.getByText("Schedule resumes")).toBeInTheDocument();
    expect(screen.getByText("Good night")).toBeInTheDocument();
  });
  it.each([null, "bad-date", "2000-01-01T00:00:00Z"])("never invents an event for %s", (at) => {
    draw({ detail: detail({ next_change_at: at }) });
    expect(screen.queryByText("Good night")).not.toBeInTheDocument();
    expect(screen.getByText("No upcoming change reported by the hub.")).toBeInTheDocument();
  });
  it("does not invent a page name when H2 cannot name one", () => {
    draw({ detail: detail({ next_page_id: null }) });
    expect(screen.getByText("Schedule changes")).toBeInTheDocument();
  });
  it("lists up to three upcoming changes with their pages (BB-A-23)", () => {
    const at = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
    draw({
      nameOf: (id: string | null | undefined) =>
        ({ "page-2": "Good night", "page-3": "Morning commute", "page-4": "Lunch" })[id ?? ""] ?? null,
      detail: detail({
        next_change_at: at(1),
        next_change_reason: "override_ends",
        next_page_id: "page-2",
        upcoming_changes: [
          { at: at(1), reason: "override_ends", page_id: "page-2" },
          { at: at(2), reason: "schedule", page_id: "page-3" },
          { at: at(3), reason: "schedule", page_id: "page-4" },
        ],
      }),
    });
    const events = screen.getAllByTestId("home-next-event");
    expect(events).toHaveLength(3);
    expect(events[0]).toHaveTextContent("Schedule resumes");
    expect(events[0]).toHaveTextContent("Good night");
    expect(events[1]).toHaveTextContent("Morning commute");
    expect(events[2]).toHaveTextContent("Lunch");
  });
  it("does not offer an immediate switch before schedule state is known", () => {
    draw({ scheduleEnabled: undefined });
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
  it("enables only this display, and Undo restores its Manual Mode", async () => {
    const writes: unknown[] = [];
    server.use(
      http.get("/api/v1/boards/board-2", () => HttpResponse.json({ schedule_enabled: true })),
      http.patch("/api/v1/boards/board-2", async ({ request }) => {
        writes.push(await request.json());
        return HttpResponse.json({ schedule_enabled: writes.length === 1 });
      }),
    );
    draw({ scheduleEnabled: false });
    fireEvent.click(screen.getByRole("switch", { name: "Schedule Mode" }));
    await waitFor(() => expect(writes).toEqual([{ schedule_enabled: true }]));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const options = vi.mocked(toast.success).mock.calls[0][1];
    if (options?.action) await (options.action as unknown as { onClick: () => Promise<void> }).onClick();
    await waitFor(() => expect(writes).toEqual([{ schedule_enabled: true }, { schedule_enabled: false }]));
    expect(refresh).toHaveBeenCalled();
  });
  it("reports a failed switch without claiming Schedule Mode resumed", async () => {
    server.use(http.patch("/api/v1/boards/board-2", () => new HttpResponse(null, { status: 500 })));
    draw({ scheduleEnabled: false });
    fireEvent.click(screen.getByRole("switch", { name: "Schedule Mode" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("Other displays", () => {
  it("selects another display using its own frame and mode without nested controls", async () => {
    server.use(
      http.get("/api/settings/board", () =>
        HttpResponse.json({ boards: [board, { ...board, id: "board-3", name: "Lobby" }] }),
      ),
      http.get("/api/schedules/active/page", ({ request }) =>
        HttpResponse.json({
          schedule_enabled: false,
          page_id: new URL(request.url).searchParams.get("board_id") === "board-3" ? "page-2" : null,
        }),
      ),
    );
    const { CurrentBoardProvider, useCurrentBoard } = await import("@/components/current-board-context");
    function Selection() {
      const { currentBoardId } = useCurrentBoard();
      return <output aria-label="Selected display">{currentBoardId}</output>;
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CurrentBoardProvider>
          <Selection />
          <HomeSupportingPane
            board={board}
            scheduleEnabled={true}
            detail={detail()}
            pageName="Evening"
            nameOf={(id) => (id === "page-2" ? "Good night" : null)}
            refresh={refresh}
          />
        </CurrentBoardProvider>
      </QueryClientProvider>,
    );
    const other = await screen.findByRole("button", { name: "Manage Lobby" });
    await waitFor(() => expect(other).toHaveTextContent("Manual Mode · Good night"));
    expect(other.querySelector("button, [tabindex='0']")).toBeNull();
    expect(screen.queryByRole("button", { name: "Manage Office" })).not.toBeInTheDocument();
    fireEvent.click(other);
    await waitFor(() => expect(screen.getByLabelText("Selected display")).toHaveTextContent("board-3"));
  });

  // The dot used to be the only cue (and Home's rule differed from Displays'):
  // a FiestaPanel TV read Online on Displays but grey here, and its mode and
  // page were hidden from screen readers by the row's aria-label.
  it("says the Displays list's status and the row's mode to assistive tech", async () => {
    server.use(
      http.get("/api/settings/board", () =>
        HttpResponse.json({ boards: [board, { ...board, id: "board-3", name: "Lobby", output: "fiestapanel" }] }),
      ),
      http.get("/api/schedules/active/page", () => HttpResponse.json({ schedule_enabled: false, page_id: "page-2" })),
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          boards: {
            "board-3": {
              configured: true,
              paused: false,
              active_page_id: null,
              output_status: { state: "connected", message: "" },
              health: {
                last_connected_at: null,
                last_update_at: null,
                latency_ms: null,
                last_error_at: null,
                last_error: null,
                reachable: null,
                breaker_open: false,
              },
            },
          },
        }),
      ),
    );
    await drawWithOthers();
    const other = await screen.findByRole("button", { name: "Manage Lobby" });
    await waitFor(() => expect(other).toHaveAccessibleDescription("Online, Manual Mode · Good night"));
  });

  it("says Can't reach for a display the hub cannot reach", async () => {
    server.use(
      http.get("/api/settings/board", () =>
        HttpResponse.json({ boards: [board, { ...board, id: "board-3", name: "Lobby" }] }),
      ),
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          boards: {
            "board-3": {
              configured: true,
              paused: false,
              active_page_id: null,
              health: {
                last_connected_at: null,
                last_update_at: null,
                latency_ms: null,
                last_error_at: null,
                last_error: "timeout",
                reachable: false,
                breaker_open: false,
              },
            },
          },
        }),
      ),
    );
    await drawWithOthers();
    const other = await screen.findByRole("button", { name: "Manage Lobby" });
    await waitFor(() => expect(other).toHaveAccessibleDescription(/^Can't reach, Offline$/));
  });
});

describe("Schedule Undo lifetime", () => {
  it("retires the old Home Undo when leaving Home", async () => {
    server.use(http.patch("/api/v1/boards/board-2", () => HttpResponse.json({ schedule_enabled: true })));
    const view = draw({ scheduleEnabled: false });
    fireEvent.click(screen.getByRole("switch", { name: "Schedule Mode" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    view.unmount();
    expect(toast.dismiss).toHaveBeenCalledWith("home-schedule:board-2");
  });
  it("does not offer stale Undo when the enable finishes after leaving Home", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.patch("/api/v1/boards/board-2", async () => {
        await pending;
        return HttpResponse.json({ schedule_enabled: true });
      }),
    );
    const view = draw({ scheduleEnabled: false });
    fireEvent.click(screen.getByRole("switch", { name: "Schedule Mode" }));
    view.unmount();
    release();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });
});

it("keeps a retired Undo inert after A → B → A, including an in-flight status read", async () => {
  let release!: () => void;
  let reading = false;
  let writes = 0;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.use(
    http.patch("/api/v1/boards/board-2", () => {
      writes += 1;
      return HttpResponse.json({ schedule_enabled: true });
    }),
    http.get("/api/v1/boards/board-2", async () => {
      reading = true;
      await pending;
      return HttpResponse.json({ schedule_enabled: true });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const pane = (selected: BoardInstance) => (
    <QueryClientProvider client={client}>
      <HomeSupportingPane
        board={selected}
        scheduleEnabled={false}
        detail={detail()}
        pageName="Evening"
        nameOf={() => null}
        refresh={refresh}
      />
    </QueryClientProvider>
  );
  const view = render(pane(board));
  fireEvent.click(screen.getByRole("switch", { name: "Schedule Mode" }));
  await waitFor(() => expect(toast.success).toHaveBeenCalled());
  const undo = (vi.mocked(toast.success).mock.calls[0][1]?.action as unknown as { onClick: () => Promise<void> })
    .onClick;
  const undoing = undo();
  await waitFor(() => expect(reading).toBe(true));
  view.rerender(pane({ ...board, id: "board-3", name: "Lobby" }));
  view.rerender(pane(board));
  release();
  await undoing;
  expect(writes).toBe(1);
  await undo();
  expect(writes).toBe(1);
});

it("names another display's Collection rather than mislabeling it Schedule Mode", async () => {
  server.use(
    http.get("/api/settings/board", () =>
      HttpResponse.json({ boards: [board, { ...board, id: "board-3", name: "Desk" }] }),
    ),
    http.get("/api/schedules/active/page", () =>
      HttpResponse.json({ schedule_enabled: true, page_id: "collection:agenda" }),
    ),
  );
  const { CurrentBoardProvider } = await import("@/components/current-board-context");
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CurrentBoardProvider>
        <HomeSupportingPane
          board={board}
          scheduleEnabled
          detail={detail()}
          pageName="Evening"
          nameOf={() => "Desk agenda"}
          refresh={refresh}
        />
      </CurrentBoardProvider>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Manage Desk" })).toHaveTextContent("Collection · Desk agenda"),
  );
});
