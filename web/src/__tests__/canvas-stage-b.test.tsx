// Canvas stage B (spec rev 3 "Tools and modes", "Rendering contract" M7,
// "Keyboard and screen reader"; Figma 3.11, 3.12, 5.11): Rectangle, Ellipse
// and Line draw by dragging on the live board, in whole content pixels; a
// click places the kind's default; Text places where it is clicked. A placed
// shape is one undo step, selected, and the tool goes back to Select.
import { act, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasStage, type StageState, type StageTool } from "@/components/canvas-editor/canvas-stage";
import type { Canvas, CanvasShape } from "@/lib/api";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

/** LED Demo: 32 × 13 cells of 5×7. Fit is 4× on a 916 × 560 stage. */
const BOARD = { width: 192, height: 104, font: "5x7" as const };
const Z = 4;
/** canvas1 at Row 4, Column 3: content pixel (x, y) is panel (12 + x, 24 + y); 119 × 55 content pixels. */
const at = (x: number, y: number): [number, number] => [12 + x + 0.5, 24 + y + 0.5];

const BAR: CanvasShape = { type: "rect", x: 2, y: 44, w: 100, h: 8, fill: "#ffffff" };

function canvas(shapes: CanvasShape[], patch: Partial<Canvas> = {}): Canvas {
  return {
    id: "canvas1",
    area: { row: 4, col: 3, rows: 7, cols: 20 },
    bleed: [],
    scale: 1,
    text: "hide",
    content: { shapes },
    ...patch,
  };
}

const LEVEL1: StageState = { activeId: "canvas1", selected: false, activated: true };

function Stage({
  initial,
  spy,
  tool: startTool = "select",
  touch = false,
  onTool,
  onState,
  onPlaceText,
  editingTextIndex = null,
  state: startState = LEVEL1,
  starts,
}: {
  initial: Canvas[];
  spy?: (c: Canvas[]) => void;
  tool?: StageTool;
  touch?: boolean;
  onTool?: (tool: StageTool) => void;
  onState?: (s: StageState) => void;
  onPlaceText?: (id: string, at: { x: number; y: number }, color: string) => void;
  editingTextIndex?: number | null;
  state?: StageState;
  starts?: React.ReactNode;
}) {
  const [state, setState] = useState<StageState>(startState);
  const [tool, setTool] = useState<StageTool>(startTool);
  return (
    <CanvasesHistoryHost initial={initial} spy={spy}>
      {(hosted) => (
        <>
          <CanvasStage
            board={BOARD}
            canvases={hosted.canvases}
            state={state}
            onStateChange={(next) => {
              onState?.(next);
              setState(next);
            }}
            onCanvasesChange={hosted.onChange}
            renderBoard={(zoom) => <div data-testid="board" data-zoom={zoom} />}
            templateLines={[]}
            onEditText={vi.fn()}
            touch={touch}
            tool={tool}
            onToolChange={(next) => {
              onTool?.(next);
              setTool(next);
            }}
            onUndo={hosted.onUndo}
            onRedo={hosted.onRedo}
            canUndo={hosted.canUndo}
            canRedo={hosted.canRedo}
            initialSize={{ width: 916, height: 560 }}
            onPlaceText={onPlaceText}
            editingTextIndex={editingTextIndex}
            emptyCanvasStarts={starts}
          />
          <button type="button" data-testid="host-undo" onClick={hosted.onUndo}>
            Host undo
          </button>
        </>
      )}
    </CanvasesHistoryHost>
  );
}

const root = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage"]')!;
const viewport = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]')!;
const ghost = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-draw-ghost"]');
const readout = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-readout"]');
const tool = (name: string) => document.querySelector<HTMLElement>(`[data-stage-tool="${name}"]`)!;
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as Canvas[];
const shapesOf = (canvases: Canvas[]) => canvases[0].content?.shapes ?? [];
type Pointer = "mouse" | "touch";
const down = (p: [number, number], pointerType: Pointer = "mouse", id = 1, shiftKey = false) =>
  fireEvent.pointerDown(viewport(), {
    clientX: p[0] * Z,
    clientY: p[1] * Z,
    pointerId: id,
    pointerType,
    button: 0,
    shiftKey,
  });
const move = (p: [number, number], pointerType: Pointer = "mouse", id = 1, shiftKey = false) =>
  fireEvent.pointerMove(viewport(), { clientX: p[0] * Z, clientY: p[1] * Z, pointerId: id, pointerType, shiftKey });
const up = (p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerUp(viewport(), { clientX: p[0] * Z, clientY: p[1] * Z, pointerId: id, pointerType });
const drag = (from: [number, number], to: [number, number], pointerType: Pointer = "mouse", shiftKey = false) => {
  down(from, pointerType, 1, shiftKey);
  move(to, pointerType, 1, shiftKey);
  up(to, pointerType);
};

afterEach(() => vi.restoreAllMocks());

describe("drawing by dragging", () => {
  it("Rectangle draws a rectangle over the dragged pixels", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} tool="rect" />);
    drag(at(4, 2), at(15, 7));
    expect(shapesOf(last(spy))[1]).toEqual({ type: "rect", x: 4, y: 2, w: 12, h: 6, fill: "#ff0000" });
  });

  it("Ellipse draws an ellipse in the dragged pixels", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="ellipse" />);
    drag(at(15, 7), at(4, 2));
    expect(shapesOf(last(spy))[0]).toEqual({ type: "ellipse", cx: 10, cy: 5, rx: 6, ry: 3, fill: "#00aaff" });
  });

  it("Line draws a line from the pressed pixel to the released one", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="line" />);
    drag(at(2, 9), at(20, 3));
    expect(shapesOf(last(spy))[0]).toEqual({
      type: "line",
      x1: 2,
      y1: 9,
      x2: 20,
      y2: 3,
      width: 1,
      stroke: "#ffffff",
    });
  });

  it("Shift on the drag draws a square", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" />);
    drag(at(4, 2), at(15, 7), "mouse", true);
    expect(shapesOf(last(spy))[0]).toMatchObject({ w: 12, h: 12 });
  });

  it("a drag that runs past the canvas's edge keeps its far corner (clipped, not cut)", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" />);
    drag(at(110, 50), at(125, 60));
    expect(shapesOf(last(spy))[0]).toMatchObject({ x: 110, y: 50, w: 16, h: 11 });
  });

  it("a draw is one undo step", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas([BAR])]} spy={spy} tool="rect" />);
    down(at(4, 2));
    move(at(8, 4));
    move(at(15, 7));
    up(at(15, 7));
    fireEvent.click(getByTestId("host-undo"));
    expect(shapesOf(last(spy))).toEqual([BAR]);
  });

  it("selects the shape it drew", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} onState={onState} tool="rect" />);
    drag(at(4, 2), at(15, 7));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 1, selected: false }));
  });

  it("goes back to Select after a draw", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas([])]} onTool={onTool} tool="rect" />);
    drag(at(4, 2), at(15, 7));
    expect(onTool).toHaveBeenLastCalledWith("select");
  });

  it("keeps focus on the stage after a draw", () => {
    render(<Stage initial={[canvas([])]} tool="rect" />);
    drag(at(4, 2), at(15, 7));
    expect(document.activeElement).toBe(viewport());
  });

  it("draws its ghost while the drag runs, before anything is stored", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="ellipse" />);
    down(at(4, 2));
    move(at(15, 7));
    expect(ghost()).toHaveAttribute("data-kind", "ellipse");
    expect(spy).not.toHaveBeenCalled();
  });

  it("reads the drawn shape's place and size while the drag runs", () => {
    render(<Stage initial={[canvas([])]} tool="rect" />);
    down(at(4, 2));
    move(at(15, 7));
    expect(readout()).toHaveTextContent("Rectangle · x 4 y 2 · 12 × 6");
  });

  it("Esc during a draw leaves no shape", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} tool="rect" />);
    down(at(4, 2));
    move(at(15, 7));
    fireEvent.keyDown(viewport(), { key: "Escape" });
    up(at(15, 7));
    expect(spy).not.toHaveBeenCalled();
  });

  it("a press on the active canvas's chip draws there when a tool is armed", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" />);
    const chip = document.querySelector<HTMLElement>('[data-stage-chip="canvas1"]')!;
    fireEvent.pointerDown(chip, {
      clientX: at(1, 1)[0] * Z,
      clientY: at(1, 1)[1] * Z,
      pointerId: 1,
      pointerType: "touch",
      button: 0,
    });
    up(at(1, 1), "touch");
    expect(shapesOf(last(spy))[0]).toMatchObject({ type: "rect", x: 1, y: 1 });
  });

  it("Esc during a draw keeps focus on the stage", () => {
    render(<Stage initial={[canvas([BAR])]} tool="rect" />);
    act(() => viewport().focus());
    down(at(4, 2));
    move(at(15, 7));
    fireEvent.keyDown(viewport(), { key: "Escape" });
    up(at(15, 7));
    expect(document.activeElement).toBe(viewport());
  });

  it("a press outside the active canvas does not draw", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} tool="rect" />);
    drag([2.5, 2.5], [8.5, 8.5]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("never changes the zoom to draw", () => {
    render(<Stage initial={[canvas([])]} tool="rect" />);
    const before = root().dataset.zoom;
    drag(at(4, 2), at(15, 7));
    expect(root().dataset.zoom).toBe(before);
  });
});

describe("a click without a drag", () => {
  it("places a 10 × 6 rectangle at the pixel", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" />);
    down(at(7, 3));
    up(at(7, 3));
    expect(shapesOf(last(spy))[0]).toEqual({ type: "rect", x: 7, y: 3, w: 10, h: 6, fill: "#ff0000" });
  });

  it("announces where the shape landed", async () => {
    vi.useFakeTimers();
    render(<Stage initial={[canvas([])]} tool="rect" />);
    down(at(7, 3));
    up(at(7, 3));
    await act(async () => vi.advanceTimersByTime(500));
    expect(document.querySelector('[data-slot="canvas-stage-announce"]')).toHaveTextContent(
      "Rectangle added at x 7, y 3, 10 by 6",
    );
    vi.useRealTimers();
  });
});

describe("drawing by touch", () => {
  // The touch threshold is 8 screen pixels (4 screen pixels a content pixel here).
  const nudge = (p: [number, number], px: number): [number, number] => [p[0] + px / Z, p[1]];

  it("a touch move of 9 px draws (past the 8 px threshold)", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" touch />);
    drag(at(4, 2), nudge(at(4, 2), 9), "touch");
    // 9 screen pixels is 2.25 content pixels: pixels 4–6.
    expect(shapesOf(last(spy))[0]).toMatchObject({ x: 4, y: 2, w: 3, h: 1 });
  });

  it("a touch move of 7 px is still a tap: it places the default", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" touch />);
    drag(at(4, 2), nudge(at(4, 2), 7), "touch");
    expect(shapesOf(last(spy))[0]).toMatchObject({ x: 4, y: 2, w: 10, h: 6 });
  });

  it("a mouse move of 4 px draws (past the 3 px threshold)", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" />);
    drag(at(4, 2), nudge(at(4, 2), 4));
    expect(shapesOf(last(spy))[0]).toMatchObject({ w: 2, h: 1 });
  });

  it("a tap under the threshold places a line's default", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="line" touch />);
    down(at(7, 3), "touch");
    // 1.5 content pixels at 4× is 6 screen pixels: still a tap.
    move([12 + 8.5 + 0.5 - 0.0, 24 + 3.5], "touch");
    up([12 + 8.5, 24 + 3.5], "touch");
    expect(shapesOf(last(spy))[0]).toMatchObject({ type: "line", x1: 7, y1: 3, x2: 16, y2: 3 });
  });

  it("a pinch during a draw cancels it", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="rect" touch />);
    down(at(4, 2), "touch", 1);
    move(at(15, 7), "touch", 1);
    down(at(40, 30), "touch", 2);
    // The second finger lifts first: the first one's release must not finish the draw.
    up(at(40, 30), "touch", 2);
    up(at(15, 7), "touch", 1);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the tools from the keyboard", () => {
  it("R with the stage focused arms Rectangle", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas([])]} onTool={onTool} />);
    fireEvent.keyDown(viewport(), { key: "r" });
    expect(onTool).toHaveBeenLastCalledWith("rect");
  });

  it("T with the toolbar focused arms Text", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas([])]} onTool={onTool} />);
    fireEvent.keyDown(tool("select"), { key: "t" });
    expect(onTool).toHaveBeenLastCalledWith("text");
  });

  it("Enter with Ellipse armed places the default at the canvas's middle", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([])]} spy={spy} tool="ellipse" />);
    fireEvent.keyDown(viewport(), { key: "Enter" });
    // The middle of 119 × 55 is pixel (59, 27): the ellipse's 10 × 6 box starts there.
    expect(shapesOf(last(spy))[0]).toEqual({ type: "ellipse", cx: 64, cy: 30, rx: 5, ry: 3, fill: "#00aaff" });
  });

  it("Esc with a tool armed goes back to Select", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas([])]} onTool={onTool} tool="line" />);
    fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(onTool).toHaveBeenLastCalledWith("select");
  });
});

describe("the toolbar", () => {
  it("offers Select · Rectangle · Ellipse · Line · Text, C's paint tools, then Pan, in that order", () => {
    render(<Stage initial={[canvas([])]} />);
    const tools = [...document.querySelectorAll<HTMLElement>("[data-stage-tool]")].map((el) => el.dataset.stageTool);
    expect(tools).toEqual(["select", "rect", "ellipse", "line", "text", "brush", "eraser", "fill", "picker", "pan"]);
  });

  it("can't arm a draw tool on a canvas a variable draws", () => {
    render(<Stage initial={[canvas([], { source: "{{art.frame}}" })]} />);
    expect(tool("rect")).toBeDisabled();
  });

  it("puts an armed tool back to Select when the canvas can't take shapes", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas([], { source: "{{art.frame}}" })]} onTool={onTool} tool="rect" />);
    expect(onTool).toHaveBeenLastCalledWith("select");
  });
});

describe("an empty canvas's quick starts on the stage (3.16)", () => {
  const starts = () => document.querySelector('[data-slot="canvas-stage-empty-starts"]');
  it("shows them on an empty canvas", () => {
    render(<Stage initial={[canvas([])]} starts={<button type="button">Rectangle</button>} />);
    expect(starts()).not.toBeNull();
  });
  it("sit under the canvas, not over it (a click on the canvas still selects it)", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([])]} onState={onState} starts={<button type="button">Rectangle</button>} />);
    const el = starts() as HTMLElement;
    // canvas1's panel rect is y 24–79 (×4: 96–316): the starts begin under it.
    expect(parseFloat(el.style.top)).toBeGreaterThanOrEqual(316);
  });

  it("hides them once the canvas has a shape", () => {
    render(<Stage initial={[canvas([BAR])]} starts={<button type="button">Rectangle</button>} />);
    expect(starts()).toBeNull();
  });
  it("hides them once a tool is armed (the next click places)", () => {
    render(<Stage initial={[canvas([])]} tool="rect" starts={<button type="button">Rectangle</button>} />);
    expect(starts()).toBeNull();
  });
});

describe("Text", () => {
  it("a click places text at the pixel, in white before any colour was used", () => {
    const onPlaceText = vi.fn();
    render(<Stage initial={[canvas([])]} tool="text" onPlaceText={onPlaceText} />);
    down(at(9, 4));
    up(at(9, 4));
    expect(onPlaceText).toHaveBeenCalledWith("canvas1", { x: 9, y: 4 }, "#ffffff");
  });

  it("shows the caret after the typed text's last glyph", () => {
    const text: CanvasShape = { type: "text", x: 4, y: 2, text: "ABC", color: "#ffffff" };
    render(<Stage initial={[canvas([text])]} editingTextIndex={0} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    const caret = document.querySelector<HTMLElement>('[data-slot="canvas-stage-caret"]')!;
    // Content x 4 + 17 = 21, panel 12 + 21 = 33, 4× = 132; y panel 24 + 2 = 26, 4× = 104.
    expect([caret.style.left, caret.style.top]).toEqual(["132px", "104px"]);
  });
});

// Lesson 2 (FABLE-2706): the keyboard opening and the variable search shrink the phone's
// stage (4.13: 272, 4.14: 160); its zoom stays, only its scroll follows the caret.
describe("the zoom while the keyboard takes the stage's height", () => {
  const observers: ResizeObserverCallback[] = [];
  const resize = (width: number, height: number) =>
    act(() => {
      for (const callback of observers)
        callback([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
    });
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

  const TEXT: CanvasShape = { type: "text", x: 1, y: 1, text: "HI", color: "#ffffff" };
  // A small canvas: here the rule's zoom depends on the stage's height (8× at 376, 5× at 160).
  const small = () => canvas([TEXT], { area: { row: 4, col: 3, rows: 2, cols: 3 } });

  it("stays as the keyboard comes up (376 → 272)", () => {
    render(<Stage initial={[small()]} touch editingTextIndex={0} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    resize(390, 376);
    const before = root().dataset.zoom;
    resize(390, 272);
    expect(root().dataset.zoom).toBe(before);
  });

  it("stays over the variable search (376 → 160)", () => {
    render(<Stage initial={[small()]} touch editingTextIndex={0} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    resize(390, 376);
    const before = root().dataset.zoom;
    resize(390, 160);
    expect(root().dataset.zoom).toBe(before);
  });

  it("stays as the keyboard goes down (160 → 376)", () => {
    render(<Stage initial={[small()]} touch editingTextIndex={0} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    resize(390, 160);
    const before = root().dataset.zoom;
    resize(390, 376);
    expect(root().dataset.zoom).toBe(before);
  });
});
