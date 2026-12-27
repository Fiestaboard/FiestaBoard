import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { useCollectionLiveState } from "@/components/collection-live-state";

import { server } from "./mocks/server";

const boards = [
  { id: "kitchen", name: "Kitchen", device_type: "flagship", enabled: true },
  { id: "den", name: "Den", device_type: "flagship", enabled: true },
];
const idle = {
  active: false,
  page_id: null,
  expires_at: null,
  remaining_seconds: null,
  revert_mode: null,
  revert_page_id: null,
};
const reached = (reachable: boolean | null) => ({
  configured: true,
  paused: false,
  active_page_id: null,
  health: {
    last_connected_at: null,
    last_update_at: null,
    latency_ms: 1,
    last_error_at: null,
    last_error: null,
    reachable,
    breaker_open: false,
  },
});
function hubStatus(boardsHealth: Record<string, ReturnType<typeof reached>> | "fail") {
  server.use(
    http.get("/api/v1/status", () =>
      boardsHealth === "fail"
        ? HttpResponse.json({ detail: "down" }, { status: 500 })
        : HttpResponse.json({ running: true, initialized: true, boards: boardsHealth }),
    ),
  );
}
function active(byBoard: Record<string, Record<string, unknown>>) {
  hubStatus({ kitchen: reached(true), den: reached(true) });
  server.use(
    http.get("/api/settings/board", () => HttpResponse.json({ boards })),
    http.get("/api/schedules/active/page", ({ request }) => {
      const id = new URL(request.url).searchParams.get("board_id") ?? "";
      const row = byBoard[id];
      if (!row) return new HttpResponse(null, { status: 500 });
      return HttpResponse.json({ source: "schedule", schedule_enabled: true, temporary_override: idle, ...row });
    }),
  );
}
function hook(id = "collection:morning") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderHook(() => useCollectionLiveState(id), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { ...view, client };
}
/** Waits until every display's read has settled (answered or failed), so "unknown" is not just "loading". */
async function settled(client: QueryClient) {
  await waitFor(() => {
    const reads = client.getQueryCache().findAll({ queryKey: ["schedules", "active"] });
    expect(reads.length).toBe(boards.length);
    for (const read of reads) expect(read.state.fetchStatus).toBe("idle");
    for (const read of reads) expect(read.state.status).not.toBe("pending");
  });
}

describe("useCollectionLiveState", () => {
  it("is inactive when the Schedule runs other things on every display", async () => {
    active({ kitchen: { page_id: "collection:art" }, den: { page_id: "page-1" } });
    const { result } = hook();
    await waitFor(() => expect(result.current).toEqual({ kind: "inactive", displays: [] }));
  });

  it("names the displays whose Schedule is running it", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    const { result } = hook();
    await waitFor(() => expect(result.current).toEqual({ kind: "live", displays: ["Kitchen"] }));
  });

  it("does not call a scheduled Collection live while Show now covers it", async () => {
    active({
      kitchen: { page_id: "collection:morning", temporary_override: { ...idle, active: true, page_id: "page-1" } },
      den: { page_id: "page-1" },
    });
    const { result } = hook();
    await waitFor(() => expect(result.current).toEqual({ kind: "inactive", displays: [] }));
  });

  it("says override when Show now put it up", async () => {
    active({
      kitchen: { page_id: "page-1", temporary_override: { ...idle, active: true, page_id: "collection:morning" } },
      den: { page_id: "page-1" },
    });
    const { result } = hook();
    await waitFor(() => expect(result.current).toEqual({ kind: "override", displays: ["Kitchen"] }));
  });

  it("is unknown, not inactive, when a display's state could not be read", async () => {
    active({ kitchen: { page_id: "page-1" } });
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("still reports a live display when another display could not be read", async () => {
    active({ kitchen: { page_id: "collection:morning" } });
    const { result } = hook();
    await waitFor(() => expect(result.current).toEqual({ kind: "live", displays: ["Kitchen"] }));
  });
});

// Independent review 2026-12 (P2): a schedule's choice is not confirmed output.
describe("useCollectionLiveState confirms output, not intent", () => {
  it("does not call a paused display's scheduled Collection live (it keeps what it showed)", async () => {
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ boards: [{ ...boards[0], paused: true }, boards[1]] })),
    );
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ boards: [{ ...boards[0], paused: true }, boards[1]] })),
    );
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not call a silenced display's scheduled Collection live", async () => {
    active({ kitchen: { page_id: "collection:morning", silenced: true }, den: { page_id: "page-1" } });
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("names Schedule and Show now displays together, each with its reason", async () => {
    active({
      kitchen: { page_id: "collection:morning" },
      den: { page_id: "page-1", temporary_override: { ...idle, active: true, page_id: "collection:morning" } },
    });
    const { result } = hook();
    await waitFor(() =>
      expect(result.current).toEqual({ kind: "live", displays: ["Kitchen"], overrideDisplays: ["Den"] }),
    );
  });

  it("takes the page and its end from the display, not from a dry run", async () => {
    active({
      kitchen: { page_id: "collection:morning", resolved_page_id: "page-7", resolved_next_check_seconds: 120 },
      den: { page_id: "page-1" },
    });
    const { result } = hook();
    await waitFor(() => expect(result.current.current?.pageId).toBe("page-7"));
    const until = Date.parse(result.current.current!.until!);
    expect(until - Date.now()).toBeGreaterThan(100_000);
    expect(until - Date.now()).toBeLessThanOrEqual(120_000);
  });

  it("counts the end from when the hub answered, so re-renders do not push it later", async () => {
    active({
      kitchen: { page_id: "collection:morning", resolved_page_id: "page-7", resolved_next_check_seconds: 120 },
      den: { page_id: "page-1" },
    });
    const { result, rerender, client } = hook();
    await waitFor(() => expect(result.current.current?.until).toBeTruthy());
    const answeredAt = client.getQueryState(["schedules", "active", "kitchen"])!.dataUpdatedAt;
    const first = result.current.current!.until;
    expect(Date.parse(first!)).toBe(answeredAt + 120_000);
    await new Promise((resolve) => setTimeout(resolve, 30));
    rerender();
    expect(result.current.current!.until).toBe(first);
  });

  it("claims no page or end once the display's answer has expired", async () => {
    active({
      kitchen: { page_id: "collection:morning", resolved_page_id: "page-7", resolved_next_check_seconds: 0 },
      den: { page_id: "page-1" },
    });
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "live", displays: ["Kitchen"], stale: true });
    expect(result.current.current).toBeUndefined();
  });

  it("stops claiming live after that display's refresh fails", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    const { result, client } = hook();
    await waitFor(() => expect(result.current.kind).toBe("live"));
    server.use(http.get("/api/schedules/active/page", () => new HttpResponse(null, { status: 500 })));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["schedules", "active"] });
    });
    await waitFor(() => expect(result.current).toEqual({ kind: "unknown", displays: [] }));
  });

  it("keeps a display it can confirm when another display's read fails", async () => {
    active({ kitchen: { page_id: "collection:morning" } });
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "live", displays: ["Kitchen"] });
  });
});

// Independent provisional review 2026-12-16 (P2 7): selection is not output.
describe("useCollectionLiveState checks a display before counting Show now or the Schedule", () => {
  const showNow = (page: string) => ({ temporary_override: { ...idle, active: true, page_id: page } });

  it("does not call a Show now on a paused display live", async () => {
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ boards: [{ ...boards[0], paused: true }, boards[1]] })),
    );
    active({ kitchen: { page_id: "page-1", ...showNow("collection:morning") }, den: { page_id: "page-1" } });
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ boards: [{ ...boards[0], paused: true }, boards[1]] })),
    );
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not call a Show now on a silenced display live", async () => {
    active({
      kitchen: { page_id: "page-1", silenced: true, ...showNow("collection:morning") },
      den: { page_id: "page-1" },
    });
    const { result, client } = hook();
    await settled(client);
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not call a scheduled Collection live on a display the hub cannot reach", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    hubStatus({ kitchen: reached(false), den: reached(true) });
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("success"));
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not call anything live while the hub status cannot be read", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    hubStatus("fail");
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("error"), { timeout: 5000 });
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });
});

// Independent checkpoint review 2026-12-16 (P2): only an Online display confirms output.
describe("useCollectionLiveState uses the Displays rule before counting a display", () => {
  it("does not count a physical display with no health report", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    hubStatus({ kitchen: { configured: true, paused: false, active_page_id: null } as never, den: reached(true) });
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("success"));
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not count a physical display the hub has not reached yet (reachable null)", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    hubStatus({ kitchen: reached(null), den: reached(true) });
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("success"));
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not count a display the hub reports paused", async () => {
    active({ kitchen: { page_id: "collection:morning" }, den: { page_id: "page-1" } });
    hubStatus({ kitchen: { ...reached(true), paused: true }, den: reached(true) });
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("success"));
    expect(result.current).toEqual({ kind: "unknown", displays: [] });
  });

  it("does not name a Show now whose end has passed", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    active({
      kitchen: {
        page_id: "page-1",
        temporary_override: { ...idle, active: true, page_id: "collection:morning", expires_at: past },
      },
      den: { page_id: "page-1" },
    });
    const { result, client } = hook();
    await settled(client);
    await waitFor(() => expect(client.getQueryState(["status"])?.status).toBe("success"));
    expect(result.current).toEqual({ kind: "inactive", displays: [] });
  });
});
