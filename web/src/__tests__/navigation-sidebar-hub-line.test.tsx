/**
 * The BoardSelector hub line (slice 2.3, WEB-09; 07a `302:2146`): the address
 * this page was opened at, then Online / Remote / Can't reach with its dot,
 * from the shared status poll.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { GlobalAiPanelProvider } from "@/components/global-ai-panel-context";
import { SidebarProvider } from "@/components/sidebar-context";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

const mockPathname = vi.fn(() => "/");
vi.mock("@/hooks/use-router", () => ({
  usePathname: () => mockPathname(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

import { NavigationSidebar } from "@/components/navigation-sidebar";

function Wrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <GlobalAiPanelProvider>
        <SidebarProvider>
          <CurrentBoardProvider>
            <ConfigOverridesProvider>
              <ThemeProvider attribute="class" defaultTheme="light">
                {children}
              </ThemeProvider>
            </ConfigOverridesProvider>
          </CurrentBoardProvider>
        </SidebarProvider>
      </GlobalAiPanelProvider>
    </QueryClientProvider>
  );
}

/** Below 768px the tab bar and the header pill are the chrome (`matchMedia`). */
function setPhone(phone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query.includes("max-width: 767.98px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => setPhone(false));

function twoBoards() {
  server.use(
    http.get("/api/settings/board", () =>
      HttpResponse.json({
        board_type: "black",
        boards: [
          { id: "kitchen", name: "Kitchen board", device_type: "flagship" },
          { id: "clock", name: "Entry clock", device_type: "flagship" },
        ],
        devices: ["flagship"],
      }),
    ),
  );
}

function hubLines(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-slot="board-selector-hub"]'));
}

describe("NavigationSidebar hub line", () => {
  it("reads 'host · Online' on the home network while the hub answers", async () => {
    twoBoards();
    render(<NavigationSidebar />, { wrapper: Wrapper });

    const host = window.location.hostname;
    // No state is claimed until the hub has answered; then "host · Online".
    await waitFor(() => expect(hubLines().some((line) => line.textContent?.includes(`${host} · Online`))).toBe(true));
  });

  it("reads Can't reach once the status poll gets no answer", async () => {
    twoBoards();
    server.use(http.get("/api/v1/status", () => HttpResponse.error()));
    render(<NavigationSidebar />, { wrapper: Wrapper });

    await waitFor(() => expect(hubLines().some((line) => line.textContent?.includes("Can't reach"))).toBe(true), {
      timeout: 3000,
    });
  });

  it("asks the hub nothing on a chromeless screen (the TV viewer)", async () => {
    mockPathname.mockReturnValue("/p/1");
    let statusCalls = 0;
    twoBoards();
    server.use(
      http.get("/api/v1/status", () => {
        statusCalls += 1;
        return HttpResponse.json({ running: true, initialized: true, config_summary: {} });
      }),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 100));
    expect(statusCalls).toBe(0);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    mockPathname.mockReturnValue("/");
  });
});

describe("the selected display's own state (BB-A-10)", () => {
  it("marks a display that needs a look, so the header never calls it fine", async () => {
    setPhone(true);
    twoBoards();
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          config_summary: {},
          boards: { kitchen: { health: { reachable: false } } },
        }),
      ),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    const triggers = await screen.findAllByRole("combobox", { name: /board/i });
    await waitFor(() => {
      for (const trigger of triggers) {
        const described = (trigger.getAttribute("aria-describedby") ?? "")
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "");
        expect(described).toContain("Needs a look");
      }
    });
  });
});

describe("the switcher's line and its dot agree (A22)", () => {
  it("reads 'Needs a look' under a selected display that needs one, not a green Online", async () => {
    twoBoards();
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          config_summary: {},
          boards: { kitchen: { health: { reachable: false } } },
        }),
      ),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    const host = window.location.hostname;
    await waitFor(() =>
      expect(hubLines().some((line) => line.textContent?.includes(`${host} · Needs a look`))).toBe(true),
    );
    expect(hubLines().some((line) => line.textContent?.includes("Online"))).toBe(false);
  });

  it("keeps the hub's own state while the selected display is fine", async () => {
    twoBoards();
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          config_summary: {},
          boards: { clock: { health: { reachable: false } } },
        }),
      ),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    const host = window.location.hostname;
    await waitFor(() => expect(hubLines().some((line) => line.textContent?.includes(`${host} · Online`))).toBe(true));
    expect(hubLines().some((line) => line.textContent?.includes("Needs a look"))).toBe(false);
  });
});

describe("one hub-state source", () => {
  const host = () => window.location.hostname;
  const pill = () => document.querySelector<HTMLElement>('[data-slot="board-selector-hub"]');

  async function openMore() {
    const user = userEvent.setup();
    const tabBar = document.querySelector<HTMLElement>('[data-slot="sidebar-bottom-nav"]')!;
    await user.click(within(tabBar).getByRole("button", { name: "More" }));
    return screen.getByRole("dialog", { name: "Navigation menu" });
  }

  it("gives the phone header pill its hub line: 'Online · host'", async () => {
    setPhone(true);
    twoBoards();
    render(<NavigationSidebar />, { wrapper: Wrapper });
    await waitFor(() => expect(pill()?.textContent).toContain(`Online · ${host()}`));
  });

  it.each([
    ["Online", () => HttpResponse.json({ running: true, initialized: true, config_summary: {} })],
    ["Can't reach", () => HttpResponse.error()],
  ])("the header pill and the More drawer's line say the same thing (%s)", async (word, answer) => {
    setPhone(true);
    twoBoards();
    server.use(
      http.get("/api/v1/status", answer),
      http.get("/api/version", () => HttpResponse.json({ running_version: "2.0.1" })),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    await waitFor(() => expect(pill()?.textContent).toContain(word), { timeout: 3000 });

    const drawer = await openMore();
    const line = await waitFor(() => {
      const el = drawer.querySelector<HTMLElement>('[data-slot="hub-line"]');
      expect(el?.textContent).toContain(`${host()} · ${word}`);
      return el!;
    });
    // Both read the same state, so their words match exactly.
    expect(pill()!.textContent).toContain(word);
    expect(line.textContent).not.toContain(word === "Online" ? "Can't reach" : "Online");
  });

  it("adds no status poll on a single-board install, where the switcher never shows", async () => {
    // One real display (it has a connection): not the untouched placeholder.
    server.use(
      http.get("/api/settings/board", () =>
        HttpResponse.json({
          board_type: "black",
          boards: [
            {
              id: "kitchen",
              name: "Kitchen board",
              device_type: "flagship",
              output: "vestaboard",
              output_config: { host: "192.0.2.10" },
            },
          ],
          devices: ["flagship"],
        }),
      ),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <GlobalAiPanelProvider>
          <SidebarProvider>
            <CurrentBoardProvider>
              <ConfigOverridesProvider>
                <ThemeProvider attribute="class" defaultTheme="light">
                  <NavigationSidebar />
                </ThemeProvider>
              </ConfigOverridesProvider>
            </CurrentBoardProvider>
          </SidebarProvider>
        </GlobalAiPanelProvider>
      </QueryClientProvider>,
    );
    // The one board has loaded (the list rendered) and the switcher is absent.
    await screen.findAllByRole("link", { name: "Home" });
    await new Promise((r) => setTimeout(r, 150));
    expect(document.querySelector('[data-slot="board-selector-hub"]')).toBeNull();
    const status = queryClient.getQueryCache().find({ queryKey: ["status"] });
    expect(status?.state.dataUpdateCount ?? 0).toBe(0);
    expect(status?.state.errorUpdateCount ?? 0).toBe(0);
    expect(status?.state.fetchStatus ?? "idle").toBe("idle");
  });
});

describe("each display's line in the switcher (BB-A-11)", () => {
  it("reads 'Type W×H · page' under each display's name", async () => {
    twoBoards();
    server.use(
      http.get("/api/v1/status", () =>
        HttpResponse.json({
          running: true,
          initialized: true,
          config_summary: {},
          boards: { kitchen: { active_page_id: "pizza" }, clock: {} },
        }),
      ),
      http.get("/api/v1/pages", () =>
        HttpResponse.json({ pages: [{ id: "pizza", name: "Pizza Special", device_type: "flagship" }], total: 1 }),
      ),
    );
    render(<NavigationSidebar />, { wrapper: Wrapper });
    const [trigger] = await screen.findAllByRole("combobox", { name: /board/i });
    await userEvent.click(trigger);
    const kitchen = await screen.findByRole("option", { name: /Kitchen board/ });
    await waitFor(() => expect(kitchen).toHaveTextContent("Flagship 22 × 6 · Pizza Special"));
    // No page known: the type and size alone.
    const clock = screen.getByRole("option", { name: /Entry clock/ });
    expect(clock).toHaveTextContent("Flagship 22 × 6");
    expect(clock).not.toHaveTextContent("·");
  });
});

// BB-FH-10 (07e `343:65200`, `343:66216`): with no display yet the switcher
// stays, reading "No displays yet" over the hub line.
describe("the switcher with no displays (BB-FH-10)", () => {
  function placeholderOnly() {
    server.use(
      http.get("/api/settings/board", () =>
        HttpResponse.json({
          board_type: "black",
          boards: [
            { id: "default", name: "My Board", device_type: "flagship", output: "vestaboard", output_config: {} },
          ],
          devices: ["flagship"],
        }),
      ),
    );
  }

  it.each([
    ["rail", false],
    ["phone header", true],
  ])("the %s shows “No displays yet” with the hub line", async (_where, phone) => {
    setPhone(phone);
    placeholderOnly();
    render(<NavigationSidebar />, { wrapper: Wrapper });
    const [trigger] = await screen.findAllByRole("combobox", { name: /board/i });
    expect(trigger.textContent).toContain("No displays yet");
    await waitFor(() => expect(hubLines()[0]?.textContent).toContain("Online"));
  });

  // Fable #2594 M1: a board list that failed to load is not "no displays".
  it("shows no switcher when the board list fails to load", async () => {
    server.use(http.get("/api/settings/board", () => new HttpResponse(null, { status: 500 })));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <GlobalAiPanelProvider>
          <SidebarProvider>
            <CurrentBoardProvider>
              <ConfigOverridesProvider>
                <ThemeProvider attribute="class" defaultTheme="light">
                  <NavigationSidebar />
                </ThemeProvider>
              </ConfigOverridesProvider>
            </CurrentBoardProvider>
          </SidebarProvider>
        </GlobalAiPanelProvider>
      </QueryClientProvider>,
    );
    await screen.findAllByRole("link", { name: "Home" });
    await waitFor(() => expect(queryClient.getQueryState(["boardSettings"])?.status ?? "error").not.toBe("pending"));
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText("No displays yet")).toBeNull();
  });
});
