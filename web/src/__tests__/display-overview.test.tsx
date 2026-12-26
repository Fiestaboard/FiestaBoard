import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { DisplayOverview } from "@/components/displays/display-overview";
import type { BoardInstance } from "@/lib/api";

import { server } from "./mocks/server";

const kitchen = { id: "kitchen", name: "Kitchen", device_type: "flagship", enabled: true } as BoardInstance;
const tvPanel = { ...kitchen, device_type: "panel", output: "fiestapanel" } as BoardInstance;
const inAnHour = () => new Date(Date.now() + 3600000).toISOString();

function draw(detail: Record<string, unknown>, board: BoardInstance = kitchen) {
  server.use(
    http.get("/api/v1/boards/kitchen", () =>
      HttpResponse.json({ id: "kitchen", name: "Kitchen", source: "none", resolved_page_id: null, ...detail }),
    ),
    http.get("/api/v1/pages", () =>
      HttpResponse.json({
        pages: [
          { id: "pizza", name: "Pizza Special" },
          { id: "clock", name: "Clock & Date" },
        ],
        total: 2,
      }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <DisplayOverview board={board} onPlayback={() => {}} onDiagnostics={() => {}} />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

// BB-A-8: the Overview must agree with Home while an override runs.
describe("DisplayOverview while an override runs", () => {
  it("names the override's page, and when the Schedule takes back over", async () => {
    draw({
      override_page_id: "pizza",
      override_started_at: new Date().toISOString(),
      override_expires_at: inAnHour(),
      next_change_at: inAnHour(),
      next_change_reason: "override_ends",
      next_page_id: null,
    });
    expect(await screen.findByText(/Pizza Special/)).toBeInTheDocument();
    expect(screen.queryByText(/· None/)).not.toBeInTheDocument();
    expect(await screen.findByText(/then Schedule$/)).toBeInTheDocument();
    expect(screen.queryByText("No upcoming change reported")).not.toBeInTheDocument();
  });

  it("calls a composed override a composed message", async () => {
    draw({
      override_page_id: null,
      override_started_at: new Date().toISOString(),
      override_expires_at: inAnHour(),
      next_change_at: inAnHour(),
      next_change_reason: "override_ends",
      next_page_id: "clock",
    });
    expect(await screen.findByText(/Composed message/)).toBeInTheDocument();
    expect(await screen.findByText(/then Clock & Date/)).toBeInTheDocument();
  });

  it("still reports a change it cannot name a page for", async () => {
    draw({ next_change_at: inAnHour(), next_change_reason: "silence_starts", next_page_id: null });
    expect(await screen.findByText(/^Changes at /)).toBeInTheDocument();
  });
});

// The Displays list and this Overview must say the same status (one rule).
describe("DisplayOverview status agrees with the Displays list", () => {
  it("calls a connected output with no reachability probe Online, not Status unavailable", async () => {
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          boards: {
            kitchen: {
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
    draw({}, tvPanel);
    const summary = await screen.findByTestId("display-health-summary");
    await waitFor(() => expect(summary).toHaveTextContent("Online"));
    expect(summary).not.toHaveTextContent("Status unavailable");
    // Diagnostics says why it has no number, not that the status is missing.
    expect(screen.getByRole("button", { name: /Diagnostics/ })).not.toHaveTextContent("Status unavailable");
  });

  // Independent review 2026-12-16 (P2 6): cached Online must not outlive a failed refresh.
  it("stops saying Online once the status refresh fails, and says it again on recovery", async () => {
    let failing = false;
    server.use(
      http.get("/api/v1/status", () =>
        failing
          ? HttpResponse.json({ detail: "down" }, { status: 500 })
          : HttpResponse.json({
              running: true,
              initialized: true,
              boards: {
                kitchen: {
                  configured: true,
                  paused: false,
                  active_page_id: null,
                  health: {
                    last_connected_at: null,
                    last_update_at: null,
                    latency_ms: 3,
                    last_error_at: null,
                    last_error: null,
                    reachable: true,
                    breaker_open: false,
                  },
                },
              },
            }),
      ),
    );
    const { client } = draw({});
    const summary = await screen.findByTestId("display-health-summary");
    await waitFor(() => expect(summary).toHaveTextContent("Online"));
    failing = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["status"] });
    });
    await waitFor(() => expect(summary).toHaveTextContent("Status unavailable"), { timeout: 5000 });
    expect(summary).not.toHaveTextContent("Online");
    failing = false;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["status"] });
    });
    await waitFor(() => expect(summary).toHaveTextContent("Online"), { timeout: 5000 });
  });

  it("does not call a physical board Online before the hub has reached it", async () => {
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          boards: {
            kitchen: {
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
    draw({});
    const summary = await screen.findByTestId("display-health-summary");
    await waitFor(() => expect(summary).toHaveTextContent("Status unavailable"));
    expect(summary).not.toHaveTextContent("Online");
  });
});

describe("DisplayOverview rows (FK-9)", () => {
  it("ends the Silence and Diagnostics rows in the kit's ListRow chevron", async () => {
    draw({});
    for (const name of [/Silence/, /Diagnostics/]) {
      const row = await screen.findByRole("button", { name });
      expect(row.querySelector('[data-slot="list-row-chevron"]')).not.toBeNull();
    }
  });
});
