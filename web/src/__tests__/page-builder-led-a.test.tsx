/**
 * LED-A (LED walk 1, #2694 / #2695 follow-ups): the page editor's shell on a
 * page with pixel canvases. A refused canvas edit keeps the last good board;
 * the canvas render's line report (flow canvases count the cells a line
 * skips) drives the overflow card the hub's text-only width check misses.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { PageBuilder } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardInstance, BoardSettings, Page, TemplateRenderResponse } from "@/lib/api";
import { api } from "@/lib/api";

import { server } from "./mocks/server";

// `toast` is called as a function too: a plain object fails with "toast is not a function".
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return {
    ...actual,
    api: {
      ...(actual as { api: object }).api,
      renderTemplate: vi.fn(),
      renderTemplateLive: vi.fn(),
      getTemplateVariables: vi.fn(),
      getBoardSettings: vi.fn(),
      getPage: vi.fn(),
      updatePage: vi.fn(),
    },
  };
});

// What the editor hands its board: the message and the canvas layers.
const shown: Array<{ message?: string | null; layers?: unknown }> = [];
vi.mock("@/components/device-preview", async () => {
  const actual = await vi.importActual<typeof import("@/components/device-preview")>("@/components/device-preview");
  return {
    DevicePreview: (props: Parameters<typeof actual.DevicePreview>[0]) => {
      shown.push({ message: props.message, layers: props.layers });
      return <actual.DevicePreview {...props} />;
    },
  };
});

function TestWrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <CurrentBoardProvider>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            {children}
          </ThemeProvider>
        </ConfigOverridesProvider>
      </CurrentBoardProvider>
    </QueryClientProvider>
  );
}

/** A Divoom Pixoo 64: an LED pixel board, 16 columns × 10 rows. */
const PIXOO = {
  id: "pixoo-1",
  name: "Pixoo",
  device_type: "panel",
  board_color: "black",
  enabled: true,
  api_mode: "virtual",
  host: "192.0.2.10",
  local_api_key: "***",
  cloud_key: "",
  grid_rows: 10,
  grid_cols: 16,
  output: "divoom_pixoo",
  device_model: "divoom_pixoo64",
  charset: "led_3x5",
} as BoardInstance;

const settings: BoardSettings = { board_type: "black", boards: [PIXOO], devices: ["panel"] };

/** Line 2's row has a flow canvas in columns 4–6. */
const LOGO = {
  id: "logo",
  area: { row: 2, col: 4, rows: 1, cols: 3 },
  bleed: [],
  scale: 1,
  text: "flow" as const,
  content: { background: "#ff0000", palette: {}, shapes: [], pixels: [] },
};

const TEMPLATE = ["Hours", "ABCDEFGHIJKLMNO", ...Array(8).fill("")];
const PAGE: Page = {
  id: "page-1",
  name: "Hours",
  type: "template",
  device_type: "panel",
  grid_rows: 10,
  grid_cols: 16,
  template: TEMPLATE,
  line_metadata: Array.from({ length: 10 }, () => ({ alignment: "left" as const, wrap: false })),
  duration_seconds: 30,
  created_at: "2026-01-01T00:00:00Z",
  canvases: [LOGO],
};

const LAYER = { x: 18, y: 8, width: 18, height: 8, rgba: "AAAA" };
const RENDERED = "HOURS\nABC   DEFGHIJKLM";

const lineReport = (line: number, widest: number, cut: boolean) => ({
  line,
  first_row: line,
  rows_wanted: 1,
  rows_shown: 1,
  clip: null,
  clip_line: null,
  widest,
  cut,
  hidden: [],
});

const GOOD: TemplateRenderResponse = {
  rendered: RENDERED,
  lines: RENDERED.split("\n"),
  line_count: 2,
  layers: [LAYER],
  canvas_issues: [],
  // The hub counts the three canvas cells line 2 skips: 15 letters reach column 18.
  diagnostics: { formulas: [], lines: [lineReport(1, 5, false), lineReport(2, 18, true)] },
};

function renderEditor() {
  return render(<PageBuilder pageId="page-1" onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: TestWrapper });
}

describe("PageBuilder on an LED page with canvases (LED-A)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shown.length = 0;
    localStorage.clear();
    server.use(http.get("/api/panels", () => HttpResponse.json({ panels: [], total: 0 })));
    vi.mocked(api.getTemplateVariables).mockResolvedValue({
      variables: {},
      max_lengths: {},
      colors: { red: 63 },
      symbols: [],
      filters: [],
      formatting: {},
      syntax_examples: {},
    });
    vi.mocked(api.getBoardSettings).mockResolvedValue(settings);
    vi.mocked(api.getPage).mockResolvedValue(PAGE);
    vi.mocked(api.renderTemplate).mockResolvedValue(GOOD);
  });

  it("keeps the last good board and its layers when a canvas edit is refused", async () => {
    const user = userEvent.setup();
    renderEditor();
    await waitFor(() => expect(shown.at(-1)).toEqual({ message: RENDERED, layers: [LAYER] }), { timeout: 5000 });

    vi.mocked(api.renderTemplate).mockRejectedValue(new Error("Columns must be 1–16"));
    const calls = vi.mocked(api.renderTemplate).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    await user.click(await screen.findByRole("button", { name: "Add canvas" }));
    await waitFor(() => expect(vi.mocked(api.renderTemplate).mock.calls.length).toBeGreaterThan(calls));
    expect(await screen.findByTestId("canvas-error")).toHaveTextContent("Columns must be 1–16");

    expect(shown.at(-1)).toEqual({ message: RENDERED, layers: [LAYER] });
  });

  it("asks the canvas render for its line report", async () => {
    renderEditor();
    await waitFor(() => expect(vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[7]).toEqual([LOGO]), {
      timeout: 5000,
    });
    expect(vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[8]).toEqual({ diagnostics: true });
  });

  it("cards a line the flow canvas pushes past the board's edge, which the text-only check passes", async () => {
    renderEditor();
    const card = await screen.findByText("“…NO” won’t show", {}, { timeout: 5000 });
    const warning = card.closest("[data-slot=line-overflow-warnings]") as HTMLElement;
    expect(within(warning).getByText("Line 2")).toBeInTheDocument();
    expect(within(warning).getByText("18 of 16 columns · 2 cut off")).toBeInTheDocument();
  });
});
