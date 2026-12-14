// Canvas stage A2 (spec rev 3 "Hit-testing", "Touch rules", "Bound values";
// Figma 3.11, 3.15, 4.11, 4.12, 5.11): shapes are selected, moved and resized
// on the live board, in whole content pixels, one undo step a gesture; a drag
// that would change a value a formula gives asks first.
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BoundPrompt } from "@/components/canvas-editor/canvas-bound-prompt";
import { CanvasStage, type StageState } from "@/components/canvas-editor/canvas-stage";
import type { Canvas, CanvasGeometry, CanvasShape, StageShape } from "@/lib/api";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

/** LED Demo: 32 × 13 cells of 5×7. Fit is 4× on a 916 × 560 stage. */
const BOARD = { width: 192, height: 104, font: "5x7" as const };
const Z = 4;
/** canvas1 at Row 4, Column 3: content pixel (x, y) is panel (12 + x, 24 + y). */
const at = (x: number, y: number): [number, number] => [12 + x, 24 + y];

const BAR: CanvasShape = { type: "rect", x: 2, y: 44, w: 100, h: 8, fill: "#ffffff" };
const LABEL: CanvasShape = { type: "text", x: 4, y: 4, text: "HI", color: "#ffffff" };
const BOUND: CanvasShape = { type: "rect", x: 2, y: 30, w: "{{progress.width}}", h: 4, fill: "#00ff00" };

function canvas(shapes: CanvasShape[]): Canvas {
  return {
    id: "canvas1",
    area: { row: 4, col: 3, rows: 7, cols: 20 },
    bleed: [],
    scale: 1,
    text: "hide",
    content: { shapes },
  };
}
const entry = (index: number, box: StageShape["box"], patch: Partial<StageShape> = {}): StageShape => ({
  index,
  instance: null,
  type: "rect",
  values: {},
  box,
  clipped: false,
  filled: true,
  stroked: false,
  skipped: null,
  ...patch,
});
function geometry(shapes: StageShape[]): Record<string, CanvasGeometry> {
  return {
    canvas1: {
      canvas_id: "canvas1",
      bleed: [],
      placement: { x: 12, y: 24, width: 119, height: 55, scale: 1 },
      content_from: "content",
      content_size: [119, 55],
      fit: { x: 0, y: 0, width: 119, height: 55 },
      factor: { x: 1, y: 1 },
      shapes,
    },
  };
}

const LEVEL1: StageState = { activeId: "canvas1", selected: false, activated: true };

function Stage({
  initial,
  spy,
  state: start = LEVEL1,
  touch = false,
  geo,
  onBoundPrompt = vi.fn(),
  onEditShapeText = vi.fn(),
  onState,
}: {
  initial: Canvas[];
  spy?: (c: Canvas[]) => void;
  state?: StageState;
  touch?: boolean;
  geo?: Record<string, CanvasGeometry>;
  onBoundPrompt?: (p: BoundPrompt) => void;
  onEditShapeText?: (index: number) => void;
  onState?: (s: StageState) => void;
}) {
  const [state, setState] = useState<StageState>(start);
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
            tool="select"
            onToolChange={vi.fn()}
            onUndo={hosted.onUndo}
            onRedo={hosted.onRedo}
            canUndo={hosted.canUndo}
            canRedo={hosted.canRedo}
            initialSize={{ width: 916, height: 560 }}
            geometry={geo}
            geometryFresh={!!geo}
            onBoundPrompt={onBoundPrompt}
            onEditShapeText={onEditShapeText}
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
const shapeHandle = (h: string) => document.querySelector<HTMLElement>(`[data-shape-handle="${h}"]`);
const outlines = () => document.querySelectorAll('[data-slot="canvas-stage-shape-outline"]');
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as Canvas[];
type Pointer = "mouse" | "touch";
const down = (target: HTMLElement, p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerDown(target, { clientX: p[0] * Z, clientY: p[1] * Z, pointerId: id, pointerType, button: 0 });
const move = (p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerMove(viewport(), { clientX: p[0] * Z, clientY: p[1] * Z, pointerId: id, pointerType });
const up = (p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerUp(viewport(), { clientX: p[0] * Z, clientY: p[1] * Z, pointerId: id, pointerType });
const click = (p: [number, number], pointerType: Pointer = "mouse") => {
  down(viewport(), p, pointerType);
  up(p, pointerType);
};
const drag = (
  from: [number, number],
  to: [number, number],
  target: HTMLElement = viewport(),
  pointerType: Pointer = "mouse",
) => {
  down(target, from, pointerType);
  move(to, pointerType);
  up(to, pointerType);
};

afterEach(() => vi.restoreAllMocks());

describe("selecting a shape on the stage", () => {
  it("a click on a shape selects it", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} onState={onState} />);
    click(at(50, 48));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 0, selected: false }));
  });

  it("outlines the selected shape", () => {
    render(<Stage initial={[canvas([BAR])]} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(outlines()).toHaveLength(1);
  });

  it("a click on the canvas away from any shape selects the canvas (A1)", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} onState={onState} />);
    click(at(60, 10));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ selected: true, shapeIndex: null }));
  });

  it("a repeat click on the same spot after 300 ms selects the shape below", () => {
    const top: CanvasShape = { type: "rect", x: 40, y: 40, w: 20, h: 10, fill: "#ff0000" };
    const onState = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    render(<Stage initial={[canvas([BAR, top])]} onState={onState} />);
    click(at(50, 48));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 1 }));
    now.mockReturnValue(1_400);
    click(at(50, 48));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 0 }));
  });

  it("a second click on selected text within 300 ms edits its text", () => {
    const onEditShapeText = vi.fn();
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    render(
      <Stage
        initial={[canvas([LABEL])]}
        state={{ ...LEVEL1, shapeIndex: 0 }}
        geo={geometry([entry(0, { x: 4, y: 4, w: 11, h: 7 }, { type: "text" })])}
        onEditShapeText={onEditShapeText}
      />,
    );
    click(at(8, 7));
    click(at(8, 7));
    expect(onEditShapeText).toHaveBeenCalledWith(0);
  });

  it("a second click on text after 300 ms doesn't edit it", () => {
    const onEditShapeText = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(5_000);
    render(
      <Stage
        initial={[canvas([LABEL])]}
        state={{ ...LEVEL1, shapeIndex: 0 }}
        geo={geometry([entry(0, { x: 4, y: 4, w: 11, h: 7 }, { type: "text" })])}
        onEditShapeText={onEditShapeText}
      />,
    );
    click(at(8, 7));
    now.mockReturnValue(5_400);
    click(at(8, 7));
    expect(onEditShapeText).not.toHaveBeenCalled();
  });

  it("selects the stored shape for any foreach copy, and outlines every copy", () => {
    const repeated: CanvasShape = {
      type: "rect",
      x: "{{i * 10}}",
      y: 0,
      w: 6,
      h: 6,
      fill: "#fff",
      foreach: "{{items}}",
    };
    render(
      <Stage
        initial={[canvas([repeated])]}
        geo={geometry([
          entry(0, { x: 0, y: 0, w: 6, h: 6 }, { instance: 0 }),
          entry(0, { x: 10, y: 0, w: 6, h: 6 }, { instance: 1 }),
        ])}
      />,
    );
    click(at(12, 2));
    expect(outlines()).toHaveLength(2);
  });
});

describe("moving and resizing a shape", () => {
  it("a body drag moves it by whole content pixels", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(50, 48), at(56.4, 51));
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 8, y: 47, w: 100, h: 8 });
  });

  it("a body drag is one undo step", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    down(viewport(), at(50, 48));
    move(at(53, 48));
    move(at(56, 48));
    up(at(56, 48));
    expect(spy).toHaveBeenCalledTimes(1);
    fireEvent.click(getByTestId("host-undo"));
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 2, y: 44 });
  });

  it("a press and drag on an unselected shape selects and moves it in one gesture", () => {
    const spy = vi.fn();
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} onState={onState} />);
    drag(at(50, 48), at(60, 48));
    expect(onState).toHaveBeenCalledWith(expect.objectContaining({ shapeIndex: 0 }));
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 12 });
  });

  it("the right handle edits only the width", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(102, 48), at(92, 48), shapeHandle("e")!);
    expect(last(spy)[0].content!.shapes![0]).toEqual({ ...BAR, w: 90 });
  });

  it("the top-left handle edits x, y, w and h", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(2, 44), at(4, 42), shapeHandle("nw")!);
    expect(last(spy)[0].content!.shapes![0]).toEqual({ ...BAR, x: 4, y: 42, w: 98, h: 10 });
  });

  it("Esc during a drag puts the shape back", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    down(viewport(), at(50, 48));
    move(at(60, 48));
    fireEvent.keyDown(viewport(), { key: "Escape" });
    up(at(60, 48));
    expect(spy).not.toHaveBeenCalled();
  });

  it("text has no handles", () => {
    render(
      <Stage
        initial={[canvas([LABEL])]}
        state={{ ...LEVEL1, shapeIndex: 0 }}
        geo={geometry([entry(0, { x: 4, y: 4, w: 11, h: 7 }, { type: "text" })])}
      />,
    );
    expect(document.querySelectorAll("[data-shape-handle]")).toHaveLength(0);
  });

  it("the readout says where the shape is", async () => {
    render(<Stage initial={[canvas([BAR])]} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(document.querySelector('[data-slot="canvas-stage-readout"]')).toHaveTextContent("x 2 y 44 · 100 × 8");
  });

  it("the readout says the old size while a handle is held", () => {
    render(<Stage initial={[canvas([BAR])]} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    down(shapeHandle("e")!, at(102, 48));
    move(at(92, 48));
    expect(document.querySelector('[data-slot="canvas-stage-readout"]')).toHaveTextContent(
      "x 2 y 44 · 90 × 8 (was 100 × 8)",
    );
  });
});

describe("touch", () => {
  it("the body wins on a thin bar: a drag at its edge moves it", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(50, 44.5), at(50, 40.5), viewport(), "touch");
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ y: 40, h: 8 });
  });

  it("a small shape has no handles on touch (4.12)", () => {
    const dot: CanvasShape = { type: "rect", x: 10, y: 10, w: 4, h: 4, fill: "#fff" };
    render(<Stage initial={[canvas([dot])]} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(document.querySelectorAll("[data-shape-handle]")).toHaveLength(0);
  });

  it("a thin shape has handles outside it on touch (4.11)", () => {
    render(<Stage initial={[canvas([BAR])]} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(shapeHandle("e")).not.toBeNull();
  });

  it("a touch of 7 px is a tap, not a drag", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    // 7 screen px is 1.75 content pixels at 4×: it would move 2 if it dragged.
    drag(at(50, 48), at(51.75, 48), viewport(), "touch");
    expect(spy).not.toHaveBeenCalled();
  });

  it("a touch of 9 px drags", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(50, 48), at(52.25, 48), viewport(), "touch");
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 4 });
  });

  it("a tap on a small shape after 300 ms selects the one under it", () => {
    const pip: CanvasShape = { type: "rect", x: 49, y: 46, w: 2, h: 2, fill: "#ff0000" };
    const onState = vi.fn();
    const now = vi.spyOn(Date, "now").mockReturnValue(2_000);
    render(<Stage initial={[canvas([BAR, pip])]} touch onState={onState} />);
    click(at(50, 47), "touch");
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 1 }));
    now.mockReturnValue(2_400);
    click(at(50, 47), "touch");
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 0 }));
  });

  it("a touch handle whose outside spot is off the screen sits inside the shape", () => {
    // 4× on a 916-wide stage: a rect reaching content x 225 ends at screen 12 + 225 → 948,
    // past 916 − 24, so the right handle comes 16 px inside the box (4.11 / 4.19).
    const wide: CanvasShape = { type: "rect", x: 160, y: 10, w: 65, h: 30, fill: "#fff" };
    const c = canvas([wide]);
    c.area = { row: 1, col: 1, rows: 7, cols: 32 };
    render(<Stage initial={[c]} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(shapeHandle("e")).toHaveAttribute("data-placement", "inside");
  });

  it("a touch handle with room outside sits outside the shape", () => {
    const big: CanvasShape = { type: "rect", x: 20, y: 10, w: 40, h: 30, fill: "#fff" };
    render(<Stage initial={[canvas([big])]} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(shapeHandle("e")).toHaveAttribute("data-placement", "outside");
  });

  it("a touch drag of a handle resizes", () => {
    const spy = vi.fn();
    const big: CanvasShape = { type: "rect", x: 20, y: 10, w: 40, h: 30, fill: "#fff" };
    render(<Stage initial={[canvas([big])]} spy={spy} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    const e = shapeHandle("e")!;
    const x = parseFloat(e.style.left) / Z;
    const y = parseFloat(e.style.top) / Z;
    drag([x, y], [x + 5, y], e, "touch");
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 20, w: 45 });
  });

  it("a second finger cancels a shape drag", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} touch state={{ ...LEVEL1, shapeIndex: 0 }} />);
    down(viewport(), at(50, 48), "touch", 1);
    move(at(60, 48), "touch", 1);
    down(viewport(), at(80, 10), "touch", 2);
    up(at(60, 48), "touch", 1);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("zoom stability", () => {
  it("selecting and resizing a shape never changes the zoom", () => {
    render(<Stage initial={[canvas([BAR])]} />);
    const before = root().dataset.zoom;
    click(at(50, 48));
    drag(at(102, 48), at(80, 48), shapeHandle("e")!);
    expect(root().dataset.zoom).toBe(before);
  });
});

describe("bound values", () => {
  const geo = geometry([entry(0, { x: 2, y: 30, w: 62, h: 4 }, { values: { x: 2, y: 30, w: 62, h: 4 } })]);

  it("marks the handle whose field is bound with ƒ", () => {
    render(<Stage initial={[canvas([BOUND])]} geo={geo} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    expect(shapeHandle("e")).toHaveAttribute("data-bound");
    expect(shapeHandle("s")).not.toHaveAttribute("data-bound");
  });

  it("dragging a bound handle asks first and changes nothing", () => {
    const spy = vi.fn();
    const onBoundPrompt = vi.fn();
    render(
      <Stage
        initial={[canvas([BOUND])]}
        geo={geo}
        spy={spy}
        onBoundPrompt={onBoundPrompt}
        state={{ ...LEVEL1, shapeIndex: 0 }}
      />,
    );
    drag(at(64, 32), at(54, 32), shapeHandle("e")!);
    expect(spy).not.toHaveBeenCalled();
    expect(onBoundPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 0,
        fields: ["w"],
        next: expect.objectContaining({ w: 52 }),
        formulas: { w: { expression: "{{progress.width}}", now: 62 } },
      }),
    );
  });

  it("a body drag along the unbound axis doesn't ask", () => {
    const spy = vi.fn();
    const onBoundPrompt = vi.fn();
    render(
      <Stage
        initial={[canvas([BOUND])]}
        geo={geo}
        spy={spy}
        onBoundPrompt={onBoundPrompt}
        state={{ ...LEVEL1, shapeIndex: 0 }}
      />,
    );
    drag(at(20, 32), at(26, 32));
    expect(onBoundPrompt).not.toHaveBeenCalled();
    expect(last(spy)[0].content!.shapes![0]).toEqual({ ...BOUND, x: 8 });
  });

  it("an arrow on a bound axis asks first", () => {
    const onBoundPrompt = vi.fn();
    const y: CanvasShape = { type: "rect", x: 2, y: "{{row}}", w: 4, h: 4, fill: "#fff" };
    render(
      <Stage
        initial={[canvas([y])]}
        geo={geometry([entry(0, { x: 2, y: 10, w: 4, h: 4 }, { values: { x: 2, y: 10, w: 4, h: 4 } })])}
        onBoundPrompt={onBoundPrompt}
        state={{ ...LEVEL1, shapeIndex: 0 }}
      />,
    );
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    expect(onBoundPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ fields: ["y"], next: expect.objectContaining({ y: 11 }) }),
    );
  });
});

describe("the keyboard (5.11)", () => {
  const announce = () => document.querySelector('[data-slot="canvas-stage-announce"]');

  it("↓ walks the canvas first, then its shapes top first", async () => {
    render(<Stage initial={[canvas([BAR, { ...BAR, y: 10, name: "Sun" }])]} />);
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    await waitFor(() => expect(announce()).toHaveTextContent(/^canvas1, canvas/));
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    await waitFor(() => expect(announce()).toHaveTextContent("Sun, rectangle, x 2, y 10, 100 by 8, 1 of 2"));
  });

  it("Enter on a walked shape selects it", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} onState={onState} />);
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    fireEvent.keyDown(viewport(), { key: "ArrowDown" });
    fireEvent.keyDown(viewport(), { key: "Enter" });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 0 }));
  });

  it("arrows move a selected shape a content pixel", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    fireEvent.keyDown(viewport(), { key: "ArrowRight" });
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 3, y: 44 });
  });

  it("Shift with an arrow moves it 10", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    fireEvent.keyDown(viewport(), { key: "ArrowUp", shiftKey: true });
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 2, y: 34 });
  });

  it("Alt with an arrow resizes it from the bottom-right", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    fireEvent.keyDown(viewport(), { key: "ArrowRight", altKey: true });
    expect(last(spy)[0].content!.shapes![0]).toEqual({ ...BAR, w: 101 });
  });

  it("a burst of arrow keys is one undo step", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BAR])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    fireEvent.keyDown(viewport(), { key: "ArrowRight" });
    fireEvent.keyDown(viewport(), { key: "ArrowRight" });
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="host-undo"]')!.click());
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 2 });
  });

  it("Esc from a selected shape goes back to the canvas, still active", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR])]} onState={onState} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    fireEvent.keyDown(viewport(), { key: "Escape" });
    expect(onState).toHaveBeenLastCalledWith(
      expect.objectContaining({ shapeIndex: null, activated: true, selected: false }),
    );
  });
});

describe("canvas kinds (M11)", () => {
  it("a source canvas's shapes can't be selected", () => {
    const onState = vi.fn();
    render(<Stage initial={[{ ...canvas([BAR]), source: "{{art.canvas}}" }]} onState={onState} />);
    click(at(50, 48));
    // The click selects the canvas itself, not a shape.
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ selected: true, shapeIndex: null }));
  });

  it("a mismatched size's shapes can't be selected", () => {
    const onState = vi.fn();
    const mismatched = canvas([BAR]);
    mismatched.content = { ...mismatched.content, size: [60, 30] };
    render(<Stage initial={[mismatched]} onState={onState} />);
    click(at(50, 48));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ selected: true, shapeIndex: null }));
  });
});

describe("FABLE-2708 must-fixes 5, 6, 9 and nit 5", () => {
  const PIP: CanvasShape = { type: "rect", x: 40, y: 40, w: 3, h: 3, fill: "#ff0000" };

  it("a small selected shape moves by its body on desktop (its handles sit outside it)", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([PIP])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    drag(at(41.5, 41.5), at(45.5, 41.5), viewport());
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 44, y: 40, w: 3, h: 3 });
  });

  it("a small selected shape's handles are off its box on desktop", () => {
    render(<Stage initial={[canvas([PIP])]} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    const e = shapeHandle("e")!;
    // The box's right edge is panel 12 + 43 = 55 → 220 px at 4×; the handle sits 8 px out.
    expect(parseFloat(e.style.left)).toBe(55 * Z + 8);
  });

  it("Alt+click selects the shape below at once", () => {
    const top: CanvasShape = { type: "rect", x: 40, y: 40, w: 20, h: 10, fill: "#ff0000" };
    const onState = vi.fn();
    render(<Stage initial={[canvas([BAR, top])]} onState={onState} state={{ ...LEVEL1, shapeIndex: 1 }} />);
    fireEvent.pointerDown(viewport(), {
      clientX: at(50, 48)[0] * Z,
      clientY: at(50, 48)[1] * Z,
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      altKey: true,
    });
    up(at(50, 48));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: 0 }));
  });

  it("a short line on the phone has no handles and moves by its middle", () => {
    const line: CanvasShape = { type: "line", x1: 10, y1: 10, x2: 18, y2: 10, stroke: "#fff" };
    const spy = vi.fn();
    render(
      <Stage
        initial={[canvas([line])]}
        spy={spy}
        touch
        state={{ ...LEVEL1, shapeIndex: 0 }}
        geo={geometry([
          entry(
            0,
            { x: 10, y: 10, w: 9, h: 1 },
            { type: "line", filled: false, stroked: true, values: { x1: 10, y1: 10, x2: 18, y2: 10, width: 1 } },
          ),
        ])}
      />,
    );
    expect(document.querySelectorAll("[data-shape-handle]")).toHaveLength(0);
    drag(at(14, 10.5), at(14, 20.5), viewport(), "touch");
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x1: 10, y1: 20, x2: 18, y2: 20 });
  });

  it("a long line's touch handles sit beyond its ends, off its middle", () => {
    const line: CanvasShape = { type: "line", x1: 10, y1: 10, x2: 40, y2: 10, stroke: "#fff" };
    render(
      <Stage
        initial={[canvas([line])]}
        touch
        state={{ ...LEVEL1, shapeIndex: 0 }}
        geo={geometry([
          entry(
            0,
            { x: 10, y: 10, w: 31, h: 1 },
            { type: "line", filled: false, stroked: true, values: { x1: 10, y1: 10, x2: 40, y2: 10, width: 1 } },
          ),
        ])}
      />,
    );
    // p2's centre is 22 px past the end pixel's centre.
    expect(parseFloat(shapeHandle("p2")!.style.left)).toBe((12 + 40.5) * Z + 22);
  });

  it("a click that misses every shape selects the canvas and keeps the zoom", () => {
    render(<Stage initial={[canvas([BAR])]} />);
    fireEvent.keyDown(viewport(), { key: "+" });
    fireEvent.keyDown(viewport(), { key: "+" });
    expect(root().dataset.zoom).toBe("6");
    const onCanvas = { clientX: (12 + 60) * 6, clientY: (24 + 10) * 6, pointerId: 1, pointerType: "mouse", button: 0 };
    fireEvent.pointerDown(viewport(), onCanvas);
    fireEvent.pointerUp(viewport(), onCanvas);
    expect(root()).toHaveAttribute("data-selected");
    expect(root().dataset.zoom).toBe("6");
  });
});

describe("shape handles at stage level, Shift and Alt on a real pointer", () => {
  const BOX: CanvasShape = { type: "rect", x: 10, y: 10, w: 20, h: 10, fill: "#fff" };
  const press = (handle: string, dx: number, dy: number, mods: { shiftKey?: boolean; altKey?: boolean } = {}) => {
    const el = shapeHandle(handle)!;
    const x = parseFloat(el.style.left);
    const y = parseFloat(el.style.top);
    fireEvent.pointerDown(el, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, ...mods });
    fireEvent.pointerMove(viewport(), {
      clientX: x + dx * Z,
      clientY: y + dy * Z,
      pointerId: 1,
      pointerType: "mouse",
      ...mods,
    });
    fireEvent.pointerUp(viewport(), {
      clientX: x + dx * Z,
      clientY: y + dy * Z,
      pointerId: 1,
      pointerType: "mouse",
      ...mods,
    });
  };

  it("Shift on the bottom-right corner keeps the ratio", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BOX])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    press("se", 20, 0, { shiftKey: true });
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ w: 40, h: 20 });
  });

  it("Alt on the right edge resizes from the centre", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas([BOX])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    press("e", 4, 0, { altKey: true });
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ x: 6, w: 28 });
  });

  it("an ellipse's right handle moves its centre and radius", () => {
    const spy = vi.fn();
    const ellipse: CanvasShape = { type: "ellipse", cx: 30, cy: 20, rx: 10, ry: 5, fill: "#fff" };
    render(<Stage initial={[canvas([ellipse])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    press("e", 4, 0);
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ cx: 32, rx: 12, cy: 20, ry: 5 });
  });

  it("a circle's bottom handle grows its radius", () => {
    const spy = vi.fn();
    const circle: CanvasShape = { type: "circle", cx: 30, cy: 20, r: 6, fill: "#fff" };
    render(<Stage initial={[canvas([circle])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    press("s", 0, 3);
    expect(last(spy)[0].content!.shapes![0]).toMatchObject({ cx: 30, cy: 20, r: 9 });
  });

  it("a line's start handle moves its start alone", () => {
    const spy = vi.fn();
    const line: CanvasShape = { type: "line", x1: 10, y1: 10, x2: 60, y2: 10, stroke: "#fff" };
    render(<Stage initial={[canvas([line])]} spy={spy} state={{ ...LEVEL1, shapeIndex: 0 }} />);
    press("p1", 0, 5);
    expect(last(spy)[0].content!.shapes![0]).toEqual({ ...line, y1: 15 });
  });
});

describe("the zoom holds while the stage's height changes with a shape selected", () => {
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

  it("select, resize, then the sheet grows the stage: the zoom stays", () => {
    render(<Stage initial={[canvas([BAR])]} touch />);
    const before = root().dataset.zoom;
    click(at(50, 48), "touch");
    act(() => {
      for (const callback of observers)
        callback([{ contentRect: { width: 916, height: 612 } } as ResizeObserverEntry], {} as ResizeObserver);
    });
    expect(root().dataset.zoom).toBe(before);
  });
});
