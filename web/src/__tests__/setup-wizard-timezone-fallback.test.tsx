/**
 * A browser timezone the hub cannot load must never block setup.
 *
 * The hub refuses a timezone zoneinfo cannot load (422). Some browsers report
 * "Etc/Unknown", or a zone the hub's tz database does not have, so the wizard
 * falls back to "UTC": up front when the browser's zone is not a zone this
 * browser lists, and by retrying once when the hub still refuses it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SetupWizard } from "@/components/wizard";
import { browserTimeZone } from "@/lib/timezone-utils";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }));

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

function browserReports(zone: string) {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...real.call(this), timeZone: zone };
  });
}

let writes: Array<Record<string, unknown>> = [];

beforeEach(() => {
  localStorage.clear();
  writes = [];
  vi.mocked(toast.warning).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderWizard() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SetupWizard />
    </QueryClientProvider>,
  );
}

describe("browserTimeZone", () => {
  it("keeps a zone the browser lists", () => {
    browserReports("America/New_York");
    expect(browserTimeZone()).toBe("America/New_York");
  });

  it("falls back to UTC for Etc/Unknown", () => {
    browserReports("Etc/Unknown");
    expect(browserTimeZone()).toBe("UTC");
  });

  it("falls back to UTC for an empty zone", () => {
    browserReports("");
    expect(browserTimeZone()).toBe("UTC");
  });
});

describe("the setup wizard's timezone", () => {
  it("sends UTC, not Etc/Unknown, when the browser cannot name its zone", async () => {
    browserReports("Etc/Unknown");
    server.use(
      http.put("/api/config/general", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        writes.push(body);
        return HttpResponse.json({ timezone: body.timezone, instance_name: body.instance_name });
      }),
    );
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Get started" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].timezone).toBe("UTC");
  });

  it("retries with UTC when the hub refuses the chosen zone, tells the user, and carries on", async () => {
    browserReports("America/New_York");
    server.use(
      http.put("/api/config/general", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        writes.push(body);
        if (body.timezone !== "UTC") {
          return HttpResponse.json(
            {
              detail: [
                {
                  loc: ["body", "timezone"],
                  msg: "Value error, timezone must be an IANA time zone name",
                  type: "value_error",
                },
              ],
            },
            { status: 422 },
          );
        }
        return HttpResponse.json({ timezone: body.timezone, instance_name: body.instance_name });
      }),
    );
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Get started" }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((w) => w.timezone)).toEqual(["America/New_York", "UTC"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /I'll add a display later/ })).toBeInTheDocument();
    // The user's choice was replaced, so say so rather than switching silently.
    expect(toast.warning).toHaveBeenCalledWith(
      "We couldn't use America/New_York, so the hub is set to UTC. You can change it in Settings.",
      expect.objectContaining({ duration: Infinity }),
    );
  });

  it("still reports a refusal that is not about the timezone", async () => {
    browserReports("America/New_York");
    server.use(
      http.put("/api/config/general", async ({ request }) => {
        writes.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(
          {
            detail: [
              {
                loc: ["body", "instance_name"],
                msg: "String should have at most 200 characters",
                type: "string_too_long",
              },
            ],
          },
          { status: 422 },
        );
      }),
    );
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Get started" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("the setup wizard after data was set aside", () => {
  it("explains a quarantine instead of a silent first run", async () => {
    browserReports("America/New_York");
    server.use(
      http.get("/api/health", () =>
        HttpResponse.json({
          status: "ok",
          service_running: true,
          version: "11.0.0",
          quarantined_stores: ["config.json"],
        }),
      ),
    );
    renderWizard();
    const banner = await screen.findByTestId("store-quarantine-banner");
    expect(banner).toHaveTextContent("config.json");
    // The wizard's own way out to Settings → System (as "Restore from a backup…").
    expect(screen.getByRole("button", { name: "Restore a backup" })).toBeInTheDocument();
  });

  it("shows no quarantine notice on an ordinary first run", async () => {
    browserReports("America/New_York");
    renderWizard();
    await screen.findByRole("button", { name: "Get started" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("store-quarantine-banner")).not.toBeInTheDocument();
  });
});
