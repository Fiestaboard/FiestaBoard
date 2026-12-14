// Canvas stage A1 (spec rev 3; Figma 3.11, 3.14, 3.17, 4.17, 4.20, 5.11): the
// live board is where a canvas is placed. A canvas is active (bright, its chip)
// or selected (handles); it moves and resizes in whole cells; a top or left
// edge drag keeps the content where it is on the board, cuts the painted strip
// a shrink removes, and is one undo step in the page's one history.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasStage, type StageState } from "@/components/canvas-editor/canvas-stage";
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
      pixels: ["aa..", "....", ".a.."],
    },
    ...over,
  };
}

function Stage({
  initial,
  spy,
  state: initialState = { activeId: "canvas1", selected: true, activated: true },
  withPanel = false,
}: {
  initial: Canvas[];
  spy?: (c: Canvas[]) => void;
  state?: StageState;
  withPanel?: boolean;
}) {
  const [state, setState] = useState<StageState>(initialState);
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
              onEditText={vi.fn()}
              touch={false}
              tool="select"
              onToolChange={vi.fn()}
              onUndo={hosted.onUndo}
              onRedo={hosted.onRedo}
              canUndo={hosted.canUndo}
              canRedo={hosted.canRedo}
              matchGhostId={matchPending}
              initialSize={{ width: 916, height: 560 }}
            />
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

const layer = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-board"]')!;
const handle = (edge: string) => document.querySelector<HTMLElement>(`[data-stage-handle="${edge}"]`)!;
const readout = () => document.querySelector('[data-slot="canvas-stage-readout"]')?.textContent ?? "";
/** A drag from a handle, in panel pixels (the board's box is at 0, 0 in jsdom). */
function dragHandle(edge: string, from: [number, number], to: [number, number], release = true) {
  fireEvent.pointerDown(handle(edge), {
    clientX: from[0] * Z,
    clientY: from[1] * Z,
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
  });
  fireEvent.pointerMove(layer(), { clientX: to[0] * Z, clientY: to[1] * Z, pointerId: 1, pointerType: "mouse" });
  if (release)
    fireEvent.pointerUp(layer(), { clientX: to[0] * Z, clientY: to[1] * Z, pointerId: 1, pointerType: "mouse" });
}
const undoButton = () =>
  within(screen.getByRole("toolbar", { name: "Canvas stage tools" })).getByRole("button", { name: "Undo" });

describe("the canvas stage: a top or left edge keeps the content on the board (R4)", () => {
  it("a top edge up one row shifts literal y by 8 and pixel rows by 8, leaves a bound y, and is one step", async () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 16], false);
    expect(readout()).toBe("Row 3, Column 3 · 8 rows × 20 columns (was Row 4, 7 rows)");
    fireEvent.pointerUp(layer(), { clientX: 70 * Z, clientY: 16 * Z, pointerId: 1, pointerType: "mouse" });

    expect(spy).toHaveBeenCalledTimes(1);
    const [next] = spy.mock.calls.at(-1)![0] as Canvas[];
    expect(next.area).toEqual({ row: 3, col: 3, rows: 8, cols: 20 });
    expect(next.content!.shapes![0]).toMatchObject({ x: 2, y: 11 });
    expect(next.content!.shapes![1]).toMatchObject({ y: "{{row}}" });
    expect(next.content!.pixels!.slice(8)).toEqual(["aa..", "....", ".a.."]);

    await userEvent.setup().click(undoButton());
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].area).toEqual({ row: 4, col: 3, rows: 7, cols: 20 });
  });

  it("a top shrink says what it cuts before release, cuts it, and Undo brings it back", async () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    dragHandle("n", [70, 24], [70, 32], false);
    expect(readout()).toContain("cuts 3 painted pixels");
    fireEvent.pointerUp(layer(), { clientX: 70 * Z, clientY: 32 * Z, pointerId: 1, pointerType: "mouse" });
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].content!.pixels).toEqual([]);

    await userEvent.setup().click(undoButton());
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].content!.pixels).toEqual(["aa..", "....", ".a.."]);
  });

  it("a bottom shrink keeps every painted row", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    // The bottom edge (y 24 + 55) up five rows.
    dragHandle("s", [70, 79], [70, 39]);
    const [next] = spy.mock.calls.at(-1)![0] as Canvas[];
    expect(next.area).toEqual({ row: 4, col: 3, rows: 2, cols: 20 });
    expect(next.content!.pixels).toEqual(["aa..", "....", ".a.."]);
  });

  it("at scale 3 a one-row top drag says the content moved by 1 pixel", () => {
    render(<Stage initial={[canvas({ scale: 3, content: { shapes: [{ type: "rect", x: 2, y: 3, w: 4, h: 4 }] } })]} />);
    dragHandle("n", [70, 24], [70, 16], false);
    expect(readout()).toContain("content moved by 1 pixel");
    expect(readout()).toContain("3× scale");
  });

  it("a drag inside the selected canvas moves it with its content, in whole cells", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    fireEvent.pointerDown(layer(), { clientX: 60 * Z, clientY: 50 * Z, pointerId: 2, pointerType: "mouse", button: 0 });
    fireEvent.pointerMove(layer(), { clientX: 72 * Z, clientY: 42 * Z, pointerId: 2, pointerType: "mouse" });
    fireEvent.pointerUp(layer(), { clientX: 72 * Z, clientY: 42 * Z, pointerId: 2, pointerType: "mouse" });
    const [next] = spy.mock.calls.at(-1)![0] as Canvas[];
    expect(next.area).toEqual({ row: 3, col: 5, rows: 7, cols: 20 });
    expect(next.content!.shapes![0]).toMatchObject({ x: 2, y: 3 });
  });
});

describe("the canvas stage: active vs selected (R5) and the Esc ladder", () => {
  it("↓ at level 1 doesn't move the canvas; Enter selects it; then ↓ moves it a cell", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} state={{ activeId: "canvas1", selected: false, activated: true }} />);
    const stage = screen.getByRole("application", { name: "Canvas stage" });
    stage.focus();
    fireEvent.keyDown(stage, { key: "ArrowDown" });
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(stage, { key: "Enter" });
    expect(document.querySelector('[data-slot="canvas-stage"]')).toHaveAttribute("data-selected");
    fireEvent.keyDown(stage, { key: "ArrowDown" });
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].area.row).toBe(5);
    fireEvent.keyDown(stage, { key: "ArrowRight", altKey: true });
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].area.cols).toBe(21);
  });

  it("Esc deselects, then deactivates (the true board), then does nothing; focus stays on the stage", () => {
    render(<Stage initial={[canvas()]} />);
    const stage = screen.getByRole("application", { name: "Canvas stage" });
    const root = document.querySelector('[data-slot="canvas-stage"]')!;
    stage.focus();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(root).not.toHaveAttribute("data-selected");
    expect(root).toHaveAttribute("data-activated");
    expect(document.querySelector('[data-slot="canvas-stage-active"]')).not.toBeNull();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(root).not.toHaveAttribute("data-activated");
    expect(document.querySelector('[data-slot="canvas-stage-active"]')).toBeNull();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(document.activeElement).toBe(stage);
  });

  it("names the level-1 item for a screen reader once it settles", async () => {
    render(<Stage initial={[canvas()]} state={{ activeId: "canvas1", selected: false, activated: true }} />);
    const stage = screen.getByRole("application", { name: "Canvas stage" });
    stage.focus();
    fireEvent.keyDown(stage, { key: "ArrowDown" });
    await waitFor(() =>
      expect(document.querySelector('[data-slot="canvas-stage-announce"]')).toHaveTextContent(
        "canvas1, canvas, row 4, column 3, 7 rows by 20 columns",
      ),
    );
  });

  it("+, − and 0 zoom in whole steps with the stage focused; Ctrl/⌘ ones stay the browser's", () => {
    render(<Stage initial={[canvas()]} />);
    const stage = screen.getByRole("application", { name: "Canvas stage" });
    const root = document.querySelector('[data-slot="canvas-stage"]')!;
    expect(root).toHaveAttribute("data-zoom", "4");
    fireEvent.keyDown(stage, { key: "+" });
    expect(root).toHaveAttribute("data-zoom", "5");
    expect(fireEvent.keyDown(stage, { key: "-", ctrlKey: true })).toBe(true);
    expect(root).toHaveAttribute("data-zoom", "5");
    fireEvent.keyDown(stage, { key: "0" });
    expect(root).toHaveAttribute("data-zoom", "4");
  });
});

describe("the canvas stage draws the board's canvases", () => {
  it("the active canvas in the brand colour with its chip; another as a dashed outline", () => {
    render(<Stage initial={[canvas(), canvas({ id: "canvas2", area: { row: 1, col: 25, rows: 3, cols: 6 } })]} />);
    expect(document.querySelector('[data-slot="canvas-stage-active"]')).toHaveClass("border-primary");
    expect(document.querySelector('[data-stage-outline="canvas2"]')).toHaveClass("border-dashed");
    expect(screen.getByRole("button", { name: "Make canvas2 the active canvas" })).toBeInTheDocument();
  });

  it("a click on another canvas's outline makes it active (desktop)", () => {
    render(<Stage initial={[canvas(), canvas({ id: "canvas2", area: { row: 1, col: 25, rows: 3, cols: 6 } })]} />);
    // canvas2 starts at panel (144, 0).
    fireEvent.pointerDown(layer(), { clientX: 150 * Z, clientY: 4 * Z, pointerId: 3, pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(layer(), { clientX: 150 * Z, clientY: 4 * Z, pointerId: 3, pointerType: "mouse" });
    expect(screen.getByRole("button", { name: "Make canvas2 the active canvas" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("a click on the page's text says text is edited in Text", () => {
    render(<Stage initial={[canvas()]} />);
    // "GOOD MORNING" is on row 1, columns 1–12: panel (2, 2) is in its first cell.
    fireEvent.pointerDown(layer(), { clientX: 2 * Z, clientY: 2 * Z, pointerId: 4, pointerType: "mouse", button: 0 });
    fireEvent.pointerUp(layer(), { clientX: 2 * Z, clientY: 2 * Z, pointerId: 4, pointerType: "mouse" });
    const hint = screen.getByRole("status");
    expect(hint).toHaveTextContent("Text is edited in Text");
    expect(within(hint).getByRole("button", { name: "Edit in Text" })).toBeInTheDocument();
  });
});

describe("canvas kinds (M11)", () => {
  it("a source canvas: its area still moves on the stage, and the panel says a variable draws it", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas({ source: "{{weather.icon}}", content: null })]} spy={spy} withPanel />);
    expect(screen.getByTestId("canvas-from-source")).toHaveTextContent("This canvas is drawn by a variable");
    expect(screen.getByText("{{weather.icon}}")).toBeInTheDocument();
    dragHandle("n", [70, 24], [70, 16]);
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].area.row).toBe(3);
  });

  it("a size mismatch: Match the canvas size shows its result as a ghost first, then is one step", async () => {
    const spy = vi.fn();
    const user = userEvent.setup();
    render(<Stage initial={[canvas({ content: { size: [32, 32], pixels: ["aa"] } })]} spy={spy} withPanel />);
    const card = screen.getByTestId("canvas-size-mismatch");
    expect(card).toHaveTextContent("This art is 32 × 32 pixels, fitted into a 119 × 55 canvas.");
    expect(document.querySelector('[data-slot="canvas-stage-fitted"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="canvas-stage-match-ghost"]')).toBeNull();

    await user.click(within(card).getByRole("button", { name: "Match the canvas size" }));
    expect(spy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="canvas-stage-match-ghost"]')).toHaveTextContent(
      "After matching: drawn 1:1 at 32 × 32",
    );

    await user.click(within(card).getByRole("button", { name: "Match" }));
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].content!.size).toEqual([119, 55]);
    expect(spy).toHaveBeenCalledTimes(1);
    await user.click(undoButton());
    expect((spy.mock.calls.at(-1)![0] as Canvas[])[0].content!.size).toEqual([32, 32]);
  });
});

describe("the phone's canvas controls (4.20)", () => {
  it("with no canvas the stage shows the true board, a hint and a 44 px Add canvas", async () => {
    const onAdd = vi.fn();
    render(
      <CanvasStage
        board={BOARD}
        canvases={[]}
        state={{ activeId: null, selected: false, activated: true }}
        onStateChange={vi.fn()}
        onCanvasesChange={vi.fn()}
        renderBoard={() => <div data-testid="board" />}
        templateLines={LINES}
        onEditText={vi.fn()}
        touch
        tool="select"
        onToolChange={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        canUndo={false}
        canRedo={false}
        emptyState={<CanvasEmptyState onAdd={onAdd} />}
        initialSize={{ width: 390, height: 342 }}
      />,
    );
    expect(screen.getByText("No canvas yet. Add one to draw on the board.")).toBeInTheDocument();
    const add = screen.getByRole("button", { name: "Add canvas" });
    expect(add).toHaveClass("min-h-11");
    await userEvent.setup().click(add);
    expect(onAdd).toHaveBeenCalled();
  });

  it("the canvas menu renames and deletes, and the delete is undoable", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(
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
      </CanvasesHistoryHost>,
    );
    await user.click(screen.getByRole("button", { name: /^Canvas canvas1/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const name = await screen.findByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Weather art");
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect((spy.mock.calls.at(-1)![0] as Canvas[]).map((c) => c.id)).toEqual(["weather-art", "canvas2"]);

    await user.click(screen.getByRole("button", { name: /^Canvas weather-art/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete canvas" }));
    expect((spy.mock.calls.at(-1)![0] as Canvas[]).map((c) => c.id)).toEqual(["canvas2"]);
    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Undo" }));
    });
    expect((spy.mock.calls.at(-1)![0] as Canvas[]).map((c) => c.id)).toEqual(["weather-art", "canvas2"]);
  });
});
