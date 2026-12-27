/**
 * LED-A (LED walk 1, #2694 / #2695 follow-ups): the page editor's shell on a
 * page with pixel canvases. A refused canvas edit keeps the last good board;
 * the canvas render's line report (flow canvases count the cells a line
 * skips) drives the overflow card the hub's text-only width check misses.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { PageBuilder } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardInstance, BoardSettings, Page, TemplateRenderResponse } from "@/lib/api";
import { api, ApiError } from "@/lib/api";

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
// And whether it may animate the change, with the board's transition.
const motion: Array<{ message?: string | null; layers?: unknown; animate?: boolean; transition?: string | null }> = [];
vi.mock("@/components/device-preview", async () => {
  const actual = await vi.importActual<typeof import("@/components/device-preview")>("@/components/device-preview");
  return {
    DevicePreview: (props: Parameters<typeof actual.DevicePreview>[0]) => {
      shown.push({ message: props.message, layers: props.layers });
      motion.push({
        message: props.message,
        layers: props.layers,
        animate: props.animate,
        transition: props.transition,
      });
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

  it("reads a refused canvas from the hub's field list, not from the toast wording", async () => {
    // The ApiError's message is the readable sentence for toasts; the canvas
    // editor still needs the structured 422 to point at the canvas it names.
    const user = userEvent.setup();
    renderEditor();
    await waitFor(() => expect(shown.at(-1)).toEqual({ message: RENDERED, layers: [LAYER] }), { timeout: 5000 });

    const detail = [{ loc: ["body", "canvases", 0, "area"], msg: "area is outside the board", type: "value_error" }];
    vi.mocked(api.renderTemplate).mockRejectedValue(new ApiError("Area: area is outside the board.", 422, detail));
    const calls = vi.mocked(api.renderTemplate).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    await user.click(await screen.findByRole("button", { name: "Add canvas" }));
    await waitFor(() => expect(vi.mocked(api.renderTemplate).mock.calls.length).toBeGreaterThan(calls));
    expect(await screen.findByTestId("canvas-error")).toHaveTextContent(
      "logo can't be drawn as set. Check its fields.",
    );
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
    // The pinned board says so where it is seen, beside the pad (496:81282).
    expect(screen.getByTestId("preview-canvas-kept")).toHaveTextContent(
      "Last change not applied · showing the last good canvas",
    );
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

/** A phone: under 768 px, under 640, docked preview, touch tools. */
function phone() {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: ["(max-width: 639px)", "(max-width: 1023px)", "(max-width: 767px), (pointer: coarse)"].includes(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("PageBuilder's phone bar on an LED page (LED-A · L1-4)", () => {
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
    phone();
  });
  afterEach(() => vi.restoreAllMocks());

  it("offers the canvas tools, not the text tools, in Canvases", async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));

    const bar = await screen.findByRole("toolbar", { name: "Canvas tools" });
    expect(
      within(bar)
        .getAllByRole("button")
        .map((button) => button.textContent),
      // Canvas stage A1 (4.11): Select is the stage's tool; Pan moved into More.
    ).toEqual(["Layers", "Select", "Brush", "Shapes", "Text", "More"]);
    expect(screen.queryByRole("region", { name: "Editor tools" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Variables" })).not.toBeInTheDocument();
  });

  it("gives the text tools back in Text", async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    await screen.findByRole("toolbar", { name: "Canvas tools" });
    // The stage's merged header has the switch (4.11); the editor under it is inert.
    const shell = document.querySelector<HTMLElement>('[data-slot="canvas-phone-shell"]')!;
    const surfaces = within(shell).getByRole("group", { name: "Page content" });
    await user.click(within(surfaces).getByRole("button", { name: "Text" }));

    expect(await screen.findByRole("region", { name: "Editor tools" })).toBeInTheDocument();
    expect(screen.queryByRole("toolbar", { name: "Canvas tools" })).not.toBeInTheDocument();
  });

  // Canvas stage B replaces A2's "Text adds a centred text": Text arms the Text tool, and the
  // next tap on the canvas places the text there, with the phone's input row ready (4.13).
  it("Text arms the Text tool without adding a text", async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    const bar = await screen.findByRole("toolbar", { name: "Canvas tools" });
    const calls = vi.mocked(api.renderTemplate).mock.calls.length;

    await user.click(within(bar).getByRole("button", { name: "Text" }));
    expect(within(bar).getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
    expect(
      vi
        .mocked(api.renderTemplate)
        .mock.calls.slice(calls)
        .map((c) => c[7]?.[0]?.content?.shapes),
    ).not.toContainEqual([expect.objectContaining({ type: "text" })]);
  });

  async function tapLogoWithText() {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    const bar = await screen.findByRole("toolbar", { name: "Canvas tools" });
    await user.click(within(bar).getByRole("button", { name: "Text" }));
    const outline = document.querySelector<HTMLElement>('[data-stage-outline="logo"]')!;
    const point = {
      clientX: parseFloat(outline.style.left) + 2,
      clientY: parseFloat(outline.style.top) + 2,
      pointerId: 1,
      pointerType: "touch",
      button: 0,
    };
    const viewport = document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
    fireEvent.pointerDown(viewport, point);
    fireEvent.pointerUp(viewport, point);
  }

  it("a tap on the canvas with Text armed places an empty text there", async () => {
    await tapLogoWithText();
    await waitFor(() =>
      expect(vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[7]?.[0]?.content?.shapes).toEqual([
        expect.objectContaining({ type: "text", text: "" }),
      ]),
    );
  });

  it("a tap on the canvas with Text armed puts focus in the input row", async () => {
    await tapLogoWithText();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Text" })).toHaveFocus());
  });

  // Canvas stage B on the phone: the Shapes row, and typing with the board in view (4.13, 4.14).
  describe("drawing and typing on the phone (canvas stage B)", () => {
    const shell = () => document.querySelector<HTMLElement>('[data-slot="canvas-phone-shell"]')!;
    const stageRoot = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!;
    const viewport = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
    const lastShapes = () => vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[7]?.[0]?.content?.shapes ?? [];
    async function openCanvases() {
      const user = userEvent.setup();
      renderEditor();
      await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      const bar = await screen.findByRole("toolbar", { name: "Canvas tools" });
      return { user, bar };
    }
    /** Tap *(dx, dy)* screen pixels into the logo canvas. */
    function tapLogo() {
      const outline = document.querySelector<HTMLElement>('[data-stage-outline="logo"]')!;
      const point = {
        clientX: parseFloat(outline.style.left) + 2,
        clientY: parseFloat(outline.style.top) + 2,
        pointerId: 1,
        pointerType: "touch",
        button: 0,
      };
      fireEvent.pointerDown(viewport(), point);
      fireEvent.pointerUp(viewport(), point);
    }
    async function placeText() {
      const opened = await openCanvases();
      await opened.user.click(within(opened.bar).getByRole("button", { name: "Text" }));
      tapLogo();
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Text" })).toHaveFocus());
      return opened;
    }

    // FABLE-2711 must-fix 1: the layout changes between the tap's press and its click.
    it("a tap on the board that ends typing clicks nothing the layout brings back", async () => {
      const { user } = await placeText();
      await user.type(screen.getByRole("textbox", { name: "Text" }), "C");
      const calls = vi.mocked(api.updatePage).mock.calls.length;
      fireEvent.pointerDown(viewport(), { clientX: 2, clientY: 2, pointerId: 7, pointerType: "touch", button: 0 });
      fireEvent.pointerUp(viewport(), { clientX: 2, clientY: 2, pointerId: 7, pointerType: "touch", button: 0 });
      // The click lands on what is now under the finger: the header's Save.
      const header = document.querySelector<HTMLElement>('[data-slot="canvas-phone-header"]')!;
      fireEvent.click(within(header).getByRole("button", { name: "Save page" }));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(vi.mocked(api.updatePage).mock.calls.length).toBe(calls);
    });

    it("a tap on the board that ends typing puts focus on the stage", async () => {
      const { user } = await placeText();
      await user.type(screen.getByRole("textbox", { name: "Text" }), "C");
      fireEvent.pointerDown(viewport(), { clientX: 2, clientY: 2, pointerId: 7, pointerType: "touch", button: 0 });
      await waitFor(() => expect(viewport()).toHaveFocus());
    });

    it("a tap that places text clicks nothing the layout moves under it", async () => {
      const opened = await openCanvases();
      await opened.user.click(within(opened.bar).getByRole("button", { name: "Text" }));
      tapLogo();
      // The click lands on the canvas's chip, now under the finger.
      fireEvent.click(document.querySelector<HTMLElement>('[data-stage-chip="logo"]')!);
      await waitFor(() => expect(screen.getByRole("textbox", { name: "Text" })).toHaveFocus());
    });

    it("selecting the canvas while typing ends the typing", async () => {
      await placeText();
      await act(() => new Promise((r) => setTimeout(r, 800)));
      fireEvent.click(document.querySelector<HTMLElement>('[data-stage-chip="logo"]')!);
      await waitFor(() => expect(shell()).not.toHaveAttribute("data-text-mode"));
    });

    // FABLE-2711 must-fix 7.
    it("the Variable quick start opens the variable list once the text lands", async () => {
      const { user } = await openCanvases();
      await user.click(await screen.findByRole("button", { name: "Variable, quick start" }));
      tapLogo();
      await waitFor(() => expect(shell()).toHaveAttribute("data-text-mode", "list"));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(shell()).toHaveAttribute("data-text-mode", "list");
    });

    // FABLE-2711 must-fix 8.
    it("in the variable list focus is on the list", async () => {
      const { user } = await placeText();
      await user.click(screen.getByRole("button", { name: "Insert a variable" }));
      await waitFor(() => expect(document.querySelector('[data-slot="canvas-text-variable-list"]')).toHaveFocus());
    });

    it("Esc in the variable list goes back to typing", async () => {
      const { user } = await placeText();
      await user.click(screen.getByRole("button", { name: "Insert a variable" }));
      fireEvent.keyDown(document.querySelector<HTMLElement>('[data-slot="canvas-text-variable-list"]')!, {
        key: "Escape",
      });
      await waitFor(() => expect(shell()).toHaveAttribute("data-text-mode", "typing"));
    });

    it("closing the Shapes row without a choice keeps focus on Shapes", async () => {
      const { user, bar } = await openCanvases();
      const shapes = within(bar).getByRole("button", { name: "Shapes" });
      await user.click(shapes);
      await user.click(shapes);
      expect(screen.queryByRole("group", { name: "Draw a shape" })).toBeNull();
      expect(shapes).toHaveFocus();
    });

    it("Shapes opens the three-item row", async () => {
      const { user, bar } = await openCanvases();
      await user.click(within(bar).getByRole("button", { name: "Shapes" }));
      const row = screen.getByRole("group", { name: "Draw a shape" });
      expect(
        within(row)
          .getAllByRole("button")
          .map((b) => b.textContent),
      ).toEqual(["Rectangle", "Ellipse", "Line"]);
    });

    it("a choice in the Shapes row arms that tool", async () => {
      const { user, bar } = await openCanvases();
      await user.click(within(bar).getByRole("button", { name: "Shapes" }));
      await user.click(
        within(screen.getByRole("group", { name: "Draw a shape" })).getByRole("button", { name: "Ellipse" }),
      );
      expect(within(bar).getByRole("button", { name: "Shapes" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByRole("group", { name: "Draw a shape" })).toBeNull();
    });

    it("closing the Shapes row with a choice puts focus on the stage", async () => {
      const { user, bar } = await openCanvases();
      await user.click(within(bar).getByRole("button", { name: "Shapes" }));
      await user.click(
        within(screen.getByRole("group", { name: "Draw a shape" })).getByRole("button", { name: "Line" }),
      );
      await waitFor(() => expect(viewport()).toHaveFocus());
    });

    it("a touch drag with Rectangle armed draws a rectangle", async () => {
      const { user, bar } = await openCanvases();
      await user.click(within(bar).getByRole("button", { name: "Shapes" }));
      await user.click(
        within(screen.getByRole("group", { name: "Draw a shape" })).getByRole("button", { name: "Rectangle" }),
      );
      const outline = document.querySelector<HTMLElement>('[data-stage-outline="logo"]')!;
      const at = (dx: number) => ({
        clientX: parseFloat(outline.style.left) + dx,
        clientY: parseFloat(outline.style.top) + 2,
        pointerId: 1,
        pointerType: "touch",
        button: 0,
      });
      fireEvent.pointerDown(viewport(), at(2));
      fireEvent.pointerMove(viewport(), at(14));
      fireEvent.pointerUp(viewport(), at(14));
      // A drag, not a tap's 10 × 6 default: from the pressed pixel to the released one.
      const z = Number(stageRoot().dataset.zoom);
      await waitFor(() =>
        expect(lastShapes()).toEqual([
          expect.objectContaining({ type: "rect", w: Math.floor(14 / z) - Math.floor(2 / z) + 1, h: 1 }),
        ]),
      );
    });

    it("typing hides the header, the switch and the bar", async () => {
      await placeText();
      expect(shell()).toHaveAttribute("data-text-mode", "typing");
      expect(document.querySelector('[data-slot="canvas-phone-header"]')).not.toBeVisible();
      expect(screen.queryByRole("toolbar", { name: "Canvas tools" })).toBeNull();
    });

    it("typing shows the input row with { } and Done", async () => {
      await placeText();
      const row = document.querySelector<HTMLElement>('[data-slot="canvas-text-input-row"]')!;
      expect(within(row).getByRole("button", { name: "Insert a variable" })).toBeInTheDocument();
      expect(within(row).getByRole("button", { name: "Done" })).toBeInTheDocument();
    });

    it("{ } swaps the keyboard for the variable list", async () => {
      const { user } = await placeText();
      await user.click(screen.getByRole("button", { name: "Insert a variable" }));
      expect(shell()).toHaveAttribute("data-text-mode", "list");
      expect(document.querySelector('[data-slot="canvas-text-variable-list"]')).not.toBeNull();
    });

    it("Done commits the typed text", async () => {
      const { user } = await placeText();
      await user.type(screen.getByRole("textbox", { name: "Text" }), "HI");
      await user.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(lastShapes()).toEqual([expect.objectContaining({ type: "text", text: "HI" })]));
    });

    it("Done brings the header, switch and bar back", async () => {
      const { user } = await placeText();
      await user.type(screen.getByRole("textbox", { name: "Text" }), "HI");
      await user.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(shell()).not.toHaveAttribute("data-text-mode"));
    });

    it("Done puts focus on the stage", async () => {
      const { user } = await placeText();
      await user.type(screen.getByRole("textbox", { name: "Text" }), "HI");
      await user.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(viewport()).toHaveFocus());
    });

    it("a selected empty canvas offers its quick starts above its stepper", async () => {
      await openCanvases();
      // Its chip selects it (as a new canvas opens).
      fireEvent.click(document.querySelector<HTMLElement>('[data-stage-chip="logo"]')!);
      const sheet = document.querySelector<HTMLElement>('[data-slot="canvas-phone-sheet"]')!;
      await waitFor(() => expect(within(sheet).getByRole("group", { name: "Start with" })).toBeInTheDocument());
      expect(within(sheet).getByRole("button", { name: "Decrease Row" })).toBeInTheDocument();
    });

    it("an empty canvas offers its quick starts in the sheet", async () => {
      await openCanvases();
      const starts = await screen.findByRole("group", { name: "Start with" });
      expect(within(starts).getAllByRole("button")).toHaveLength(4);
    });
  });

  it("Pan, in More, makes the stage pan until Select is chosen", async () => {
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    const bar = await screen.findByRole("toolbar", { name: "Canvas tools" });
    const board = () => document.querySelector('[data-slot="canvas-stage-board"]');

    await user.click(within(bar).getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Pan" }));
    expect(board()).toHaveClass("cursor-grab");
    expect(within(bar).getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "false");

    await user.click(within(bar).getByRole("button", { name: "Select" }));
    expect(board()).not.toHaveClass("cursor-grab");
  });
});

// FABLE-2706 must-fix 6: on the phone's canvas stage, focus never drops to <body>.
describe("PageBuilder's phone canvas stage keeps focus (FABLE-2706)", () => {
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
    phone();
  });
  afterEach(() => vi.restoreAllMocks());

  const openCanvases = async (user: ReturnType<typeof userEvent.setup>) => {
    renderEditor();
    await screen.findByRole("region", { name: "Editor tools" }, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    return screen.findByRole("toolbar", { name: "Canvas tools" });
  };
  const stage = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]');

  it("Add canvas in the empty state hands focus to the stage", async () => {
    vi.mocked(api.getPage).mockResolvedValue({ ...PAGE, canvases: [] });
    const user = userEvent.setup();
    await openCanvases(user);
    const empty = document.querySelector<HTMLElement>('[data-slot="canvas-stage-empty"]')!;
    await user.click(within(empty).getByRole("button", { name: "Add canvas" }));
    await waitFor(() => expect(document.activeElement).toBe(stage()));
  });

  it("Back to the board hands focus to the bar item that opened the sheet", async () => {
    const user = userEvent.setup();
    const bar = await openCanvases(user);
    // C: Source is the one interim sheet left; it opens from More.
    await user.click(within(bar).getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Source" }));
    const sheet = document.querySelector<HTMLElement>('[data-slot="canvas-interim-sheet"]')!;
    await user.click(within(sheet).getByRole("button", { name: "Back to the board" }));
    await waitFor(() => expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "More" })));
  });

  // C (4.15): Brush paints on the board itself, with the palette under it.
  it("Brush opens the palette under the board, not a sheet over it", async () => {
    const user = userEvent.setup();
    const bar = await openCanvases(user);
    await user.click(within(bar).getByRole("button", { name: "Brush" }));
    expect(await screen.findByRole("group", { name: "Colours" })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="canvas-interim-sheet"]:not([hidden])')).toBeNull();
  });

  // FABLE-2712 must-fix 4: Layers opens while painting (the brush goes down, as Text does).
  it("Layers opens while a paint tool is armed", async () => {
    const user = userEvent.setup();
    const bar = await openCanvases(user);
    await user.click(within(bar).getByRole("button", { name: "Brush" }));
    await user.click(within(bar).getByRole("button", { name: "Layers" }));
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="canvas-phone-sheet"] [data-slot="canvas-layers-list"]'),
      ).not.toBeNull(),
    );
  });

  it("Layers puts the brush down", async () => {
    const user = userEvent.setup();
    const bar = await openCanvases(user);
    await user.click(within(bar).getByRole("button", { name: "Brush" }));
    await user.click(within(bar).getByRole("button", { name: "Layers" }));
    expect(within(bar).getByRole("button", { name: "Brush" })).toHaveAttribute("aria-pressed", "false");
  });

  it("putting the brush down from the bar leaves focus on Brush", async () => {
    const user = userEvent.setup();
    const bar = await openCanvases(user);
    const brush = within(bar).getByRole("button", { name: "Brush" });
    await user.click(brush);
    await user.click(brush);
    await waitFor(() => expect(document.activeElement).toBe(brush));
  });

  it("Delete canvas from the canvas menu hands focus to Add canvas when none is left", async () => {
    const user = userEvent.setup();
    await openCanvases(user);
    await user.click(screen.getByRole("button", { name: /^Canvas logo/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete canvas" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector('[data-slot="canvas-stage-empty"] button')),
    );
  });

  it("Edit in Text, from a tap on the page's text, puts focus in the template", async () => {
    const user = userEvent.setup();
    await openCanvases(user);
    const zoom = Number(document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!.dataset.zoom);
    // "Hours" starts in row 1's first cell: panel (1, 3) on the Pixoo's 3x5 grid.
    fireEvent.pointerDown(stage()!, { clientX: 1 * zoom, clientY: 3 * zoom, pointerId: 9, pointerType: "touch" });
    fireEvent.pointerUp(stage()!, { clientX: 1 * zoom, clientY: 3 * zoom, pointerId: 9, pointerType: "touch" });
    await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Edit in Text" }));
    await waitFor(() => expect(document.activeElement?.closest('[data-slot="charset-editor-host"]')).not.toBeNull());
  });
});

describe("PageBuilder's pinned LED preview on a phone (LED-A · L1-4)", () => {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const viewport = (width: number, height: number) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  };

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
    phone();
  });
  afterEach(() => {
    viewport(size.width, size.height);
    vi.restoreAllMocks();
  });

  it("fits a board taller than 38% of the screen into that box and says how to enlarge it", async () => {
    // The Pixoo's 64 × 64 LEDs at 358 px wide would take 358 of 844 px (42%).
    viewport(390, 844);
    renderEditor();
    const board = await screen.findByRole("button", { name: "Enlarge the board" }, { timeout: 5000 });
    expect(board).toHaveAttribute("aria-pressed", "false");
    expect(board.style.width).toMatch(/^min\(100%, .*38svh/);
    expect(screen.getByTestId("led-preview-cap-caption")).toHaveTextContent("Fit · 16 × 10 · tap the board to enlarge");
  });

  it("enlarges the board on a tap and fits it back on the next", async () => {
    viewport(390, 844);
    const user = userEvent.setup();
    renderEditor();
    const board = await screen.findByRole("button", { name: "Enlarge the board" }, { timeout: 5000 });

    await user.click(board);
    expect(board).toHaveAttribute("aria-pressed", "true");
    expect(board.style.width).toBe("100%");
    expect(screen.getByTestId("led-preview-cap-caption")).toHaveTextContent(
      "Actual size · 16 × 10 · tap the board to fit",
    );

    await user.click(board);
    expect(board).toHaveAttribute("aria-pressed", "false");
  });

  it("Back fits an enlarged board instead of leaving the editor (497:81282)", async () => {
    viewport(390, 844);
    const user = userEvent.setup();
    renderEditor();
    const board = await screen.findByRole("button", { name: "Enlarge the board" }, { timeout: 5000 });
    await user.click(board);
    expect(board).toHaveAttribute("aria-pressed", "true");

    act(() => window.history.back());
    await waitFor(() => expect(board).toHaveAttribute("aria-pressed", "false"));
  });

  it("leaves a board that fits the box at full width, with no caption", async () => {
    // At 390 × 1000 the same board takes 358 of 1000 px (36%).
    viewport(390, 1000);
    renderEditor();
    await waitFor(() => expect(shown.at(-1)?.message).toBe(RENDERED), { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Enlarge the board" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("led-preview-cap-caption")).not.toBeInTheDocument();
  });
});

describe("PageBuilder's LED preview motion (D7)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    motion.length = 0;
    localStorage.clear();
    // A desktop: the phone describe's matchMedia spy must not carry over.
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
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
  afterEach(() => vi.restoreAllMocks());

  /** Load the editor with the board's transition; resolves once the first render shows. */
  async function openEditor(transition: string | null = "slide") {
    vi.mocked(api.getBoardSettings).mockResolvedValue({ ...settings, boards: [{ ...PIXOO, transition }] });
    const user = userEvent.setup();
    renderEditor();
    await waitFor(() => expect(motion.at(-1)?.message).toBe(RENDERED), { timeout: 5000 });
    return user;
  }

  /** An edit that re-renders the page: Add canvas, answered with `response`. */
  async function editCanvas(user: ReturnType<typeof userEvent.setup>, response: TemplateRenderResponse) {
    vi.mocked(api.renderTemplate).mockResolvedValue(response);
    await user.click(screen.getByRole("button", { name: "Canvases" }));
    await user.click(await screen.findByRole("button", { name: "Add canvas" }));
  }

  async function replay(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Replay" }));
    await waitFor(() => expect(motion.at(-1)).toMatchObject({ message: RENDERED, animate: true }));
  }

  const RETYPED = "HOURS!\nABC   DEFGHIJKLM";
  const MOVED_LAYER = { ...LAYER, x: 30 };

  // D7 on an LED board: the kit plays the device's transition on every
  // message change unless told not to, which scrambled the preview per keystroke.
  it("an edit snaps the LED preview", async () => {
    const user = await openEditor();
    await editCanvas(user, { ...GOOD, rendered: RETYPED, lines: RETYPED.split("\n") });
    await waitFor(() => expect(motion.at(-1)?.message).toBe(RETYPED));
    expect(motion.at(-1)?.animate).toBe(false);
  });

  it("offers Replay with a hint that names the display's transition", async () => {
    await openEditor();
    expect(await screen.findByRole("button", { name: "Replay" })).toHaveAttribute(
      "title",
      "Play the display's transition",
    );
  });

  it("does not offer Replay when the display's transition is none", async () => {
    await openEditor("none");
    expect(screen.queryByRole("button", { name: "Replay" })).not.toBeInTheDocument();
  });

  it("Replay plays the display's own transition", async () => {
    const user = await openEditor("cascade");
    await replay(user);
    expect(motion.at(-1)).toEqual({ message: RENDERED, layers: [LAYER], animate: true, transition: "cascade" });
  });

  it("Replay blanks the text and the canvas layers before it plays", async () => {
    const user = await openEditor();
    const from = motion.length;
    await replay(user);
    const blanks = motion.slice(from).filter((m) => m.message === "");
    expect(blanks.length).toBeGreaterThan(0);
    expect(blanks.every((m) => m.layers == null)).toBe(true);
  });

  it("an edit that changes the text after Replay snaps", async () => {
    const user = await openEditor();
    await replay(user);
    await editCanvas(user, { ...GOOD, rendered: RETYPED, lines: RETYPED.split("\n") });
    await waitFor(() => expect(motion.at(-1)?.message).toBe(RETYPED));
    expect(motion.at(-1)?.animate).toBe(false);
  });

  // FABLE-2704 must-fix 1: slide, wipe, fade and dissolve play any pixel
  // change, so a replay left on animated every canvas edit after it.
  it("a canvas edit after Replay snaps", async () => {
    const user = await openEditor("slide");
    await replay(user);
    await editCanvas(user, { ...GOOD, layers: [MOVED_LAYER] });
    await waitFor(() => expect(motion.at(-1)?.layers).toEqual([MOVED_LAYER]));
    expect(motion.at(-1)).toMatchObject({ message: RENDERED, animate: false });
  });
});
