// WCAG 2.2 AA findings on /integrations (v11 a11y audit):
// - 4.1.3: searching the Installed tab down to nothing announced nothing.
// - 2.4.6 / 1.3.1: 86 Marketplace "Install" buttons had identical names with
//   nothing tying each to its plugin.
// - 3.1.2: plugin manifest text (English, never localized) carried the page's
//   language, so a screen reader read it with, say, a German voice.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import IntegrationsPage from "../../app/routes/integrations._index";
import { server } from "./mocks/server";

const plugin = (id: string) => ({
  id,
  name: id,
  category: "utility",
  version: "1.0.0",
  description: `${id} description`,
  author: "FiestaBoard",
  enabled: true,
  configured: true,
  icon: "puzzle",
  config: {},
  source: { source_type: "builtin" },
  update_available: false,
  instance_label: null,
  base_plugin_id: id,
});
const entry = (id: string, name: string) => ({
  id,
  name,
  description: `${name} on your board`,
  category: "utility",
  repository: `https://example.com/${id}`,
  branch: "main",
  author: "Example",
  icon: "puzzle",
  installed: false,
  plugin_type: "data",
});

function renderPage() {
  server.use(
    http.get("/api/plugins", () =>
      HttpResponse.json({
        plugins: [plugin("Weather"), plugin("Calendar")],
        total: 2,
        enabled_count: 2,
        plugin_system_enabled: true,
      }),
    ),
    http.get("/api/plugins/registry", () =>
      HttpResponse.json({ entries: [entry("tides", "Tides"), entry("moon", "Moon phase")] }),
    ),
    http.get("/api/oauth/connections", () => HttpResponse.json({ connections: [], redirect_uri: "" })),
  );
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <IntegrationsPage />
    </QueryClientProvider>,
  );
}

describe("Integrations accessibility", () => {
  it("announces how many installed integrations match the search, including none", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("list", { name: "Installed" });
    const search = screen.getByRole("textbox", { name: /search installed/i });
    const status = screen.getByTestId("installed-search-status");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toBeEmptyDOMElement();

    await user.type(search, "weath");
    await waitFor(() => expect(status).toHaveTextContent("1 installed integration matches"));
    await user.type(search, "zzz");
    await waitFor(() => expect(status).toHaveTextContent("No installed integrations match"));
    await user.clear(search);
    await waitFor(() => expect(status).toBeEmptyDOMElement());
  });

  it("ties each Marketplace Install button to its plugin's name", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: /Marketplace/ }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Install" })).toHaveLength(2));
    const installs = screen.getAllByRole("button", { name: "Install" });
    const descriptions = installs.map((button) => button.getAttribute("aria-describedby"));
    expect(new Set(descriptions).size).toBe(2);
    const described = installs.map(
      (button) => document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent,
    );
    expect(described).toEqual(
      expect.arrayContaining([expect.stringContaining("Tides"), expect.stringContaining("Moon phase")]),
    );
  });

  it("marks plugin manifest text as English", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: /Marketplace/ }));
    const name = await screen.findByText("Tides");
    const description = screen.getByText("Tides on your board");
    for (const text of [name, description]) {
      const marked = text.closest("[lang]");
      // Marked on the card itself, not inherited from <html>.
      expect(marked).not.toBe(document.documentElement);
      expect(marked).toHaveAttribute("lang", "en");
    }
  });
});
