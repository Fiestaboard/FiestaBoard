/**
 * The page editor's pixel canvases (design PIXEL_CANVAS.md §5): edited and
 * previewed (server render with the board's layers) on an LED pixel board,
 * saved with the page; hidden on any other board, where a page that has
 * them says why their areas are blank.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { PageBuilder, type PageBuilderHandle } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardInstance, BoardSettings, Page } from "@/lib/api";
import { api } from "@/lib/api";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({
  // Callable: deleting a canvas says so with `toast(…)` and an Undo (L1-6).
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
      createPage: vi.fn(),
    },
  };
});

const CURRENT_BOARD_KEY = "fiestaboard_current_board";

function TestWrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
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

const FLAGSHIP: BoardInstance = {
  id: "flag-1",
  name: "Hall",
  device_type: "flagship",
  board_color: "black",
  enabled: true,
  api_mode: "local",
  host: "192.0.2.10",
  local_api_key: "***",
  cloud_key: "",
  output: "vestaboard",
  device_model: "vestaboard_flagship",
  charset: "vestaboard_v1",
} as BoardInstance;

/** A Divoom Pixoo 64 as the output plugin stores it: a 10 × 16 custom grid. */
const PIXOO: BoardInstance = {
  ...FLAGSHIP,
  id: "pixoo-1",
  name: "Pixoo",
  device_type: "panel",
  grid_rows: 10,
  grid_cols: 16,
  api_mode: "virtual",
  output: "divoom_pixoo",
  device_model: "divoom_pixoo64",
  charset: "led_3x5",
} as BoardInstance;

function settings(boards: BoardInstance[]): BoardSettings {
  return { board_type: "black", boards, devices: [...new Set(boards.map((b) => b.device_type))] };
}

function servePanels() {
  server.use(http.get("/api/panels", () => HttpResponse.json({ panels: [], total: 0 })));
}

function page(overrides: Partial<Page> = {}): Page {
  return {
    id: "page-1",
    name: "Hello",
    type: "template",
    device_type: "flagship",
    template: ["Hello there", "", "", "", "", ""],
    line_metadata: Array.from({ length: 6 }, () => ({ alignment: "left" as const, wrap: false })),
    duration_seconds: 30,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const PIXOO_PAGE = page({
  device_type: "panel",
  grid_rows: 10,
  grid_cols: 16,
  template: ["Hello there", ...Array(9).fill("")],
  line_metadata: Array.from({ length: 10 }, () => ({ alignment: "left" as const, wrap: false })),
});

const lastRenderBoardId = () => vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[6];

// The page editor draws its preview through DevicePreview, which hands an LED
// board to FiestaUI's DisplayPreview; record the layers each is handed.
const devicePreviewProps: Array<{ layers?: unknown }> = [];
vi.mock("@/components/device-preview", async () => {
  const actual = await vi.importActual<typeof import("@/components/device-preview")>("@/components/device-preview");
  return {
    DevicePreview: (props: Parameters<typeof actual.DevicePreview>[0]) => {
      devicePreviewProps.push({ layers: props.layers });
      return <actual.DevicePreview {...props} />;
    },
  };
});
const displayPreviewLayers: unknown[] = [];
vi.mock("@fiestaboard/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@fiestaboard/ui")>();
  return {
    ...actual,
    DisplayPreview: (props: Parameters<typeof actual.DisplayPreview>[0]) => {
      displayPreviewLayers.push(props.layers);
      return <actual.DisplayPreview {...props} />;
    },
  };
});

const SKY = {
  id: "sky",
  area: { row: 1, col: 1, rows: 2, cols: 4 },
  bleed: [],
  scale: 1,
  text: "hide" as const,
  content: { background: "#000000", palette: {}, shapes: [], pixels: [] },
};
const LAYER = { x: 0, y: 2, width: 15, height: 11, rgba: "AAAA" };

function renderExisting() {
  return render(<PageBuilder pageId="page-1" onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: TestWrapper });
}

const lastRenderCanvases = () => vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[7];

/**
 * Paint one pixel on the canvas stage from the keyboard (canvas stage C): B arms
 * the brush, an arrow shows the pixel cursor, Space paints there.
 */
async function paintOnStage() {
  const stage = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]');
    if (!found) throw new Error("no stage");
    return found;
  });
  stage.focus();
  fireEvent.keyDown(stage, { key: "b" });
  await waitFor(() =>
    expect(document.querySelector('[data-stage-tool="brush"]')).toHaveAttribute("aria-pressed", "true"),
  );
  fireEvent.keyDown(stage, { key: "ArrowRight" });
  fireEvent.keyDown(stage, { key: " " });
  fireEvent.keyUp(stage, { key: " " });
}

describe("PageBuilder — pixel canvases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    devicePreviewProps.length = 0;
    displayPreviewLayers.length = 0;
    localStorage.clear();
    servePanels();
    vi.mocked(api.getTemplateVariables).mockResolvedValue({
      variables: {},
      max_lengths: {},
      colors: { red: 63 },
      symbols: [],
      filters: [],
      formatting: {},
      syntax_examples: {},
    });
    vi.mocked(api.renderTemplate).mockResolvedValue({
      rendered: "Hello there",
      lines: ["Hello there"],
      line_count: 1,
      layers: [LAYER],
      canvas_issues: [],
    });
    vi.mocked(api.getBoardSettings).mockResolvedValue(settings([FLAGSHIP, PIXOO]));
  });

  describe("on an LED pixel board", () => {
    beforeEach(() => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, canvases: [SKY] });
    });

    afterEach(() => vi.useRealTimers());

    it("keeps one unsaved draft and editor instance through Text and Canvases mode changes", async () => {
      vi.mocked(api.updatePage).mockResolvedValue({ page: PIXOO_PAGE, incompatible_references: [] });
      const user = userEvent.setup();
      renderExisting();
      const textMode = await screen.findByRole("button", { name: "Text" });
      expect(textMode).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByRole("button", { name: "Add canvas" })).not.toBeInTheDocument();
      await screen.findByRole("textbox", { name: "Template editor" });
      await user.click(screen.getByRole("button", { name: /^Plain$/ }));
      const plainEditor = screen.getByRole("textbox", { name: "Template" });
      fireEvent.change(plainEditor, { target: { value: "Draft text" } });
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      expect(screen.queryByRole("textbox", { name: "Template" })).not.toBeInTheDocument();
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "draft-sky" } });
      await user.click(screen.getByRole("button", { name: "Source" }));
      expect(screen.getByRole("button", { name: "Save page" })).toBeEnabled();
      expect(screen.getByRole("switch", { name: "Mirror to board while editing" })).toBeInTheDocument();
      await user.click(textMode);
      expect(screen.getByRole("textbox", { name: "Template" })).toHaveValue("Draft text");
      await user.click(screen.getByRole("button", { name: /^Rich$/ }));
      const retainedEditor = screen.getByRole("textbox", { name: "Template editor" });
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-expanded", "true");
      await user.click(textMode);
      expect(screen.getByRole("textbox", { name: "Template editor" })).toBe(retainedEditor);
      expect(retainedEditor).toHaveTextContent("Draft text");
      await user.click(screen.getByRole("button", { name: "Save page" }));
      await waitFor(() => expect(api.updatePage).toHaveBeenCalled());
      expect(vi.mocked(api.updatePage).mock.calls[0][1]).toMatchObject({
        template: ["Draft text"],
        canvases: [expect.objectContaining({ id: "draft-sky" })],
      });
    });

    // Canvas stage A2: shape changes go through the page's one history, which puts the
    // selected shape back with the step.
    it("Undo of an inspector edit puts back the shape that was selected", async () => {
      const shapes = [
        { type: "rect" as const, x: 1, y: 1, w: 2, h: 2, fill: "#ff0000" },
        { type: "rect" as const, x: 5, y: 1, w: 2, h: 2, fill: "#00ff00", name: "Green" },
      ];
      vi.mocked(api.getPage).mockResolvedValue({
        ...PIXOO_PAGE,
        canvases: [{ ...SKY, content: { ...SKY.content, shapes } }],
      });
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }));
      await user.click(await screen.findByText("Rectangle 1"));
      fireEvent.change(screen.getByLabelText("X *"), { target: { value: "3" } });
      await user.click(screen.getByText("Green"));
      expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "1");
      // Wait out the typing burst, then the stage's Undo.
      await act(() => new Promise((r) => setTimeout(r, 650)));
      await user.click(
        within(screen.getByRole("toolbar", { name: "Canvas stage tools" })).getByRole("button", { name: "Undo" }),
      );
      expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "0");
      expect(screen.getByLabelText("X *")).toHaveValue("1");
    });

    it("asks the preview for the stage's geometry on the Canvases surface, tagged with a sequence", async () => {
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }));
      await waitFor(() =>
        expect(vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[8]).toMatchObject({
          includeGeometry: true,
          requestSeq: expect.any(Number),
        }),
      );
    });

    // FABLE-2708: the bound-value prompt, the request_seq guard and a stage gesture,
    // all on the page's real history (commitCanvases / restoreCanvases).
    describe("canvas stage A2 on the page's history", () => {
      const BOUND = { type: "rect" as const, x: "{{a.x}}", y: 1, w: 2, h: 2, fill: "#ff0000" };
      const PLAIN = { type: "rect" as const, x: 4, y: 4, w: 6, h: 4, fill: "#00ff00", name: "Green block" };
      /** The hub's answer: geometry for every shape, echoing (or not) the request's sequence. */
      function hubWithGeometry(echo: (seq: number) => number = (seq) => seq) {
        vi.mocked(api.renderTemplate).mockImplementation(async (...args: unknown[]) => {
          const canvases = (args[7] as (typeof SKY)[] | undefined) ?? [];
          const opts = args[8] as { requestSeq?: number } | undefined;
          const shapes = canvases[0]?.content?.shapes ?? [];
          return {
            rendered: "Hello there",
            lines: ["Hello there"],
            line_count: 1,
            layers: [LAYER],
            canvas_issues: [],
            ...(opts?.requestSeq != null && {
              request_seq: echo(opts.requestSeq),
              canvas_geometry: [
                {
                  canvas_id: "sky",
                  bleed: [],
                  placement: { x: 0, y: 0, width: 24, height: 16, scale: 1 },
                  content_from: "content" as const,
                  content_size: [24, 16] as [number, number],
                  fit: { x: 0, y: 0, width: 24, height: 16 },
                  factor: { x: 1, y: 1 },
                  shapes: shapes.map((shape: Record<string, unknown>, index: number) => {
                    const x = typeof shape.x === "number" ? shape.x : 5;
                    const y = shape.y as number;
                    return {
                      index,
                      instance: null,
                      type: "rect" as const,
                      values: { x, y, w: shape.w as number, h: shape.h as number },
                      box: { x, y, w: shape.w as number, h: shape.h as number },
                      clipped: false,
                      filled: true,
                      stroked: false,
                      skipped: null,
                    };
                  }),
                },
              ],
            }),
          };
        });
      }
      const withShapes = (...shapes: object[]) =>
        vi.mocked(api.getPage).mockResolvedValue({
          ...PIXOO_PAGE,
          canvases: [{ ...SKY, content: { ...SKY.content, shapes } }],
        } as Page);
      const lastShapes = () =>
        (lastRenderCanvases()?.[0]?.content?.shapes ?? []) as unknown as Record<string, unknown>[];
      const viewport = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
      async function openWithBound(user: ReturnType<typeof userEvent.setup>) {
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        await user.click(await screen.findByText("Rectangle · {{a.x}}"));
        // The hub's geometry has arrived: the bound shape's row says where it is now.
        await screen.findByText(/x 5, y 1, 2 by 2/);
        act(() => viewport().focus());
        fireEvent.keyDown(viewport(), { key: "ArrowRight" });
        return screen.findByRole("alertdialog");
      }

      it("Unbind and set writes the number it shows", async () => {
        hubWithGeometry();
        withShapes(BOUND, PLAIN);
        const user = userEvent.setup();
        const prompt = await openWithBound(user);
        await user.click(within(prompt).getByRole("button", { name: "Unbind and set to 6" }));
        await waitFor(() => expect(lastShapes()[0]).toMatchObject({ x: 6 }));
      });

      it("Keep the formula leaves it and closes the prompt", async () => {
        hubWithGeometry();
        withShapes(BOUND, PLAIN);
        const user = userEvent.setup();
        const prompt = await openWithBound(user);
        await user.click(within(prompt).getByRole("button", { name: "Keep the formula" }));
        expect(screen.queryByRole("alertdialog")).toBeNull();
        expect(lastShapes()[0]).toMatchObject({ x: "{{a.x}}" });
      });

      it("a prompt goes when the shapes change under it, and writes nothing", async () => {
        hubWithGeometry();
        withShapes(BOUND, PLAIN);
        const user = userEvent.setup();
        await openWithBound(user);
        await user.click(screen.getByRole("button", { name: "Green block: more actions" }));
        await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        await waitFor(() => expect(lastShapes()).toEqual([BOUND]));
      });

      it("drops an answer for an older request (request_seq)", async () => {
        hubWithGeometry((seq) => seq - 1);
        withShapes(BOUND);
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        await screen.findByText("Rectangle · {{a.x}}");
        await waitFor(() =>
          expect(vi.mocked(api.renderTemplate).mock.calls.at(-1)?.[8]).toMatchObject({ includeGeometry: true }),
        );
        await act(() => new Promise((r) => setTimeout(r, 400)));
        // Never adopted: the bound shape has no box, so its row says no position.
        expect(screen.queryByText(/x 5, y 1, 2 by 2/)).toBeNull();
      });

      // Canvas stage C (M7): a stroke drawn on the stage stays until the hub answers for it.
      const pending = () =>
        document.querySelector<HTMLElement>('[data-slot="canvas-stage-paint-overlay"]')?.dataset.pending ?? "0";

      it("a stroke stays drawn while the hub answers an older request (request_seq)", async () => {
        hubWithGeometry((seq) => seq - 1);
        withShapes();
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        const calls = vi.mocked(api.renderTemplate).mock.calls.length;
        await paintOnStage();
        await waitFor(() => expect(vi.mocked(api.renderTemplate).mock.calls.length).toBeGreaterThan(calls));
        await act(() => new Promise((r) => setTimeout(r, 400)));
        expect(pending()).toBe("1");
      });

      it("the hub's answer for the stroke's request takes its place", async () => {
        hubWithGeometry();
        withShapes();
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        await paintOnStage();
        await waitFor(() => expect(pending()).toBe("0"), { timeout: 5000 });
        expect((lastRenderCanvases()?.[0]?.content?.pixels ?? []).join("")).toMatch(/[^.]/);
      });

      it("a stage drag is one step on the page's history, and Undo brings back the shape and its selection", async () => {
        hubWithGeometry();
        withShapes(PLAIN);
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        await user.click(await screen.findByText("Green block"));
        await screen.findByText(/x 4, y 4, 6 by 4/);
        const z = Number(document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!.dataset.zoom);
        const at = (x: number, y: number) => ({
          clientX: x * z,
          clientY: y * z,
          pointerId: 1,
          pointerType: "mouse",
          button: 0,
        });
        fireEvent.pointerDown(viewport(), at(7, 6));
        fireEvent.pointerMove(viewport(), at(9, 6));
        fireEvent.pointerMove(viewport(), at(10, 6));
        fireEvent.pointerUp(viewport(), at(10, 6));
        await waitFor(() => expect(lastShapes()[0]).toMatchObject({ x: 7, y: 4 }));
        // Select nothing, then Undo: the moved shape comes back selected.
        fireEvent.keyDown(viewport(), { key: "Escape" });
        await user.click(
          within(screen.getByRole("toolbar", { name: "Canvas stage tools" })).getByRole("button", { name: "Undo" }),
        );
        await waitFor(() => expect(lastShapes()[0]).toMatchObject({ x: 4, y: 4 }));
        expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "0");
      });
    });

    // Canvas stage B: drawing and text on the page's real history (commitCanvases /
    // restoreCanvases, the history's discard).
    describe("canvas stage B on the page's history", () => {
      const PLAIN = { type: "rect" as const, x: 4, y: 4, w: 6, h: 4, fill: "#00ff00", name: "Green block" };
      const viewport = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
      /** The inspector's Text field ("Text *", or "Text" while it is typed and may be emptied). */
      const TEXT_FIELD = /^Text( \*)?$/;
      const stageTools = () => screen.getByRole("toolbar", { name: "Canvas stage tools" });
      const lastShapes = () =>
        (lastRenderCanvases()?.[0]?.content?.shapes ?? []) as unknown as Record<string, unknown>[];
      /** A screen point *(dx, dy)* content pixels into the sky canvas (from its outline on the stage). */
      const inSky = (dx: number, dy: number) => {
        const outline = document.querySelector<HTMLElement>('[data-stage-outline="sky"]')!;
        const z = Number(document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!.dataset.zoom);
        return {
          clientX: parseFloat(outline.style.left) + (dx + 0.5) * z,
          clientY: parseFloat(outline.style.top) + (dy + 0.5) * z,
          pointerId: 1,
          pointerType: "mouse",
          button: 0,
        };
      };
      const tap = (dx: number, dy: number) => {
        fireEvent.pointerDown(viewport(), inSky(dx, dy));
        fireEvent.pointerUp(viewport(), inSky(dx, dy));
      };
      const withShapes = (...shapes: object[]) =>
        vi.mocked(api.getPage).mockResolvedValue({
          ...PIXOO_PAGE,
          canvases: [{ ...SKY, content: { ...SKY.content, shapes } }],
        } as Page);
      async function openCanvases(user: ReturnType<typeof userEvent.setup>) {
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }));
        await screen.findByRole("toolbar", { name: "Canvas stage tools" });
      }
      const undo = (user: ReturnType<typeof userEvent.setup>) =>
        user.click(within(stageTools()).getByRole("button", { name: "Undo" }));

      it("a draw is one step: Undo takes the shape away", async () => {
        withShapes(PLAIN);
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Rectangle" }));
        fireEvent.pointerDown(viewport(), inSky(1, 1));
        fireEvent.pointerMove(viewport(), inSky(2, 2));
        fireEvent.pointerMove(viewport(), inSky(3, 2));
        fireEvent.pointerUp(viewport(), inSky(3, 2));
        await waitFor(() => expect(lastShapes()[1]).toMatchObject({ type: "rect", x: 1, y: 1, w: 3, h: 2 }));
        await undo(user);
        await waitFor(() => expect(lastShapes()).toEqual([PLAIN]));
      });

      it("Undo of a draw puts back the shape that was selected before it", async () => {
        withShapes(PLAIN);
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(await screen.findByText("Green block"));
        await user.click(within(stageTools()).getByRole("button", { name: "Rectangle" }));
        tap(1, 1);
        await waitFor(() =>
          expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "1"),
        );
        await undo(user);
        await waitFor(() =>
          expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "0"),
        );
      });

      it("Text places an empty text where it is clicked", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        await waitFor(() => expect(lastShapes()).toEqual([{ type: "text", x: 2, y: 1, text: "", color: "#ffffff" }]));
      });

      it("placing text puts the caret in its Text field", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        await waitFor(() => expect(screen.getByRole("textbox", { name: TEXT_FIELD })).toHaveFocus());
      });

      it("placing and typing up to Enter is one step", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "HI");
        await waitFor(() => expect(lastShapes()[0]).toMatchObject({ text: "HI" }));
        await user.keyboard("{Enter}");
        await undo(user);
        await waitFor(() => expect(lastShapes()).toEqual([]));
      });

      it("Enter in the Text field puts focus on the stage", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "HI");
        await user.keyboard("{Enter}");
        await waitFor(() => expect(viewport()).toHaveFocus());
      });

      it("a text committed empty leaves no shape", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.keyboard("{Escape}");
        await waitFor(() => expect(lastShapes()).toEqual([]));
      });

      it("a text committed empty leaves no step", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.keyboard("{Escape}");
        await waitFor(() => expect(within(stageTools()).getByRole("button", { name: "Undo" })).toBeDisabled());
      });

      it("removing an empty text puts focus on the stage", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.keyboard("{Escape}");
        await waitFor(() => expect(viewport()).toHaveFocus());
      });

      it("{ typed in the Text field opens the variable picker", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        fireEvent.keyDown(field, { key: "{" });
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-bind-picker"]')).not.toBeNull());
      });

      it("the Variable quick start arms Text", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(screen.getByRole("button", { name: "Variable, quick start" }));
        expect(within(stageTools()).getByRole("button", { name: "Text tool" })).toHaveAttribute("aria-pressed", "true");
      });

      it("the Variable quick start opens the picker once the text lands", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(screen.getByRole("button", { name: "Variable, quick start" }));
        // The quick start hands focus to the stage first, as a person's next tap would find it.
        await waitFor(() => expect(viewport()).toHaveFocus());
        tap(2, 1);
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-bind-picker"]')).not.toBeNull());
      });

      it("the Rectangle quick start arms Rectangle", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(screen.getByRole("button", { name: "Rectangle, quick start" }));
        expect(within(stageTools()).getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "true");
      });

      it("a quick start puts focus on the stage", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(screen.getByRole("button", { name: "Text, quick start" }));
        await waitFor(() => expect(viewport()).toHaveFocus());
      });

      // FABLE-2711 must-fix 3: only a placement or a double-click focuses the Text field.
      it("selecting a text after the Text tool was used leaves focus on the stage", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "ON");
        await user.keyboard("{Enter}");
        await waitFor(() => expect(viewport()).toHaveFocus());
        // Deselect, then select the text again by a click on it.
        fireEvent.keyDown(viewport(), { key: "Escape" });
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toBeNull());
        await act(() => new Promise((r) => setTimeout(r, 350)));
        tap(3, 3);
        await waitFor(() =>
          expect(document.querySelector('[data-slot="canvas-shape-inspector"]')).toHaveAttribute("data-index", "0"),
        );
        expect(viewport()).toHaveFocus();
      });

      // FABLE-2711 must-fix 4.
      it("a text typed and erased, then committed, leaves no shape", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "AB");
        await waitFor(() => expect(lastShapes()[0]).toMatchObject({ text: "AB" }));
        await user.keyboard("{Backspace}{Backspace}{Enter}");
        await waitFor(() => expect(lastShapes()).toEqual([]));
      });

      it("a text being typed says nothing is missing", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        await waitFor(() => expect(screen.getByRole("textbox", { name: TEXT_FIELD })).toHaveFocus());
        expect(screen.queryByText("Text is required")).toBeNull();
      });

      // FABLE-2711 must-fix 5.
      it("clicking X while a text is typed puts focus in X", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "XF");
        await user.click(screen.getByLabelText("X *"));
        await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
        expect(screen.getByLabelText("X *")).toHaveFocus();
      });

      it("Tab from a text being typed moves to the next field", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        await user.type(field, "XF");
        await user.tab();
        await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
        expect(viewport()).not.toHaveFocus();
      });

      // FABLE-2711 must-fix 6: the Variable quick start's picker is one-shot.
      it("after the Variable quick start, a double-click on another text opens no picker", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(screen.getByRole("button", { name: "Variable, quick start" }));
        await waitFor(() => expect(viewport()).toHaveFocus());
        tap(2, 1);
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-bind-picker"]')).not.toBeNull());
        await user.keyboard("{Escape}");
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-bind-picker"]')).toBeNull());
        const field = screen.getByRole("textbox", { name: TEXT_FIELD });
        await user.type(field, "MID");
        await user.keyboard("{Enter}");
        await waitFor(() => expect(viewport()).toHaveFocus());
        tap(3, 2);
        tap(3, 2);
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-stage-caret"]')).not.toBeNull());
        expect(document.querySelector('[data-slot="canvas-bind-picker"]')).toBeNull();
      });

      it("closing the picker without a pick puts the caret back in the Text field", async () => {
        const user = userEvent.setup();
        await openCanvases(user);
        await user.click(within(stageTools()).getByRole("button", { name: "Text tool" }));
        tap(2, 1);
        const field = await screen.findByRole("textbox", { name: TEXT_FIELD });
        await waitFor(() => expect(field).toHaveFocus());
        fireEvent.keyDown(field, { key: "{" });
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-bind-picker"]')).not.toBeNull());
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.getByRole("textbox", { name: TEXT_FIELD })).toHaveFocus());
      });

      it("a quick second click on a text shape puts the caret in it on the stage", async () => {
        withShapes({ type: "text", x: 1, y: 1, text: "HI", color: "#ffffff" });
        await openCanvases(userEvent.setup());
        tap(2, 2);
        tap(2, 2);
        await waitFor(() => expect(document.querySelector('[data-slot="canvas-stage-caret"]')).not.toBeNull());
      });
    });

    // L8-3 (498:81611): a click in Text selects in place; Enter, Space and a
    // double-click open it. (Contract change: a single click used to open it.)
    it("selects a canvas in place with a click: Text stays, the caret stays, the region is marked", async () => {
      vi.mocked(api.getPage).mockResolvedValue({
        ...PIXOO_PAGE,
        canvases: [SKY, { ...SKY, id: "sea", area: { row: 4, col: 1, rows: 2, cols: 4 } }],
      });
      const ref = createRef<PageBuilderHandle>();
      const user = userEvent.setup();
      render(<PageBuilder ref={ref} pageId="page-1" onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: TestWrapper });
      const guide = await screen.findByRole("button", { name: /Edit canvas sea.*rows 4–5/ }, { timeout: 5000 });
      const editor = screen.getByRole("textbox", { name: "Template editor" });
      await user.click(guide);
      expect(screen.getByRole("button", { name: "Canvases" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("textbox", { name: "Template editor" })).toBe(editor);
      expect(guide).toHaveAttribute("data-selected");
      expect(guide).not.toHaveFocus();
      // A second click on it (a double-click) opens it.
      await user.dblClick(guide);
      expect(screen.getByRole("button", { name: "Canvases" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sea");
      expect(ref.current?.hasUnsavedChanges()).toBe(false);
    });

    it.each(["Enter", "Space"])(
      "opens the selected canvas settings with %s without dirtying the page",
      async (activation) => {
        vi.mocked(api.getPage).mockResolvedValue({
          ...PIXOO_PAGE,
          canvases: [SKY, { ...SKY, id: "sea", area: { row: 4, col: 1, rows: 2, cols: 4 } }],
        });
        const onClose = vi.fn();
        const ref = createRef<PageBuilderHandle>();
        const user = userEvent.setup();
        render(<PageBuilder ref={ref} pageId="page-1" onClose={onClose} onSave={vi.fn()} />, { wrapper: TestWrapper });
        const guide = await screen.findByRole("button", { name: /Edit canvas sea.*rows 4–5/ }, { timeout: 5000 });
        const editor = screen.getByRole("textbox", { name: "Template editor" });
        const before = editor.textContent;
        const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
        scroll.mockClear();
        guide.focus();
        await user.keyboard(activation === "Enter" ? "{Enter}" : " ");
        expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sea");
        // L8-3: selecting a canvas never puts the caret in its name.
        expect(screen.getByRole("textbox", { name: "Name" })).not.toHaveFocus();
        expect(screen.getByRole("button", { name: "Canvases" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.queryByRole("textbox", { name: "Template editor" })).not.toBeInTheDocument();
        expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
        expect(editor.textContent).toBe(before);
        // What the walk typed next (L8-3): it renames nothing.
        await user.keyboard("XYZ");
        expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sea");
        expect(ref.current?.hasUnsavedChanges()).toBe(false);
      },
    );

    it("keeps the activated canvas selected through move, resize, rename, add and delete", async () => {
      vi.mocked(api.getPage).mockResolvedValue({
        ...PIXOO_PAGE,
        canvases: [SKY, { ...SKY, id: "sea", area: { row: 4, col: 1, rows: 2, cols: 4 } }],
      });
      const user = userEvent.setup();
      renderExisting();
      // L8-3: a double-click opens the canvas (a click selects it in place).
      await user.dblClick(await screen.findByRole("button", { name: /Edit canvas sea.*rows 4–5/ }, { timeout: 5000 }));
      fireEvent.change(screen.getByRole("spinbutton", { name: "Row" }), { target: { value: "5" } });
      fireEvent.change(screen.getByRole("spinbutton", { name: "Columns" }), { target: { value: "6" } });
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(screen.getByRole("button", { name: /Edit canvas sea.*rows 5–6.*columns 1–6/ })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "ocean" } });
      expect(screen.getByTestId("canvas-editor-ocean")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(screen.getByRole("button", { name: /Edit canvas ocean.*rows 5–6/ })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      await user.click(screen.getByRole("button", { name: "Add canvas" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("canvas1");
      await user.click(screen.getByRole("button", { name: "Text" }));
      await user.dblClick(screen.getByRole("button", { name: /Edit canvas ocean.*rows 5–6/ }));
      await user.click(screen.getByRole("button", { name: "Delete canvas ocean" }));
      expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sky");
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(screen.queryByRole("button", { name: /Edit canvas ocean.*rows/ })).not.toBeInTheDocument();
    });

    it("shows canvas bounds in the rich editor and follows the existing area controls", async () => {
      const user = userEvent.setup();
      renderExisting();
      // L8-3: a double-click opens the canvas (a click selects it in place).
      await user.dblClick(
        await screen.findByRole("button", { name: /Edit canvas sky.*rows 1–2.*columns 1–4/ }, { timeout: 5000 }),
      );
      const row = screen.getByRole("spinbutton", { name: "Row" });
      await user.click(row);
      await user.keyboard("{Control>}a{/Control}3");
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(await screen.findByRole("button", { name: /Edit canvas sky.*rows 3–4/ })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /^Plain$/ }));
      expect(screen.queryByRole("button", { name: /Edit canvas sky.*rows/ })).toBeNull();
      await user.click(screen.getByRole("button", { name: /^Rich$/ }));
      expect(await screen.findByRole("button", { name: /Edit canvas sky.*rows 3–4/ })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(screen.queryByRole("button", { name: /Edit canvas sky.*rows/ })).toBeNull();
    });

    it("shows one failure notification for the current live send", async () => {
      const { toast } = await import("sonner");
      const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        vi.mocked(api.renderTemplateLive).mockRejectedValue(new Error("connection failed"));
        const user = userEvent.setup();
        renderExisting();
        await screen.findByTestId("canvas-editor-sky", {}, { timeout: 5000 });
        await user.click(screen.getByRole("switch", { name: "Mirror to board while editing" }));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to send to board"));
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(api.renderTemplateLive).toHaveBeenCalledTimes(1);
      } finally {
        errorLog.mockRestore();
      }
    });

    it.each(["aborted", "superseded"])("keeps a %s live request failure quiet", async (caseName) => {
      const { toast } = await import("sonner");
      let rejectFirst!: (error: Error) => void;
      vi.mocked(api.renderTemplateLive)
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectFirst = reject;
            }),
        )
        .mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      renderExisting();
      await screen.findByTestId("canvas-editor-sky", {}, { timeout: 5000 });
      const toggle = screen.getByRole("switch", { name: "Mirror to board while editing" });
      await user.click(toggle);
      await waitFor(() => expect(api.renderTemplateLive).toHaveBeenCalledTimes(1));
      const signal = vi.mocked(api.renderTemplateLive).mock.calls[0][6];
      if (caseName === "aborted") {
        await user.click(toggle);
      } else {
        await user.click(screen.getByRole("button", { name: "Canvases" }));
        await user.click(screen.getByRole("button", { name: "Add canvas" }));
        await waitFor(() => expect(api.renderTemplateLive).toHaveBeenCalledTimes(2));
      }
      expect(signal?.aborted).toBe(true);
      await act(async () =>
        rejectFirst(
          caseName === "aborted" ? new DOMException("cancelled", "AbortError") : new Error("old connection failed"),
        ),
      );
      expect(toast.error).not.toHaveBeenCalled();
    });

    it("clears a removed canvas before the first live response resolves", async () => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, template: Array(10).fill(""), canvases: [SKY] });
      let resolveFirst!: (value: Awaited<ReturnType<typeof api.renderTemplateLive>>) => void;
      vi.mocked(api.renderTemplateLive)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      renderExisting();
      await waitFor(() => expect(devicePreviewProps.at(-1)?.layers).toEqual([LAYER]), { timeout: 5000 });
      await user.click(screen.getByRole("switch", { name: "Mirror to board while editing" }));
      await waitFor(() => expect(api.renderTemplateLive).toHaveBeenCalledTimes(1));
      const firstSignal = vi.mocked(api.renderTemplateLive).mock.calls[0][6];
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
      await waitFor(() => expect(vi.mocked(api.renderTemplateLive).mock.calls.at(-1)?.[8]?.canvases).toEqual([]));
      expect(firstSignal?.aborted).toBe(true);
      expect(devicePreviewProps.at(-1)?.layers).toEqual([]);
      await act(async () =>
        resolveFirst({
          rendered: "old",
          lines: ["old"],
          line_count: 1,
          sent_to_board: true,
          paused: false,
          silenced: false,
          board_id: "pixoo-1",
          layers: [LAYER],
          canvas_issues: [],
        }),
      );
      expect(devicePreviewProps.at(-1)?.layers).toEqual([]);
    });

    it("keeps live output enabled for five minutes after a canvas edit", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(api.renderTemplateLive).mockResolvedValue({
        rendered: "live",
        lines: ["live"],
        line_count: 1,
        sent_to_board: true,
        paused: false,
        silenced: false,
        board_id: "pixoo-1",
        layers: [LAYER],
        canvas_issues: [],
      });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderExisting();
      await screen.findByTestId("canvas-editor-sky", {}, { timeout: 5000 });
      const toggle = screen.getByRole("switch", { name: "Mirror to board while editing" });
      await user.click(toggle);
      await waitFor(() => expect(api.renderTemplateLive).toHaveBeenCalled());
      await act(async () => {
        vi.advanceTimersByTime(4 * 60 * 1000);
      });
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      await user.click(screen.getByRole("button", { name: "Add canvas" }));
      await act(async () => {
        vi.advanceTimersByTime(2 * 60 * 1000);
      });
      expect(toggle).toHaveAttribute("aria-checked", "true");
      await act(async () => {
        vi.advanceTimersByTime(3 * 60 * 1000 + 1000);
      });
      expect(toggle).toHaveAttribute("aria-checked", "false");
    });

    it.each([false, true])("sends live canvas edits and removal with blank text=%s", async (blank) => {
      vi.mocked(api.getPage).mockResolvedValue({
        ...PIXOO_PAGE,
        template: blank ? Array(10).fill("") : PIXOO_PAGE.template,
        canvases: [SKY],
      });
      const liveLayer = { ...LAYER, rgba: "BBBB" };
      vi.mocked(api.renderTemplateLive).mockImplementation(async (...args) => ({
        rendered: "live",
        lines: ["live"],
        line_count: 1,
        sent_to_board: true,
        paused: false,
        silenced: false,
        board_id: "pixoo-1",
        layers: args[8]?.canvases?.length ? [liveLayer] : [],
        canvas_issues: [],
      }));
      const user = userEvent.setup();
      renderExisting();
      await screen.findByTestId("canvas-editor-sky", {}, { timeout: 5000 });
      await user.click(screen.getByRole("switch", { name: "Mirror to board while editing" }));
      await waitFor(() => expect(vi.mocked(api.renderTemplateLive).mock.calls.at(-1)?.[8]?.canvases).toEqual([SKY]));
      await waitFor(() => expect(displayPreviewLayers.at(-1)).toEqual([liveLayer]));
      await user.click(screen.getByRole("button", { name: "Canvases" }));
      await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
      await waitFor(() => expect(vi.mocked(api.renderTemplateLive).mock.calls.at(-1)?.[8]?.canvases).toEqual([]));
      await waitFor(() => expect(devicePreviewProps.at(-1)?.layers).toEqual([]));
      expect(displayPreviewLayers.at(-1)).toBeUndefined();
    });

    it("shows the canvas panel with the page's canvases", async () => {
      renderExisting();
      expect(await screen.findByTestId("canvases-panel", {}, { timeout: 5000 })).toBeInTheDocument();
      expect(screen.getByTestId("canvas-editor-sky")).toBeInTheDocument();
    });

    it("previews the canvases on the server for the board and hands the layers to the preview", async () => {
      renderExisting();
      await waitFor(() => expect(lastRenderCanvases()).toEqual([SKY]), { timeout: 5000 });
      expect(lastRenderBoardId()).toBe("pixoo-1");
      await waitFor(() => expect(devicePreviewProps.at(-1)?.layers).toEqual([LAYER]));
    });

    it("draws the layers in FiestaUI's preview, with no text-only notice", async () => {
      renderExisting();
      await waitFor(() => expect(displayPreviewLayers.at(-1)).toEqual([LAYER]), { timeout: 5000 });
      expect(screen.queryByText(/shows the text only/i)).not.toBeInTheDocument();
    });

    it("shows the canvas issues the preview reports", async () => {
      vi.mocked(api.renderTemplate).mockResolvedValue({
        rendered: "Hello there",
        lines: ["Hello there"],
        line_count: 1,
        layers: [],
        canvas_issues: [{ canvas_id: "sky", path: "source", message: "no such variable" }],
      });
      renderExisting();
      expect(await screen.findByTestId("canvas-issues", {}, { timeout: 5000 })).toHaveTextContent(
        "sky · source: no such variable",
      );
    });

    it("shows the server's refusal of the canvases", async () => {
      vi.mocked(api.renderTemplate).mockRejectedValue(new Error("shapes[0].x must be a number"));
      renderExisting();
      expect(await screen.findByTestId("canvas-error", {}, { timeout: 5000 })).toHaveTextContent(
        "shapes[0].x must be a number",
      );
    });

    // L8-2 (498:81611): on the Text surface a Hide canvas over text says what it
    // hides, with Flow around; one change, and the line goes.
    it("says on the Text surface what a Hide canvas covers, and Flow around clears it", async () => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, canvases: [SKY] });
      const user = userEvent.setup();
      renderExisting();
      const notice = await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 });
      expect(notice).toHaveTextContent("Covers “Hell…” on line 1");
      await user.click(within(notice).getByRole("button", { name: "Flow around" }));
      await waitFor(() => expect(screen.queryByTestId("text-canvas-covers")).not.toBeInTheDocument());
      await waitFor(
        () => expect(lastRenderCanvases()).toEqual([expect.objectContaining({ id: "sky", text: "flow" })]),
        {
          timeout: 5000,
        },
      );
    });

    // FABLE-2702: Flow around is one canvas undo step: Ctrl+Z puts Hide back (and
    // the line with it), and the template keeps its text.
    it("undoes Flow around with one Ctrl+Z, without touching the template", async () => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, canvases: [SKY] });
      const user = userEvent.setup();
      renderExisting();
      const notice = await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 });
      await user.click(within(notice).getByRole("button", { name: "Flow around" }));
      await waitFor(() => expect(screen.queryByTestId("text-canvas-covers")).not.toBeInTheDocument());
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "z", ctrlKey: true });
      expect(await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 })).toHaveTextContent(
        "Covers “Hell…” on line 1",
      );
      await waitFor(
        () => expect(lastRenderCanvases()).toEqual([expect.objectContaining({ id: "sky", text: "hide" })]),
        { timeout: 5000 },
      );
      expect(screen.getByRole("textbox", { name: "Template editor" })).toHaveTextContent("Hello there");
    });

    // FABLE-2702: the panel and the Text-surface line read the lines as the board
    // draws them, alignment applied: right-aligned "Hi" sits in columns 15–16.
    it.each([
      ["a canvas over columns 1–4 covers nothing", { row: 1, col: 1, rows: 2, cols: 4 }, null],
      ["a canvas over columns 13–16 covers it", { row: 1, col: 13, rows: 1, cols: 4 }, "Covers “Hi…” on line 1"],
    ])("reads right-aligned text where the board draws it: %s", async (_name, area, words) => {
      vi.mocked(api.getPage).mockResolvedValue({
        ...PIXOO_PAGE,
        template: ["Hi", ...Array(9).fill("")],
        line_metadata: Array.from({ length: 10 }, (_, i) => ({
          alignment: i === 0 ? ("right" as const) : ("left" as const),
          wrap: false,
        })),
        canvases: [{ ...SKY, area }],
      });
      renderExisting();
      await screen.findByRole("button", { name: /Edit canvas sky/ }, { timeout: 5000 });
      if (words) expect(await screen.findByTestId("text-canvas-covers")).toHaveTextContent(words);
      else expect(screen.queryByTestId("text-canvas-covers")).not.toBeInTheDocument();
    });

    // FABLE-2703 must-fix 3: the form's own Flow around is one canvas undo step
    // too: Ctrl+Z puts Hide back and leaves the stroke painted before it.
    it("undoes the form's Flow around with one Ctrl+Z and keeps the stroke", async () => {
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 }));
      await paintOnStage();
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.content?.pixels?.length ?? 0).toBeGreaterThan(0), {
        timeout: 5000,
      });
      const covers = await screen.findByTestId("canvas-covers");
      await user.click(within(covers).getByRole("button", { name: "Flow around" }));
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.text).toBe("flow"), { timeout: 5000 });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "z", ctrlKey: true });
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.text).toBe("hide"), { timeout: 5000 });
      expect(lastRenderCanvases()?.[0]?.content?.pixels?.length ?? 0).toBeGreaterThan(0);
    });

    // FABLE-2703 must-fix 4: the Text line's Flow around hands focus back to the
    // template; Enter on a canvas region hands it to the canvas's chip.
    it("keeps focus on the template after the Text line's Flow around", async () => {
      const user = userEvent.setup();
      renderExisting();
      const notice = await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 });
      within(notice).getByRole("button", { name: "Flow around" }).focus();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(screen.queryByTestId("text-canvas-covers")).not.toBeInTheDocument());
      await waitFor(() =>
        expect(screen.getByRole("textbox", { name: "Template editor" }).contains(document.activeElement)).toBe(true),
      );
    });

    it("focuses the canvas's chip after Enter opens a canvas from Text", async () => {
      const user = userEvent.setup();
      renderExisting();
      const guide = await screen.findByRole("button", { name: /Edit canvas sky/ }, { timeout: 5000 });
      guide.focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: "Canvases" })).toHaveAttribute("aria-pressed", "true");
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));
      expect(document.activeElement?.closest('[data-slot="canvas-chips"]')).not.toBeNull();
    });

    // FABLE-2703 must-fix 5: the preview's 100 ms swap timer is cleared on
    // unmount (clock-skew CI: "window is not defined" from a timer that outlived the test).
    it("clears the preview's swap timer when the editor unmounts", async () => {
      const timeouts = new Map<number, number>();
      const realSet = window.setTimeout;
      const setSpy = vi.spyOn(window, "setTimeout").mockImplementation(((
        handler: TimerHandler,
        delay?: number,
        ...rest: unknown[]
      ) => {
        const id = realSet(handler, delay, ...rest) as unknown as number;
        if (delay === 100) timeouts.set(id, delay);
        return id;
      }) as typeof window.setTimeout);
      const clearSpy = vi.spyOn(window, "clearTimeout");
      let call = 0;
      vi.mocked(api.renderTemplate).mockImplementation(async () => {
        call += 1;
        return {
          rendered: call === 1 ? "FIRST" : "SECOND",
          lines: [call === 1 ? "FIRST" : "SECOND"],
          line_count: 1,
          layers: [],
          canvas_issues: [],
        };
      });
      const user = userEvent.setup();
      const view = renderExisting();
      const notice = await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 });
      await waitFor(() => expect(call).toBeGreaterThan(0));
      await user.click(within(notice).getByRole("button", { name: "Flow around" }));
      await waitFor(() => expect(timeouts.size).toBeGreaterThan(0), { timeout: 5000 });
      view.unmount();
      const cleared = clearSpy.mock.calls.map(([id]) => id as unknown as number);
      expect([...timeouts.keys()].some((id) => cleared.includes(id))).toBe(true);
      setSpy.mockRestore();
      clearSpy.mockRestore();
    });

    // L8-2: with a canvas on the page the preview keeps its "Live data" caption.
    it("keeps the preview's Live data caption with a canvas on the page", async () => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, canvases: [SKY] });
      renderExisting();
      await screen.findByTestId("text-canvas-covers", {}, { timeout: 5000 });
      await waitFor(() =>
        expect(document.querySelector('#page-editor-preview [data-slot="preview-caption"]')).toHaveTextContent(
          /^Live data/,
        ),
      );
    });

    // FABLE-2702: the host has no canvas undo of its own. On the Canvases surface
    // Ctrl+Z / Ctrl+Shift+Z go to the canvases panel (the pad's history), never
    // to the template editor, wherever focus is on the surface.
    it("routes Ctrl+Z and Ctrl+Shift+Z on the Canvases surface to the panel, not the template", async () => {
      vi.mocked(api.getPage).mockResolvedValue({ ...PIXOO_PAGE, canvases: [SKY] });
      const user = userEvent.setup();
      renderExisting();
      const canvasesButton = await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 });
      await user.click(canvasesButton);
      await paintOnStage();
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.content?.pixels?.length ?? 0).toBeGreaterThan(0), {
        timeout: 5000,
      });
      canvasesButton.focus();
      fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true });
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.content?.pixels ?? []).toEqual([]), { timeout: 5000 });
      fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true, shiftKey: true });
      await waitFor(() => expect(lastRenderCanvases()?.[0]?.content?.pixels?.length ?? 0).toBeGreaterThan(0), {
        timeout: 5000,
      });
      // The template kept its text.
      await user.click(screen.getByRole("button", { name: "Text" }));
      expect(screen.getByRole("textbox", { name: "Template editor" })).toHaveTextContent("Hello there");
    });

    // Canvas stage A1 (R1): one history for every canvases change, whatever made it.
    describe("one canvases history (canvas stage R1)", () => {
      it("undoes a stroke painted after a canvas move, then the move", async () => {
        const user = userEvent.setup();
        renderExisting();
        const canvasesButton = await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 });
        await user.click(canvasesButton);
        await user.click(await screen.findByRole("button", { name: "Increase Row" }));
        await waitFor(() => expect(lastRenderCanvases()?.[0]?.area.row).toBe(2), { timeout: 5000 });
        await paintOnStage();
        await waitFor(() => expect((lastRenderCanvases()?.[0]?.content?.pixels ?? []).join("")).toMatch(/[^.]/), {
          timeout: 5000,
        });

        fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true });
        await waitFor(() => expect((lastRenderCanvases()?.[0]?.content?.pixels ?? []).join("")).not.toMatch(/[^.]/), {
          timeout: 5000,
        });
        expect(lastRenderCanvases()?.[0]?.area.row).toBe(2);

        fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true });
        await waitFor(() => expect(lastRenderCanvases()?.[0]?.area.row).toBe(1), { timeout: 5000 });
      });

      // FABLE-2706: the page-level wiring (restoreCanvases), not just the pure history.
      it("Undo puts back the stage selection that went with the step", async () => {
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 }));
        const stage = await screen.findByRole("application", { name: "Canvas stage" });
        const root = () => document.querySelector('[data-slot="canvas-stage"]')!;
        stage.focus();
        fireEvent.keyDown(stage, { key: "Enter" });
        fireEvent.keyDown(stage, { key: "ArrowDown" });
        await waitFor(() => expect(screen.getByLabelText("Row")).toHaveValue(2));
        fireEvent.keyDown(stage, { key: "Escape" });
        fireEvent.keyDown(stage, { key: "Escape" });
        expect(root()).not.toHaveAttribute("data-selected");
        fireEvent.keyDown(stage, { key: "z", ctrlKey: true });
        await waitFor(() => expect(screen.getByLabelText("Row")).toHaveValue(1));
        expect(root()).toHaveAttribute("data-selected");
        expect(root()).toHaveAttribute("data-activated");
      });

      it("a drag of a canvas's edge on the stage is one undo step", async () => {
        const user = userEvent.setup();
        renderExisting();
        await user.click(await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 }));
        const stage = await screen.findByRole("application", { name: "Canvas stage" });
        fireEvent.keyDown(stage, { key: "Enter" });
        const zoom = Number(document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!.dataset.zoom);
        // sky's bottom edge is at panel y 13 on the Pixoo's 3x5 grid (row pitch 6).
        const edge = document.querySelector<HTMLElement>('[data-stage-handle="s"]')!;
        fireEvent.pointerDown(edge, { clientX: 8 * zoom, clientY: 13 * zoom, pointerId: 1, pointerType: "mouse" });
        fireEvent.pointerMove(stage, { clientX: 8 * zoom, clientY: 25 * zoom, pointerId: 1, pointerType: "mouse" });
        fireEvent.pointerUp(stage, { clientX: 8 * zoom, clientY: 25 * zoom, pointerId: 1, pointerType: "mouse" });
        await waitFor(() => expect(screen.getByLabelText("Rows")).toHaveValue(4));
        fireEvent.keyDown(stage, { key: "z", ctrlKey: true });
        await waitFor(() => expect(screen.getByLabelText("Rows")).toHaveValue(2));
      });

      it("a burst of typing in the Source expression is one step", async () => {
        const user = userEvent.setup();
        renderExisting();
        const canvasesButton = await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 });
        await user.click(canvasesButton);
        await user.click(await screen.findByRole("button", { name: "Source" }));
        await user.type(screen.getByLabelText("Source expression"), "{{{{a.b}}");
        await waitFor(() => expect(lastRenderCanvases()?.[0]?.source).toBe("{{a.b}}"), { timeout: 5000 });

        fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true });
        await waitFor(() => expect(lastRenderCanvases()?.[0]?.source ?? "").toBe(""), { timeout: 5000 });
      });

      it("a draft from the hub clears it: Undo can't reach into the page before", async () => {
        const handle = createRef<PageBuilderHandle>();
        const user = userEvent.setup();
        render(<PageBuilder ref={handle} pageId="page-1" onClose={vi.fn()} onSave={vi.fn()} />, {
          wrapper: TestWrapper,
        });
        const canvasesButton = await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 });
        await user.click(canvasesButton);
        await user.click(await screen.findByRole("button", { name: "Increase Row" }));
        await waitFor(() => expect(lastRenderCanvases()?.[0]?.area.row).toBe(2), { timeout: 5000 });

        act(() =>
          handle.current!.applyContent({
            ...PIXOO_PAGE,
            canvases: [{ ...SKY, area: { ...SKY.area, row: 5 } }],
          } as unknown as Parameters<PageBuilderHandle["applyContent"]>[0]),
        );
        await waitFor(() => expect(screen.getByLabelText("Row")).toHaveValue(5), { timeout: 5000 });
        fireEvent.keyDown(canvasesButton, { key: "z", ctrlKey: true });
        // Nothing to undo: the draft's canvases stay (the preview may serve them from its cache).
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(screen.getByLabelText("Row")).toHaveValue(5);
      });
    });

    // FABLE-2706 re-review: typing a new name is a rename, not an add — the stage stays as it was.
    it("renaming a canvas in the Name field neither selects nor re-activates it on the stage", async () => {
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }, { timeout: 5000 }));
      const stage = await screen.findByRole("application", { name: "Canvas stage" });
      const root = () => document.querySelector('[data-slot="canvas-stage"]')!;
      fireEvent.keyDown(stage, { key: "Escape" });
      expect(root()).not.toHaveAttribute("data-activated");
      const name = screen.getByRole("textbox", { name: "Name" });
      await user.clear(name);
      await user.type(name, "sun");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Make sun the active canvas" })).toBeInTheDocument(),
      );
      expect(root()).not.toHaveAttribute("data-activated");
      expect(root()).not.toHaveAttribute("data-selected");
    });

    // 3.16 (FABLE-2706 nit 8): the panel's Add canvas opens the new canvas selected on the stage.
    it("opens a canvas added from the panel selected on the stage", async () => {
      vi.mocked(api.getPage).mockResolvedValue(PIXOO_PAGE);
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }));
      await user.click(await screen.findByRole("button", { name: "Add canvas" }, { timeout: 5000 }));
      await waitFor(() =>
        expect(document.querySelector('[data-slot="canvas-stage"]')).toHaveAttribute("data-selected"),
      );
    });

    it("adds a canvas and saves it with the page", async () => {
      vi.mocked(api.getPage).mockResolvedValue(PIXOO_PAGE);
      vi.mocked(api.updatePage).mockResolvedValue({ page: PIXOO_PAGE, incompatible_references: [] });
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }));
      await user.click(await screen.findByRole("button", { name: "Add canvas" }, { timeout: 5000 }));
      await waitFor(() => expect(lastRenderCanvases()).toEqual([expect.objectContaining({ id: "canvas1" })]), {
        timeout: 5000,
      });
      await user.click(screen.getByRole("button", { name: /^Save/ }));
      await waitFor(() => expect(api.updatePage).toHaveBeenCalled());
      expect(vi.mocked(api.updatePage).mock.calls[0][1].canvases).toEqual([
        // L8-2 (04b 508:164059): the new canvas starts on the first rows with no text,
        // clear of "Hello there" on row 1 (the page builder hands the panel its lines).
        expect.objectContaining({ id: "canvas1", area: { row: 2, col: 1, rows: 5, cols: 8 } }),
      ]);
    });

    it("saves null once every canvas is deleted", async () => {
      vi.mocked(api.updatePage).mockResolvedValue({ page: PIXOO_PAGE, incompatible_references: [] });
      const user = userEvent.setup();
      renderExisting();
      await user.click(await screen.findByRole("button", { name: "Canvases" }));
      await user.click(await screen.findByRole("button", { name: "Delete canvas sky" }, { timeout: 5000 }));
      await user.click(screen.getByRole("button", { name: /^Save/ }));
      await waitFor(() => expect(api.updatePage).toHaveBeenCalled());
      expect(vi.mocked(api.updatePage).mock.calls[0][1].canvases).toBeNull();
    });

    it("marks the canvas's first row in the plain template view, outside the text", async () => {
      const user = userEvent.setup();
      renderExisting();
      await screen.findByTestId("canvases-panel", {}, { timeout: 5000 });
      await user.click(screen.getByRole("button", { name: /^Plain$/ }));
      const markers = await screen.findByTestId("line-markers");
      expect(markers).toHaveTextContent("{canvas:sky}");
      expect(screen.getByRole("textbox", { name: "Template" })).not.toHaveValue(expect.stringContaining("{canvas:"));
    });
  });

  describe("on a split-flap board", () => {
    it("hides the canvas editor and says why a page's canvases are blank", async () => {
      vi.mocked(api.getPage).mockResolvedValue(page({ canvases: [SKY] }));
      vi.mocked(api.getBoardSettings).mockResolvedValue(settings([FLAGSHIP]));
      renderExisting();
      expect(await screen.findByTestId("canvas-not-pixel-notice", {}, { timeout: 5000 })).toHaveTextContent(
        "can't draw them",
      );
      expect(screen.queryByTestId("canvases-panel")).not.toBeInTheDocument();
    });

    it("shows no notice for a page without canvases", async () => {
      vi.mocked(api.getPage).mockResolvedValue(page());
      vi.mocked(api.getBoardSettings).mockResolvedValue(settings([FLAGSHIP]));
      renderExisting();
      await waitFor(() => expect(api.renderTemplate).toHaveBeenCalled(), { timeout: 5000 });
      expect(screen.queryByTestId("canvas-not-pixel-notice")).not.toBeInTheDocument();
      expect(lastRenderCanvases()).toBeUndefined();
    });
  });
});
