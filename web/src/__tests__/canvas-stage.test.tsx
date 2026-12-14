// Canvas stage A1 (spec rev 3; Figma 3.11, 3.14, 3.17, 4.17, 4.20, 5.11): the
// live board is where a canvas is placed. A canvas is active (bright, its chip)
// or selected (handles); it moves and resizes in whole cells; a top or left
// edge drag keeps the content where it is on the board, cuts the painted strip
// a shrink removes, and is one undo step in the page's one history.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasStage, type StageState, type StageTool } from "@/components/canvas-editor/canvas-stage";
import { CanvasEmptyState, CanvasMenuPill } from "@/components/canvas-editor/canvas-stage-controls";
import { CanvasesPanel } from "@/components/canvas-editor/canvases-panel";
import type { Canvas, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return { ...actual, api: { ...(actual as { api: object }).api, getTemplateVariables: vi.fn() } };
});

beforeEach(() => {
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    variable_metadata: {},
    colors: {},
    symbols: [],
    filters: [],
    formatting: {},
    syntax_examples: {},
  } as unknown as TemplateVariables);
});

/** LED Demo: 32 × 13 cells of 5×7 (6 × 8 pixels each). Fit is 4× on a 916 × 560 stage. */
const BOARD = { width: 192, height: 104, font: "5x7" as const };
const Z = 4;
const LINES = [{ text: "GOOD MORNING" }];
const PAINT = ["aa..", "....", ".a.."];

/** canvas1 at Row 4, Column 3, 7 rows × 20 columns: panel (12, 24), 119 × 55. */
function canvas(over: Partial<Canvas> = {}): Canvas {
  return {
    id: "canvas1",
    area: { row: 4, col: 3, rows: 7, cols: 20 },
    bleed: [],
    scale: 1,
    text: "hide",
    content: {
      size: [119, 55],
      palette: { a: "#ff0000" },
      shapes: [
        { type: "rect", x: 2, y: 3, w: 10, h: 4, fill: "a" },
        { type: "text", x: 1, y: "{{row}}", text: "Hi", color: "white" },
      ],
      pixels: PAINT,
    },
    ...over,
  };
}

function Stage({
  initial,
  spy,
  state: initialState = { activeId: "canvas1", selected: true, activated: true },
  withPanel = false,
  touch = false,
  tool: initialTool = "select",
  size = { width: 916, height: 560 },
  boardName,
  onEditText = vi.fn(),
}: {
  initial: Canvas[];
  spy?: (c: Canvas[]) => void;
  state?: StageState;
  withPanel?: boolean;
  touch?: boolean;
  tool?: StageTool;
  size?: { width: number; height: number };
  boardName?: string;
  onEditText?: () => void;
}) {
  const [state, setState] = useState<StageState>(initialState);
  const [tool, setTool] = useState<StageTool>(initialTool);
  const [matchPending, setMatchPending] = useState<string | null>(null);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <CanvasesHistoryHost initial={initial} spy={spy}>
        {(hosted) => (
          <>
            <CanvasStage
              board={BOARD}
              canvases={hosted.canvases}
              state={state}
              onStateChange={setState}
              onCanvasesChange={hosted.onChange}
              renderBoard={(zoom) => <div data-testid="board" data-zoom={zoom} />}
              templateLines={LINES}
              onEditText={onEditText}
              touch={touch}
              tool={tool}
              onToolChange={setTool}
              onUndo={hosted.onUndo}
              onRedo={hosted.onRedo}
              canUndo={hosted.canUndo}
              canRedo={hosted.canRedo}
              matchGhostId={matchPending}
              initialSize={size}
              boardName={boardName}
            />
            <button type="button" onClick={hosted.onUndo}>
              Host undo
            </button>
            {withPanel && (
              <CanvasesPanel
                {...hosted}
                activeId={state.activeId}
                onActiveIdChange={(id) => setState((s) => ({ ...s, activeId: id }))}
                matchPendingId={matchPending}
                onMatchPendingChange={setMatchPending}
                gridRows={13}
                gridCols={32}
                board={BOARD}
                issues={[]}
                error={null}
              />
            )}
          </>
        )}
      </CanvasesHistoryHost>
    </QueryClientProvider>
  );
}

const root = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!;
const viewport = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
const handle = (edge: string) => document.querySelector<HTMLElement>(`[data-stage-handle="${edge}"]`)!;
const readout = () => document.querySelector('[data-slot="canvas-stage-readout"]')?.textContent ?? "";
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as Canvas[];
type Pointer = "mouse" | "touch";
/** Pointer events in panel pixels (the board's box is at 0, 0 in jsdom). */
const down = (target: HTMLElement, at: [number, number], pointerId = 1, pointerType: Pointer = "mouse") =>
  fireEvent.pointerDown(target, { clientX: at[0] * Z, clientY: at[1] * Z, pointerId, pointerType, button: 0 });
const move = (at: [number, number], pointerId = 1, pointerType: Pointer = "mouse", zoom = Z) =>
  fireEvent.pointerMove(viewport(), { clientX: at[0] * zoom, clientY: at[1] * zoom, pointerId, pointerType });
const up = (at: [number, number], pointerId = 1, pointerType: Pointer = "mouse", zoom = Z) =>
  fireEvent.pointerUp(viewport(), { clientX: at[0] * zoom, clientY: at[1] * zoom, pointerId, pointerType });
function dragHandle(edge: string, from: [number, number], to: [number, number], release = true) {
  down(handle(edge), from);
  move(to);
  if (release) up(to);
}
const undoButton = () =>
  within(screen.getByRole("toolbar", { name: "Canvas stage tools" })).getByRole("button", { name: "Undo" });

describe("the canvas stage: a top or left edge keeps the content on the board (R4)", () => {
  it("a top edge up one row shifts literal y by 8 and pixel rows by 8", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16]);
    const [next] = last(spy);
    expect(next.area).toEqual({ row: 3, col: 3, rows: 8, cols: 20 });
    expect(next.content!.shapes![0]).toMatchObject({ x: 2, y: 11 });
    expect(next.content!.pixels!.slice(8)).toEqual(PAINT);
  });

  it("a top edge drag leaves a bound y as it is", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16]);
    expect(last(spy)[0].content!.shapes![1]).toMatchObject({ y: "{{row}}" });
  });

  it("a top edge drag is one undo step", async () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16]);
    expect(spy).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(undoButton());
    expect(last(spy)[0].area).toEqual({ row: 4, col: 3, rows: 7, cols: 20 });
  });

  it("the readout says the new place and what it was while the edge is held", () => {
    render(<Stage initial={[canvas()]} />);
    dragHandle("n", [70, 24], [70, 16], false);
    expect(readout()).toBe("Row 3, Column 3 · 8 rows × 20 columns (was Row 4, 7 rows)");
  });

  it("a top shrink says what it cuts before release", () => {
    render(<Stage initial={[canvas()]} />);
    dragHandle("n", [70, 24], [70, 32], false);
    expect(readout()).toContain("cuts 3 painted pixels");
  });

  it("a top shrink cuts the strip, and Undo brings it back", async () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 32]);
    expect(last(spy)[0].content!.pixels).toEqual([]);
    await userEvent.setup().click(undoButton());
    expect(last(spy)[0].content!.pixels).toEqual(PAINT);
  });

  it("a bottom shrink keeps every painted row", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("s", [70, 79], [70, 39]);
    const [next] = last(spy);
    expect(next.area).toEqual({ row: 4, col: 3, rows: 2, cols: 20 });
    expect(next.content!.pixels).toEqual(PAINT);
  });

  it("at scale 3 a one-row top drag says the content moved by 1 pixel", () => {
    render(<Stage initial={[canvas({ scale: 3, content: { shapes: [{ type: "rect", x: 2, y: 3, w: 4, h: 4 }] } })]} />);
    dragHandle("n", [70, 24], [70, 16], false);
    expect(readout()).toContain("content moved by 1 pixel");
  });

  it("at scale 3 the readout counts in the canvas's scale", () => {
    render(<Stage initial={[canvas({ scale: 3, content: { shapes: [] } })]} />);
    dragHandle("n", [70, 24], [70, 16], false);
    expect(readout()).toContain("3× scale");
  });

  it("a drag inside the selected canvas moves it with its content, in whole cells", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    down(viewport(), [60, 50]);
    move([72, 42]);
    up([72, 42]);
    const [next] = last(spy);
    expect(next.area).toEqual({ row: 3, col: 5, rows: 7, cols: 20 });
    expect(next.content!.shapes![0]).toMatchObject({ x: 2, y: 3 });
  });

  it("Esc while a drag is held cancels it: nothing is committed", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16], false);
    fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(readout()).not.toContain("was");
    up([70, 16]);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the canvas stage: one gesture, the whole stage (FABLE-2706)", () => {
  it("a press-and-drag on the active canvas before it's selected selects and moves it in one gesture", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} state={{ activeId: "canvas1", selected: false, activated: true }} />);
    down(viewport(), [60, 50]);
    move([72, 50]);
    up([72, 50]);
    expect(last(spy)[0].area.col).toBe(5);
    expect(root()).toHaveAttribute("data-selected");
  });

  it("a tap on the stage's margin, off the board, deselects", () => {
    render(<Stage initial={[canvas()]} />);
    expect(root()).toHaveAttribute("data-selected");
    down(viewport(), [-5, -5]);
    up([-5, -5]);
    expect(root()).not.toHaveAttribute("data-selected");
  });

  it("the zoom doesn't change while a canvas is resized (must-fix 3)", () => {
    // A 10 × 4-cell canvas on a phone stage opens at 5×; narrower it would open at 6×.
    const small = canvas({ area: { row: 2, col: 2, rows: 4, cols: 10 }, content: {} });
    const spy = vi.fn();
    render(<Stage initial={[small]} spy={spy} touch size={{ width: 390, height: 376 }} />);
    expect(root()).toHaveAttribute("data-zoom", "5");
    // The right edge at panel x 6 + 59 = 65 moves two columns in.
    fireEvent.pointerDown(handle("e"), { clientX: 65 * 5, clientY: 20 * 5, pointerId: 7, pointerType: "touch" });
    move([53, 20], 7, "touch", 5);
    up([53, 20], 7, "touch", 5);
    expect(last(spy)[0].area.cols).toBe(8);
    expect(root()).toHaveAttribute("data-zoom", "5");
  });
});

describe("the zoom holds while the stage's height changes (FABLE-2706 re-review)", () => {
  /** A ResizeObserver jsdom lacks, so a test can change the stage's room. */
  const observers: ResizeObserverCallback[] = [];
  beforeEach(() => {
    observers.length = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  const resizeStage = (width: number, height: number) =>
    act(() => {
      for (const callback of observers)
        callback([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
    });

  it("after a resize, the phone sheet going from 172 to 120 doesn't re-run the zoom rule", () => {
    const small = canvas({ area: { row: 2, col: 2, rows: 4, cols: 10 }, content: {} });
    const spy = vi.fn();
    render(<Stage initial={[small]} spy={spy} touch size={{ width: 390, height: 376 }} />);
    expect(root()).toHaveAttribute("data-zoom", "5");
    fireEvent.pointerDown(handle("e"), { clientX: 65 * 5, clientY: 20 * 5, pointerId: 7, pointerType: "touch" });
    move([53, 20], 7, "touch", 5);
    up([53, 20], 7, "touch", 5);
    expect(last(spy)[0].area.cols).toBe(8);
    // Deselecting shrinks the sheet: the stage grows 52 px taller.
    resizeStage(390, 428);
    expect(root()).toHaveAttribute("data-zoom", "5");
  });
});

describe("the canvas stage on touch", () => {
  it("a 6 px wiggle on the selected canvas never nudges it (8 px threshold)", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    down(viewport(), [60, 50], 2, "touch");
    fireEvent.pointerMove(viewport(), { clientX: 60 * Z + 6, clientY: 50 * Z, pointerId: 2, pointerType: "touch" });
    fireEvent.pointerUp(viewport(), { clientX: 60 * Z + 6, clientY: 50 * Z, pointerId: 2, pointerType: "touch" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("a finger drag on the selected canvas's body moves it", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    down(viewport(), [60, 50], 2, "touch");
    move([72, 50], 2, "touch");
    up([72, 50], 2, "touch");
    expect(last(spy)[0].area.col).toBe(5);
  });

  it("a tap inside another canvas doesn't switch to it (its chip does)", () => {
    render(
      <Stage
        touch
        initial={[canvas(), canvas({ id: "canvas2", area: { row: 1, col: 25, rows: 3, cols: 6 } })]}
        state={{ activeId: "canvas1", selected: false, activated: true }}
      />,
    );
    down(viewport(), [150, 4], 3, "touch");
    up([150, 4], 3, "touch");
    expect(screen.getByRole("button", { name: "Make canvas1 the active canvas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("two fingers pinching apart zoom in, settling on a whole step", () => {
    render(<Stage initial={[canvas()]} touch />);
    const before = Number(root().dataset.zoom);
    fireEvent.pointerDown(viewport(), { clientX: 100, clientY: 100, pointerId: 11, pointerType: "touch" });
    fireEvent.pointerDown(viewport(), { clientX: 200, clientY: 100, pointerId: 12, pointerType: "touch" });
    fireEvent.pointerMove(viewport(), { clientX: 300, clientY: 100, pointerId: 12, pointerType: "touch" });
    expect(Number(root().dataset.zoom)).toBe(Math.min(8, before * 2));
  });

  it("with Pan, a drag scrolls the stage instead of moving the canvas", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch tool="pan" />);
    down(viewport(), [60, 50], 4, "touch");
    fireEvent.pointerMove(viewport(), { clientX: 60 * Z - 40, clientY: 50 * Z, pointerId: 4, pointerType: "touch" });
    expect(viewport().scrollLeft).toBe(40);
    up([50, 50], 4, "touch");
    expect(spy).not.toHaveBeenCalled();
  });

  it("the zoom pill names the board and its zoom, and zooms in from its menu", async () => {
    const user = userEvent.setup();
    render(<Stage initial={[canvas()]} touch boardName="LED Demo" />);
    const pill = screen.getByRole("button", { name: /^Zoom, \d×$/ });
    const before = Number(root().dataset.zoom);
    expect(pill).toHaveTextContent(`LED Demo · ${before}×`);
    await user.click(pill);
    await user.click(await screen.findByRole("menuitem", { name: "Zoom in" }));
    expect(root()).toHaveAttribute("data-zoom", String(before + 1));
  });
});

describe("the canvas stage: active vs selected (R5) and the Esc ladder", () => {
  const level1 = { activeId: "canvas1", selected: false, activated: true };

  it("↓ at level 1 doesn't move the canvas", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} state={level1} />);
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Enter at level 1 selects the canvas", () => {
    render(<Stage initial={[canvas()]} state={level1} />);
    fireEvent.keyDown(viewport(), { key: "Enter" });
    expect(root()).toHaveAttribute("data-selected");
  });

  it("↓ on a selected canvas moves it a cell", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    expect(last(spy)[0].area.row).toBe(5);
  });

  it("Alt+→ on a selected canvas widens it a cell", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    fireEvent.keyDown(viewport(), { key: "ArrowRight", altKey: true });
    expect(last(spy)[0].area.cols).toBe(21);
  });

  it("Esc deselects first; the canvas stays active", () => {
    render(<Stage initial={[canvas()]} />);
    fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(root()).not.toHaveAttribute("data-selected");
    expect(root()).toHaveAttribute("data-activated");
  });

  it("a second Esc deactivates: the stage shows the true board", () => {
    render(<Stage initial={[canvas()]} />);
    fireEvent.keyDown(viewport(), { key: "Escape" });
    fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(root()).not.toHaveAttribute("data-activated");
    expect(document.querySelector('[data-slot="canvas-stage-active"]')).toBeNull();
  });

  it("a third Esc does nothing and focus stays on the stage", () => {
    render(<Stage initial={[canvas()]} />);
    viewport().focus();
    for (let i = 0; i < 3; i++) fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(document.activeElement).toBe(viewport());
  });

  it("names the level-1 item for a screen reader once it settles", async () => {
    render(<Stage initial={[canvas()]} state={level1} />);
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    await waitFor(() =>
      expect(document.querySelector('[data-slot="canvas-stage-announce"]')).toHaveTextContent(
        "canvas1, canvas, row 4, column 3, 7 rows by 20 columns",
      ),
    );
  });

  it("describes how to work it from the keyboard", () => {
    render(<Stage initial={[canvas()]} />);
    const hint = document.getElementById(viewport().getAttribute("aria-describedby")!);
    expect(hint).toHaveTextContent(/Enter selects one/);
  });

  it("+ zooms in a whole step with the stage focused", () => {
    render(<Stage initial={[canvas()]} />);
    fireEvent.keyDown(viewport(), { key: "+" });
    expect(root()).toHaveAttribute("data-zoom", "5");
  });

  it("0 returns to Fit", () => {
    render(<Stage initial={[canvas()]} />);
    fireEvent.keyDown(viewport(), { key: "+" });
    fireEvent.keyDown(viewport(), { key: "0" });
    expect(root()).toHaveAttribute("data-zoom", "4");
  });

  it("Ctrl/⌘ + − stay the browser's", () => {
    render(<Stage initial={[canvas()]} />);
    expect(fireEvent.keyDown(viewport(), { key: "-", ctrlKey: true })).toBe(true);
    expect(root()).toHaveAttribute("data-zoom", "4");
  });
});

describe("the canvas stage draws the board's canvases", () => {
  it("the active canvas in the brand colour", () => {
    render(<Stage initial={[canvas()]} />);
    expect(document.querySelector('[data-slot="canvas-stage-active"]')).toHaveClass("border-primary");
  });

  it("another canvas as a dashed outline with its chip", () => {
    render(<Stage initial={[canvas(), canvas({ id: "canvas2", area: { row: 1, col: 25, rows: 3, cols: 6 } })]} />);
    expect(document.querySelector('[data-stage-outline="canvas2"]')).toHaveClass("border-dashed");
    expect(screen.getByRole("button", { name: "Make canvas2 the active canvas" })).toBeInTheDocument();
  });

  it("a click on another canvas's outline makes it active (desktop)", () => {
    render(<Stage initial={[canvas(), canvas({ id: "canvas2", area: { row: 1, col: 25, rows: 3, cols: 6 } })]} />);
    down(viewport(), [150, 4], 3);
    up([150, 4], 3);
    expect(screen.getByRole("button", { name: "Make canvas2 the active canvas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("the selected canvas's own chip never deselects it", async () => {
    render(<Stage initial={[canvas()]} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Make canvas1 the active canvas" }));
    expect(root()).toHaveAttribute("data-selected");
  });

  it("a click on the page's text says text is edited in Text", () => {
    render(<Stage initial={[canvas()]} />);
    down(viewport(), [2, 2], 4);
    up([2, 2], 4);
    expect(screen.getByRole("status")).toHaveTextContent("Text is edited in Text");
  });

  it("the text hint's Edit in Text goes to Text", async () => {
    const onEditText = vi.fn();
    render(<Stage initial={[canvas()]} onEditText={onEditText} />);
    down(viewport(), [2, 2], 4);
    up([2, 2], 4);
    await userEvent.setup().click(within(screen.getByRole("status")).getByRole("button", { name: "Edit in Text" }));
    expect(onEditText).toHaveBeenCalled();
  });
});

describe("canvas kinds (M11)", () => {
  it("a source canvas's area still moves on the stage", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas({ source: "{{weather.icon}}", content: null })]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16]);
    expect(last(spy)[0].area.row).toBe(3);
  });

  it("the panel says a variable draws a source canvas", () => {
    render(<Stage initial={[canvas({ source: "{{weather.icon}}", content: null })]} withPanel />);
    expect(screen.getByTestId("canvas-from-source")).toHaveTextContent("This canvas is drawn by a variable");
    expect(within(screen.getByTestId("canvas-from-source")).getByText("{{weather.icon}}")).toBeInTheDocument();
  });

  const mismatched = () => canvas({ content: { size: [32, 32], pixels: ["aa"] } });

  it("a size mismatch draws its fitted art dashed and says so", () => {
    render(<Stage initial={[mismatched()]} withPanel />);
    expect(screen.getByTestId("canvas-size-mismatch")).toHaveTextContent(
      "This art is 32 × 32 pixels, fitted into a 119 × 55 canvas.",
    );
    expect(document.querySelector('[data-slot="canvas-stage-fitted"]')).not.toBeNull();
  });

  it("Match the canvas size shows its 1:1 ghost before anything changes", async () => {
    const spy = vi.fn();
    render(<Stage initial={[mismatched()]} spy={spy} withPanel />);
    expect(document.querySelector('[data-slot="canvas-stage-match-ghost"]')).toBeNull();
    await userEvent
      .setup()
      .click(within(screen.getByTestId("canvas-size-mismatch")).getByRole("button", { name: "Match the canvas size" }));
    expect(spy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="canvas-stage-match-ghost"]')).toHaveTextContent(
      "After matching: drawn 1:1 at 32 × 32",
    );
  });

  it("Match is one undo step", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Stage initial={[mismatched()]} spy={spy} withPanel />);
    const card = screen.getByTestId("canvas-size-mismatch");
    await user.click(within(card).getByRole("button", { name: "Match the canvas size" }));
    await user.click(within(card).getByRole("button", { name: "Match" }));
    expect(last(spy)[0].content!.size).toEqual([119, 55]);
    expect(spy).toHaveBeenCalledTimes(1);
    await user.click(undoButton());
    expect(last(spy)[0].content!.size).toEqual([32, 32]);
  });

  it("after Match, focus goes to the Canvas section, never <body> (must-fix 6)", async () => {
    const user = userEvent.setup();
    render(<Stage initial={[mismatched()]} withPanel />);
    const card = screen.getByTestId("canvas-size-mismatch");
    await user.click(within(card).getByRole("button", { name: "Match the canvas size" }));
    await user.click(within(card).getByRole("button", { name: "Match" }));
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-slot="canvas-settings"]')));
  });

  it("an edge drag on a mismatched canvas moves its area and leaves its art alone (must-fix 4)", () => {
    const spy = vi.fn();
    render(<Stage initial={[mismatched()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 40]);
    const [next] = last(spy);
    expect(next.area.row).toBe(6);
    expect(next.content!.pixels).toEqual(["aa"]);
  });
});

describe("the phone's empty stage (4.20)", () => {
  function Empty({ onAdd = vi.fn() }: { onAdd?: () => void }) {
    return (
      <CanvasStage
        board={BOARD}
        canvases={[]}
        state={{ activeId: null, selected: false, activated: true }}
        onStateChange={vi.fn()}
        onCanvasesChange={vi.fn()}
        renderBoard={(zoom) => <div data-testid="board" data-zoom={zoom} />}
        templateLines={LINES}
        onEditText={vi.fn()}
        touch
        tool="select"
        onToolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        canUndo
        canRedo={false}
        overlayEnd={<button type="button">Undo</button>}
        emptyState={<CanvasEmptyState onAdd={onAdd} />}
        initialSize={{ width: 390, height: 376 }}
      />
    );
  }

  it("draws the board at the touch minimum, 3×, not 1×", () => {
    render(<Empty />);
    expect(screen.getByTestId("board")).toHaveAttribute("data-zoom", "3");
  });

  it("shows the hint and Add canvas", async () => {
    const onAdd = vi.fn();
    render(<Empty onAdd={onAdd} />);
    expect(screen.getByText("No canvas yet. Add one to draw on the board.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Add canvas" }));
    expect(onAdd).toHaveBeenCalled();
  });

  it("keeps the stage's overlays above it, so Undo stays reachable (must-fix 1)", () => {
    render(<Empty />);
    const empty = document.querySelector('[data-slot="canvas-stage-empty"]')!;
    const undo = screen.getByRole("button", { name: "Undo" });
    // The overlays come after the empty state and sit on a higher layer; the empty state
    // covers only the stage's foot, and lets taps through outside its card.
    expect(empty.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(undo.parentElement).toHaveClass("z-10");
    expect(empty.parentElement).toHaveClass("pointer-events-none", "bottom-0");
    expect(empty.parentElement).not.toHaveClass("inset-0");
  });
});

describe("the phone's canvas menu (4.20)", () => {
  function Menu({ spy }: { spy: (c: Canvas[]) => void }) {
    return (
      <CanvasesHistoryHost initial={[canvas(), canvas({ id: "canvas2" })]} spy={spy}>
        {(hosted) => (
          <>
            <CanvasMenuPill
              canvases={hosted.canvases}
              activeId={hosted.canvases[0]?.id ?? null}
              onActivate={vi.fn()}
              onAdd={vi.fn()}
              onRename={(id, next) =>
                hosted.onChange(hosted.canvases.map((c) => (c.id === id ? { ...c, id: next } : c)))
              }
              onDelete={(id) => hosted.onChange(hosted.canvases.filter((c) => c.id !== id))}
            />
            <button type="button" onClick={hosted.onUndo}>
              Undo
            </button>
          </>
        )}
      </CanvasesHistoryHost>
    );
  }

  it("Rename… renames the canvas from the name typed", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Menu spy={spy} />);
    await user.click(screen.getByRole("button", { name: /^Canvas canvas1/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Weather art");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(last(spy).map((c) => c.id)).toEqual(["weather-art", "canvas2"]);
  });

  it("Delete canvas deletes it", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Menu spy={spy} />);
    await user.click(screen.getByRole("button", { name: /^Canvas canvas1/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete canvas" }));
    expect(last(spy).map((c) => c.id)).toEqual(["canvas2"]);
  });

  it("a deleted canvas comes back with Undo", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Menu spy={spy} />);
    await user.click(screen.getByRole("button", { name: /^Canvas canvas1/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete canvas" }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(last(spy).map((c) => c.id)).toEqual(["canvas1", "canvas2"]);
  });
});
