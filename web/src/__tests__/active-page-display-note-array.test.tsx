/**
 * ActivePageDisplay on note-array boards (including FiestaPanel virtual
 * boards, which are always auto-fit note arrays).
 *
 * Two dashboard bugs lived here:
 *  - the preview derived only "flagship" | "note" from the board state, so
 *    any note array (e.g. a panel's 12×15 board) rendered as a 6×22
 *    flagship with the real content squeezed into the wrong grid
 *  - manual mode auto-set pages[0] as the default page with no size check;
 *    on a board where pages[0] can never fit, the backend's 400 turned the
 *    effect into an endless retry loop ("Failed to set default page").
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ActivePageDisplay } from "@/components/active-page-display";
import { CurrentBoardProvider } from "@/components/current-board-context";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

const API_BASE = "/api";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

/** A flagship plus a FiestaPanel's auto-fit virtual board (1×4 → 12×15). */
const BOARDS_WITH_PANEL = {
  board_type: "black",
  boards: [
    { id: "board-1", name: "Living Room", device_type: "flagship", board_color: "black", enabled: true },
    {
      id: "board-panel",
      name: "Den TV (Panel)",
      device_type: "note_array",
      api_mode: "virtual",
      notes_wide: 1,
      notes_tall: 4,
      board_color: "black",
      enabled: true,
    },
  ],
  devices: ["flagship", "note_array"],
};

const FLAGSHIP_PAGE = {
  id: "welcome-page",
  name: "Welcome",
  type: "template",
  device_type: "flagship",
  template: ["HI"],
  duration_seconds: 300,
  created_at: "2026-08-25T00:00:00+00:00",
};

const PANEL_PAGE = {
  id: "panel-page",
  name: "Panel Page",
  type: "template",
  device_type: "note_array",
  notes_wide: 1,
  notes_tall: 4,
  template: ["HI"],
  duration_seconds: 300,
  created_at: "2026-08-25T00:00:00+00:00",
};

function TestWrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <CurrentBoardProvider>{children}</CurrentBoardProvider>
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

function usePanelBoard({
  pages,
  activePageId,
  boardMessage,
  boardsDelayMs = 0,
  paused = false,
}: {
  pages: Array<Record<string, unknown>>;
  activePageId: string | null;
  boardMessage: string | null;
  /** Hold the board list back so pages and the active page load first. */
  boardsDelayMs?: number;
  paused?: boolean;
}) {
  const puts: Array<{ page_id?: string | null; board_id?: string }> = [];
  server.use(
    http.get(`${API_BASE}/settings/board`, async () => {
      if (boardsDelayMs) await delay(boardsDelayMs);
      return HttpResponse.json({
        ...BOARDS_WITH_PANEL,
        boards: BOARDS_WITH_PANEL.boards.map((board) => ({ ...board, paused })),
      });
    }),
    http.get(`${API_BASE}/v1/pages`, () => HttpResponse.json({ pages, total: pages.length })),
    http.get(`${API_BASE}/settings/active-page`, () => HttpResponse.json({ page_id: activePageId })),
    http.get(`${API_BASE}/schedules/active/page`, () =>
      HttpResponse.json({ page_id: activePageId, source: "manual", schedule_enabled: false }),
    ),
    http.get(`${API_BASE}/board/current-message`, () =>
      HttpResponse.json({
        characters: boardMessage ? [] : null,
        message: boardMessage,
        rows: 12,
        cols: 15,
        expected_characters: null,
        cached_at: null,
        api_mode: "virtual",
        board_id: "board-panel",
      }),
    ),
    http.put(`${API_BASE}/settings/active-page`, async ({ request }) => {
      puts.push((await request.json()) as { page_id?: string | null; board_id?: string });
      return HttpResponse.json({ status: "success", sent_to_board: true });
    }),
  );
  return puts;
}

describe("ActivePageDisplay on a panel's note-array board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem("fiestaboard_current_board", "board-panel");
  });

  it("renders the preview at the board's true W×H, not as a flagship", async () => {
    usePanelBoard({ pages: [FLAGSHIP_PAGE, PANEL_PAGE], activePageId: "panel-page", boardMessage: "PANEL CONTENT" });

    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    // The 1×4 auto-fit board is 12 rows × 15 cols; the last tile of that
    // grid must exist…
    await waitFor(
      () => {
        expect(document.querySelector('[data-testid="char-tile-11-14"]')).not.toBeNull();
      },
      { timeout: 3000 },
    );
    // …and a flagship-only coordinate (col 21 / row 5-of-6 layout) must not.
    expect(document.querySelector('[data-testid="char-tile-0-21"]')).toBeNull();
    expect(document.querySelector('[data-testid="char-tile-0-15"]')).toBeNull();
  });

  it.each([false, true])("leaves an unpinned board idle when opened (paused=%s)", async (paused) => {
    const puts = usePanelBoard({
      pages: [FLAGSHIP_PAGE, PANEL_PAGE],
      activePageId: null,
      boardMessage: null,
      paused,
    });
    const user = userEvent.setup();
    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    await screen.findByTestId("active-display-board-name");
    await user.click(screen.getByRole("button", { name: /Change Page/i }));
    await screen.findByText("Panel Page");
    expect(screen.getByText("No page selected")).toBeInTheDocument();
    expect(puts).toEqual([]);

    // Selecting a page remains an explicit, board-scoped write, even paused.
    await user.click(screen.getByText("Panel Page"));
    await waitFor(() => expect(puts).toEqual([{ page_id: "panel-page", board_id: "board-panel" }]));
  });

  it("keeps note-array preview controls independent of page selection", async () => {
    const puts = usePanelBoard({
      pages: [FLAGSHIP_PAGE, PANEL_PAGE],
      activePageId: null,
      boardMessage: null,
      paused: false,
    });
    const user = userEvent.setup();
    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    await screen.findByTestId("active-display-board-name");
    await user.click(screen.getByRole("button", { name: /Change Page/i }));
    const selectPage = await screen.findByRole("button", { name: /Panel Page/i });
    const dialog = screen.getByRole("dialog");
    const actualSize = await within(dialog).findByRole("button", { name: "Actual size" });

    expect(selectPage).not.toContainElement(actualSize);
    await user.click(actualSize);
    expect(actualSize).toHaveAttribute("aria-pressed", "true");
    expect(puts).toEqual([]);
    expect(selectPage).toBeVisible();

    await user.click(selectPage);
    await waitFor(() => expect(puts).toEqual([{ page_id: "panel-page", board_id: "board-panel" }]));
  });

  it("does not pin a page when the board list arrives after the pages", async () => {
    const puts = usePanelBoard({
      pages: [FLAGSHIP_PAGE, PANEL_PAGE],
      activePageId: null,
      boardMessage: null,
      boardsDelayMs: 300,
    });
    const user = userEvent.setup();
    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    await screen.findByTestId("active-display-board-name");
    await user.click(screen.getByRole("button", { name: /Change Page/i }));
    await screen.findByText("Panel Page");
    expect(puts).toEqual([]);
  });

  it("leaves the board idle when no page fits", async () => {
    const puts = usePanelBoard({ pages: [FLAGSHIP_PAGE], activePageId: null, boardMessage: null });
    const user = userEvent.setup();
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await screen.findByTestId("active-display-board-name");
    await user.click(screen.getByRole("button", { name: /Change Page/i }));
    await screen.findByText("No pages match this board's size.");
    expect(puts).toEqual([]);
  });
});

/** A per-character FiestaPanel board: 12 × 29 is not a whole number of Notes. */
const BOARDS_WITH_GRID_PANEL = {
  board_type: "black",
  boards: [
    { id: "board-1", name: "Living Room", device_type: "flagship", board_color: "black", enabled: true },
    {
      id: "board-panel",
      name: "Den TV (Panel)",
      device_type: "panel",
      api_mode: "virtual",
      grid_rows: 12,
      grid_cols: 29,
      board_color: "black",
      enabled: true,
    },
  ],
  devices: ["flagship", "panel"],
};

const GRID_PANEL_PAGE = {
  id: "grid-panel-page",
  name: "Grid Panel Page",
  type: "template",
  device_type: "panel",
  grid_rows: 12,
  grid_cols: 29,
  template: ["HI"],
  duration_seconds: 300,
  created_at: "2026-08-25T00:00:00+00:00",
};

describe("ActivePageDisplay on a per-character panel board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem("fiestaboard_current_board", "board-panel");
  });

  function useGridPanelBoard() {
    const puts = usePanelBoard({ pages: [FLAGSHIP_PAGE, GRID_PANEL_PAGE], activePageId: null, boardMessage: null });
    server.use(
      http.get(`${API_BASE}/settings/board`, () => HttpResponse.json(BOARDS_WITH_GRID_PANEL)),
      http.get(`${API_BASE}/board/current-message`, () =>
        HttpResponse.json({
          characters: [],
          message: "PANEL CONTENT",
          rows: 12,
          cols: 29,
          expected_characters: null,
          cached_at: null,
          api_mode: "virtual",
          board_id: "board-panel",
        }),
      ),
    );
    return puts;
  }

  it("renders the preview at the panel's character grid, which is no Note multiple", async () => {
    useGridPanelBoard();

    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    await waitFor(
      () => {
        expect(document.querySelector('[data-testid="char-tile-11-28"]')).not.toBeNull();
      },
      { timeout: 3000 },
    );
    expect(document.querySelector('[data-testid="char-tile-0-29"]')).toBeNull();
    expect(document.querySelector('[data-testid="char-tile-12-0"]')).toBeNull();
  });

  it("only selects the matching panel page after an explicit choice", async () => {
    const puts = useGridPanelBoard();

    render(<ActivePageDisplay />, { wrapper: TestWrapper });

    const user = userEvent.setup();
    await screen.findByTestId("active-display-board-name");
    await user.click(screen.getByRole("button", { name: /Change Page/i }));
    await screen.findByText("Grid Panel Page");
    expect(puts).toEqual([]);
    await user.click(screen.getByText("Grid Panel Page"));
    await waitFor(() => expect(puts).toEqual([{ page_id: "grid-panel-page", board_id: "board-panel" }]));
  });
});
