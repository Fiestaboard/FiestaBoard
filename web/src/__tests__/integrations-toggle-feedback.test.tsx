/**
 * Turning an integration on or off from its detail pane (B16, B17): the
 * toast names it by its display name in the reader's language, not by its id
 * ("countdown enabled").
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IntegrationsSection } from "../../app/routes/integrations";
import IntegrationsPage from "../../app/routes/integrations._index";
import { server } from "./mocks/server";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), toasts) }));

const plugin = (id: string, name: string, configured = true) => ({
  id,
  name,
  category: "utility",
  version: "1.3.1",
  description: `${name} description`,
  author: "FiestaBoard",
  enabled: true,
  configured,
  icon: "puzzle",
  config: {},
  source: { source_type: "builtin" },
  plugin_type: "data",
  update_available: false,
  instance_label: null,
  base_plugin_id: id,
});

const detail = (id: string, name: string) => ({
  ...plugin(id, name),
  config: { event_name: "Launch" },
  settings_schema: {
    type: "object",
    properties: {
      enabled: { type: "boolean", title: "Enable", default: true },
      event_name: { type: "string", title: "Event Name" },
    },
  },
  variables: { simple: { days: { description: "Days left" }, label: { description: "Event name" } } },
  max_lengths: {},
  env_vars: [],
  documentation: "README.md",
  has_demo: true,
  demo_page_id: null,
  instances: [],
});

const toggles: string[] = [];

beforeEach(() => {
  toggles.length = 0;
  toasts.success.mockClear();
  toasts.error.mockClear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.startsWith("(min-width: 768"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  server.use(
    http.get("/api/plugins", () =>
      HttpResponse.json({
        plugins: [plugin("countdown", "Countdown"), plugin("weather", "Weather", false)],
        total: 2,
        enabled_count: 2,
        plugin_system_enabled: true,
      }),
    ),
    http.get("/api/plugins/registry", () => HttpResponse.json({ entries: [] })),
    http.get("/api/oauth/connections", () => HttpResponse.json({ connections: [], redirect_uri: "" })),
    http.get("/api/settings/plugins", () => HttpResponse.json({ auto_update: false })),
    http.get("/api/v1/plugins/countdown", () => HttpResponse.json(detail("countdown", "Countdown"))),
    http.get("/api/v1/plugins/weather", () => HttpResponse.json(detail("weather", "Weather"))),
    http.get("/api/v1/plugins/:id/data", () => HttpResponse.json({ available: true, data: {} })),
    http.patch("/api/v1/plugins/:id", async ({ params, request }) => {
      const body = (await request.json()) as { enabled?: boolean };
      toggles.push(`${body.enabled ? "enable" : "disable"} ${params.id}`);
      return HttpResponse.json(detail(String(params.id), String(params.id)));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <IntegrationsSection>
        <IntegrationsPage />
      </IntegrationsSection>
    </QueryClientProvider>,
  );
}

async function openPane(user: ReturnType<typeof userEvent.setup>, name: string) {
  renderSection();
  const row = await waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button[data-slot=list-row]")].find((el) =>
      el.textContent?.includes(name),
    );
    expect(found).toBeDefined();
    return found!;
  });
  await user.click(row);
  const pane = await screen.findByRole("complementary", { name: "Integration settings" });
  await within(pane).findByLabelText("Event Name");
  return pane;
}

describe("integration on/off toasts (B16)", () => {
  async function toggleFromMenu(user: ReturnType<typeof userEvent.setup>) {
    await openPane(user, "Countdown");
    const header = document.querySelector<HTMLElement>("[data-slot=page-header]")!;
    await user.click(within(header).getByRole("button", { name: "Integration options" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Enabled" }));
  }

  it("names the integration by its display name", async () => {
    await toggleFromMenu(userEvent.setup());
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith("Countdown turned off"));
  });

  it("names it by its display name when the change fails", async () => {
    server.use(http.patch("/api/v1/plugins/:id", () => HttpResponse.json({ detail: "nope" }, { status: 500 })));
    await toggleFromMenu(userEvent.setup());
    await waitFor(() => expect(toasts.error).toHaveBeenCalled());
    expect(toasts.error.mock.calls[0][0]).toMatch(/^Couldn’t turn Countdown off/);
  });
});

// B17: the switch was only a checkbox in the header's "…" menu; the pane shows it.
describe("the detail pane's own on/off switch (B17)", () => {
  it("shows a visible, labelled switch in the pane that turns the integration off", async () => {
    const user = userEvent.setup();
    const pane = await openPane(user, "Countdown");
    const toggle = within(pane).getByRole("switch", { name: "Enabled" });
    expect(toggle).toBeVisible();
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(toggles).toEqual(["disable countdown"]));
  });
});
