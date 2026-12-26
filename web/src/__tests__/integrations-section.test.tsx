/**
 * Integrations is a section: its header holds still while a plugin's page
 * opens beneath it under "Integrations › <plugin>", and the crumb goes back to
 * the Marketplace tab the plugin was opened from.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { IntegrationsSection } from "../../app/routes/integrations";
import PluginDetailPage from "../../app/routes/integrations.$pluginId";
import { server } from "./mocks/server";

const API_BASE = "/api";
const params: { pluginId?: string } = {};

vi.mock("@/hooks/use-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-router")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  useParams: () => params,
}));

vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function mockRegistry({ installed = false } = {}) {
  server.use(
    http.get(`${API_BASE}/plugins`, () =>
      HttpResponse.json({ plugins: [], plugin_system_enabled: true, total: 0, enabled_count: 0 }),
    ),
    http.get(`${API_BASE}/plugins/registry`, () =>
      HttpResponse.json({
        entries: [
          {
            id: "weather",
            name: "Weather",
            description: "Current conditions on your board",
            category: "weather",
            repository: "https://example.com/weather",
            branch: "main",
            author: "FiestaBoard",
            fiestaboard_version: ">=8.0.0",
            icon: "puzzle",
            installed,
          },
        ],
      }),
    ),
  );
}

function renderSection(child: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <IntegrationsSection>{child}</IntegrationsSection>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  delete params.pluginId;
});

describe("/integrations section", () => {
  it("offers the Integration options (Check for updates) button on the section header at the list", () => {
    mockRegistry();
    renderSection(<p>list</p>);
    expect(screen.getByRole("heading", { level: 1, name: "Integrations" })).toBeInTheDocument();
    // 07d `324:40267` draws a "…" here; Check for updates is its item (BB-FC-8).
    expect(screen.getByRole("button", { name: "Integration options" }).closest("[inert]")).toBeNull();
  });

  it("leaves no plugin-settings anchor in the collapsed header on a plugin's page", async () => {
    mockRegistry();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    await screen.findByRole("heading", { level: 2, name: "Weather" });
    // The AI walkthrough for update_setting(category="plugins") must never
    // spotlight something tucked away (inert, zero height).
    expect(document.querySelector("[inert] [data-ai-anchor^='settings.plugins']")).toBeNull();
  });

  it("names the open plugin under a breadcrumb back to the Marketplace", async () => {
    mockRegistry();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Integrations" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Weather" })).toBeInTheDocument();
    const trail = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(trail).getByRole("link", { name: "Integrations" })).toHaveAttribute(
      "href",
      "/integrations?tab=marketplace",
    );
  });

  it("drops the old Back to Marketplace link and the page's own h1", async () => {
    mockRegistry();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    await screen.findByRole("heading", { level: 2, name: "Weather" });
    expect(screen.queryByRole("link", { name: /back to marketplace/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("says what the plugin is right under its name: description, category, author, version", async () => {
    mockRegistry();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    await screen.findByRole("heading", { level: 2, name: "Weather" });
    const subheader = within(document.querySelector<HTMLElement>("[data-slot=page-subheader]")!);
    expect(subheader.getByText("Current conditions on your board")).toBeInTheDocument();
    expect(subheader.getByText(/FiestaBoard$/)).toBeInTheDocument();
    expect(subheader.getByText(/>=8\.0\.0/)).toBeInTheDocument();
    // …and only there: the page body no longer repeats it in an untitled block.
    expect(screen.getAllByText("Current conditions on your board")).toHaveLength(1);
  });

  it("puts Install on the sub-header row beside the plugin's name", async () => {
    mockRegistry();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    const subheader = document.querySelector<HTMLElement>("[data-slot=page-subheader]")!;
    expect(await within(subheader).findByRole("button", { name: /install/i })).toBeInTheDocument();
  });
});

describe("Integrations tab titles (2.4.2)", () => {
  it("names the section, then the open plugin", async () => {
    mockRegistry();
    const { unmount } = renderSection(<p>list</p>);
    await waitFor(() => expect(document.title).toBe("Integrations · FiestaBoard"));
    unmount();
    params.pluginId = "weather";
    renderSection(<PluginDetailPage />);
    await waitFor(() => expect(document.title).toBe("Weather · FiestaBoard"));
  });
});

// B18: the Marketplace card's "Community" marker is on the plugin's own page too.
describe("plugin page provenance (B18)", () => {
  function registryFrom(repository: string) {
    mockRegistry();
    server.use(
      http.get(`${API_BASE}/plugins/registry`, () =>
        HttpResponse.json({
          entries: [
            {
              id: "weather",
              name: "Weather",
              description: "Current conditions on your board",
              category: "weather",
              repository,
              branch: "main",
              author: "FiestaBoard",
              icon: "puzzle",
              installed: false,
            },
          ],
        }),
      ),
    );
    params.pluginId = "weather";
  }

  it("marks a plugin from a community repository as Community, as its Marketplace card does", async () => {
    registryFrom("https://github.com/someone/fiestaboard-plugin--weather");
    renderSection(<PluginDetailPage />);
    const author = await screen.findByText("by FiestaBoard");
    expect(within(author.parentElement!).getByText("Community")).toBeInTheDocument();
  });

  it("marks nothing for a plugin from the FiestaBoard organisation", async () => {
    registryFrom("https://github.com/Fiestaboard/fiestaboard-plugin--weather");
    renderSection(<PluginDetailPage />);
    await screen.findByText("by FiestaBoard");
    expect(screen.queryByText("Community")).not.toBeInTheDocument();
  });
});
