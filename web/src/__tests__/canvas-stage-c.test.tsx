// Canvas stage C (spec rev 3 "Tools and modes", "Rendering contract" M7,
// "Touch rules", "Keyboard and screen reader"; Figma 3.13, 4.15, 5.11): Brush,
// Eraser, Fill and Pick colour paint the active canvas's pixels on the live
// board. A stroke is one undo step, it shows at once on the stage, and a
// stroke that becomes a pinch leaves nothing.
import { act, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CanvasStage, type StageState, type StageTool } from "@/components/canvas-editor/canvas-stage";
import type { Canvas, CanvasShape } from "@/lib/api";
import type { BrushSize } from "@/lib/canvas-paint";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

/** LED Demo: 32 × 13 cells of 5×7. Fit is 4× on a 916 × 560 stage. */
const BOARD = { width: 192, height: 104, font: "5x7" as const };
const Z = 4;
/** canvas1 at Row 4, Column 3: content pixel (x, y) is panel (12 + x, 24 + y); 119 × 55 content pixels. */
const at = (x: number, y: number): [number, number] => [12 + x + 0.5, 24 + y + 0.5];

function canvas(content: Canvas["content"] = { shapes: [] }, patch: Partial<Canvas> = {}): Canvas {
  return {
    id: "canvas1",
    area: { row: 4, col: 3, rows: 7, cols: 20 },
    bleed: [],
    scale: 1,
    text: "hide",
    content,
    ...patch,
  };
}

const LEVEL1: StageState = { activeId: "canvas1", selected: false, activated: true };

interface StageProps {
  initial: Canvas[];
  spy?: (c: Canvas[]) => void;
  tool?: StageTool;
  touch?: boolean;
  color?: string;
  size?: BrushSize;
  onTool?: (tool: StageTool) => void;
  onPaint?: (change: { color?: string; size?: BrushSize }) => void;
  geometryFresh?: boolean;
  state?: StageState;
  onState?: (s: StageState) => void;
}

function Stage({
  initial,
  spy,
  tool: startTool = "brush",
  touch = false,
  color: startColor = "#ff0000",
  size: startSize = 1,
  onTool,
  onPaint,
  geometryFresh = true,
  state: startState = LEVEL1,
  onState,
}: StageProps) {
  const [state, setState] = useState<StageState>(startState);
  const [tool, setTool] = useState<StageTool>(startTool);
  const [paint, setPaint] = useState<{ color: string; size: BrushSize }>({ color: startColor, size: startSize });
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
            paint={paint}
            onPaintChange={(change) => {
              onPaint?.(change);
              setPaint((p) => ({ ...p, ...change }));
            }}
            onUndo={hosted.onUndo}
            onRedo={hosted.onRedo}
            canUndo={hosted.canUndo}
            canRedo={hosted.canRedo}
            initialSize={{ width: 916, height: 560 }}
            geometryFresh={geometryFresh}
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
const overlay = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-paint-overlay"]');
const loupe = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-loupe"]');
const cursor = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-paint-cursor"]');
const paintError = () => document.querySelector<HTMLElement>('[data-slot="canvas-stage-paint-error"]');
const toolButton = (name: string) => document.querySelector<HTMLElement>(`[data-stage-tool="${name}"]`)!;
const last = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as Canvas[];
const pixelsOf = (canvases: Canvas[]) => canvases[0].content?.pixels ?? [];
const paletteOf = (canvases: Canvas[]) => canvases[0].content?.palette ?? {};
/** The colour stored at content pixel (x, y), or null. */
const colorAt = (canvases: Canvas[], x: number, y: number) => {
  const key = pixelsOf(canvases)[y]?.[x];
  return key && key !== "." ? (paletteOf(canvases)[key] ?? null) : null;
};
type Pointer = "mouse" | "touch";
const ev = (p: [number, number], pointerType: Pointer, id: number, extra: Record<string, unknown> = {}) => ({
  clientX: p[0] * Z,
  clientY: p[1] * Z,
  pointerId: id,
  pointerType,
  button: 0,
  ...extra,
});
const down = (p: [number, number], pointerType: Pointer = "mouse", id = 1, extra = {}) =>
  fireEvent.pointerDown(viewport(), ev(p, pointerType, id, extra));
const move = (p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerMove(viewport(), ev(p, pointerType, id));
const up = (p: [number, number], pointerType: Pointer = "mouse", id = 1) =>
  fireEvent.pointerUp(viewport(), ev(p, pointerType, id));
const stroke = (points: [number, number][], pointerType: Pointer = "mouse", extra = {}) => {
  down(points[0], pointerType, 1, extra);
  for (const p of points.slice(1)) move(p, pointerType);
  up(points.at(-1)!, pointerType);
};
const key = (k: string, extra: Record<string, unknown> = {}) => fireEvent.keyDown(viewport(), { key: k, ...extra });

afterEach(() => vi.restoreAllMocks());

describe("Brush", () => {
  it("paints the pixels a drag passes over", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(2, 3), at(6, 3)]);
    expect(pixelsOf(last(spy))[3].slice(0, 8)).toBe("..aaaaa.");
  });

  it("stores the brush's colour in the palette", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} color="#00ff00" />);
    stroke([at(2, 3), at(3, 3)]);
    expect(colorAt(last(spy), 2, 3)).toBe("#00ff00");
  });

  it("a tap paints one pixel", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    stroke([at(5, 5)], "touch");
    expect(pixelsOf(last(spy)).join("").replace(/\./g, "")).toBe("a");
  });

  it("size 2 paints the pixel and the ones right and below", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} size={2} />);
    stroke([at(4, 4)]);
    expect(
      pixelsOf(last(spy))
        .slice(4, 6)
        .map((row) => row.slice(3, 7)),
    ).toEqual([".aa.", ".aa."]);
  });

  it("a stroke that leaves the canvas and comes back paints only on the canvas", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(2, 1), at(2, -6), at(4, 1)]);
    const painted = pixelsOf(last(spy)).flatMap((row, y) => [...row].flatMap((k, x) => (k === "." ? [] : [[x, y]])));
    expect(painted).toContainEqual([2, 1]);
    expect(painted).toContainEqual([4, 1]);
    expect(painted.every(([, y]) => y >= 0)).toBe(true);
  });

  it("a press outside the active canvas paints nothing", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(-8, -8), at(-6, -8)]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("pins the content's size on a canvas that had none", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas({ shapes: [] })]} spy={spy} />);
    stroke([at(1, 1)]);
    expect(last(spy)[0].content?.size).toEqual([119, 55]);
  });

  it("stays armed after a stroke", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas()]} onTool={onTool} />);
    stroke([at(1, 1), at(4, 1)]);
    expect(onTool).not.toHaveBeenCalled();
  });

  it("paints content pixels at scale 3", () => {
    const spy = vi.fn();
    // Scale 3: content pixel (x, y) covers panel (12 + 3x … 14 + 3x, 24 + 3y …).
    render(<Stage initial={[canvas({ shapes: [] }, { scale: 3 })]} spy={spy} />);
    stroke([[12 + 3 * 5 + 1.5, 24 + 3 * 2 + 1.5]]);
    expect(pixelsOf(last(spy))[2][5]).toBe("a");
  });
});

describe("a canvas wider than 128 pixels (the hub's limit for painted pixels)", () => {
  // Row 4, Column 3, 24 columns: 24 × 6 − 1 = 143 pixels wide.
  const wide = () => canvas({ shapes: [] }, { area: { row: 4, col: 3, rows: 7, cols: 24 } });

  it("keeps a stroke where it was painted", () => {
    const spy = vi.fn();
    render(<Stage initial={[wide()]} spy={spy} />);
    stroke([at(2, 3), at(4, 3)]);
    expect(pixelsOf(last(spy))[3].slice(0, 6)).toBe("..aaa.");
  });

  it("pins no size, so the canvas keeps drawing at its own size", () => {
    const spy = vi.fn();
    render(<Stage initial={[wide()]} spy={spy} />);
    stroke([at(2, 3)]);
    expect(last(spy)[0].content?.size).toBeUndefined();
  });

  it("leaves every tool armed after a stroke", () => {
    render(<Stage initial={[wide()]} />);
    stroke([at(2, 3)]);
    expect(toolButton("brush")).not.toBeDisabled();
  });

  it("says why a press past column 128 paints nothing", () => {
    const spy = vi.fn();
    render(<Stage initial={[wide()]} spy={spy} />);
    stroke([at(135, 3)]);
    expect(spy).not.toHaveBeenCalled();
    expect(paintError()?.textContent).toMatch(/128/);
  });
});

describe("one stroke is one step", () => {
  it("Undo takes the whole stroke away", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(1, 1), at(3, 1), at(6, 2), at(9, 2)]);
    fireEvent.click(getByTestId("host-undo"));
    expect(pixelsOf(last(spy))).toEqual([]);
  });

  it("two strokes are two steps", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(1, 1), at(3, 1)]);
    stroke([at(1, 5), at(3, 5)]);
    fireEvent.click(getByTestId("host-undo"));
    expect(pixelsOf(last(spy))[1].slice(0, 5)).toBe(".aaa.");
  });
});

describe("Eraser", () => {
  it("writes transparent", () => {
    const spy = vi.fn();
    render(
      <Stage
        initial={[canvas({ size: [119, 55], palette: { a: "#ff0000" }, pixels: ["aaa"] })]}
        spy={spy}
        tool="eraser"
      />,
    );
    stroke([at(1, 0)]);
    expect(pixelsOf(last(spy))[0].slice(0, 3)).toBe("a.a");
  });
});

describe("Fill", () => {
  it("fills the four-connected region", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} tool="fill" color="#0000ff" />);
    stroke([at(10, 10)]);
    expect(pixelsOf(last(spy)).every((row) => /^a+$/.test(row))).toBe(true);
  });

  it("a fill is one step", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas()]} spy={spy} tool="fill" color="#0000ff" />);
    stroke([at(10, 10)]);
    fireEvent.click(getByTestId("host-undo"));
    expect(pixelsOf(last(spy))).toEqual([]);
  });
});

describe("Pick colour", () => {
  const painted = () => canvas({ size: [119, 55], palette: { a: "#123456" }, pixels: ["..a"] });

  it("takes the pixel's colour", () => {
    const onPaint = vi.fn();
    render(<Stage initial={[painted()]} tool="picker" onPaint={onPaint} />);
    stroke([at(2, 0)]);
    expect(onPaint).toHaveBeenLastCalledWith({ color: "#123456" });
  });

  it("goes back to the last paint tool", () => {
    const onTool = vi.fn();
    render(<Stage initial={[painted()]} tool="fill" onTool={onTool} />);
    key("i");
    stroke([at(2, 0)]);
    expect(onTool).toHaveBeenLastCalledWith("fill");
  });

  it("on a transparent pixel picks nothing and says so", () => {
    const onPaint = vi.fn();
    render(<Stage initial={[painted()]} tool="picker" onPaint={onPaint} />);
    stroke([at(0, 0)]);
    expect(onPaint).not.toHaveBeenCalled();
    expect(paintError()?.textContent).toMatch(/nothing to pick/i);
  });

  it("Alt+click picks without changing the tool", () => {
    const onTool = vi.fn();
    const onPaint = vi.fn();
    render(<Stage initial={[painted()]} onTool={onTool} onPaint={onPaint} />);
    stroke([at(2, 0)], "mouse", { altKey: true });
    expect(onPaint).toHaveBeenLastCalledWith({ color: "#123456" });
    expect(onTool).not.toHaveBeenCalled();
  });

  it("Alt+click paints nothing", () => {
    const spy = vi.fn();
    render(<Stage initial={[painted()]} spy={spy} />);
    stroke([at(2, 0)], "mouse", { altKey: true });
    expect(spy).not.toHaveBeenCalled();
  });

  it("picks a shape's colour where no pixel is painted", () => {
    const onPaint = vi.fn();
    const rect: CanvasShape = { type: "rect", x: 10, y: 10, w: 5, h: 5, fill: "#abcdef" };
    render(<Stage initial={[canvas({ shapes: [rect] })]} tool="picker" onPaint={onPaint} />);
    stroke([at(12, 12)]);
    expect(onPaint).toHaveBeenLastCalledWith({ color: "#abcdef" });
  });
});

describe("desktop keys and modifiers", () => {
  it("Shift+click paints a straight line from the last painted pixel", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(1, 2)]);
    stroke([at(5, 2)], "mouse", { shiftKey: true });
    expect(pixelsOf(last(spy))[2].slice(0, 7)).toBe(".aaaaa.");
  });

  it("the Shift+click line is one step", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas()]} spy={spy} />);
    stroke([at(1, 2)]);
    stroke([at(5, 2)], "mouse", { shiftKey: true });
    fireEvent.click(getByTestId("host-undo"));
    expect(pixelsOf(last(spy))[2].slice(0, 7)).toBe(".a.....");
  });

  it("] makes the brush bigger", () => {
    const onPaint = vi.fn();
    render(<Stage initial={[canvas()]} onPaint={onPaint} />);
    key("]");
    expect(onPaint).toHaveBeenLastCalledWith({ size: 2 });
  });

  it("[ makes the brush smaller", () => {
    const onPaint = vi.fn();
    render(<Stage initial={[canvas()]} onPaint={onPaint} size={3} />);
    key("[");
    expect(onPaint).toHaveBeenLastCalledWith({ size: 2 });
  });

  it("B arms Brush", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas()]} tool="select" onTool={onTool} />);
    key("b");
    expect(onTool).toHaveBeenLastCalledWith("brush");
  });

  it("G arms Fill", () => {
    const onTool = vi.fn();
    render(<Stage initial={[canvas()]} tool="select" onTool={onTool} />);
    key("g");
    expect(onTool).toHaveBeenLastCalledWith("fill");
  });

  it("the hovered pixel is outlined", () => {
    render(<Stage initial={[canvas()]} />);
    move(at(7, 3));
    expect(cursor()?.dataset.pixel).toBe("7,3");
  });

  it("the toolbar lists the paint tools after Text, before Pan", () => {
    render(<Stage initial={[canvas()]} />);
    const order = [...document.querySelectorAll<HTMLElement>("[data-stage-tool]")].map((b) => b.dataset.stageTool);
    expect(order).toEqual(["select", "rect", "ellipse", "line", "text", "brush", "eraser", "fill", "picker", "pan"]);
  });
});

describe("where painting is allowed", () => {
  it("is disabled on a canvas drawn by a variable", () => {
    render(<Stage initial={[canvas({ shapes: [] }, { source: "{{art.today}}" })]} tool="select" />);
    expect(toolButton("brush")).toBeDisabled();
  });

  it("is disabled on a canvas whose content is another size", () => {
    render(<Stage initial={[canvas({ size: [32, 16] })]} tool="select" />);
    expect(toolButton("fill")).toBeDisabled();
  });
});

describe("the palette's limit", () => {
  const full = () => {
    const keys = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    const palette = Object.fromEntries([...keys].map((k, i) => [k, `#0000${i.toString(16).padStart(2, "0")}`]));
    return canvas({ size: [119, 55], palette, pixels: [keys] });
  };

  it("a stroke in a 63rd colour is refused", () => {
    const spy = vi.fn();
    render(<Stage initial={[full()]} spy={spy} color="#ffffff" />);
    stroke([at(70, 0)]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("the refusal says why, in the stage", () => {
    render(<Stage initial={[full()]} color="#ffffff" />);
    stroke([at(70, 0)]);
    expect(paintError()?.textContent).toMatch(/62/);
  });

  it("the refusal leaves focus on the stage", () => {
    render(<Stage initial={[full()]} color="#ffffff" />);
    viewport().focus();
    stroke([at(70, 0)]);
    expect(document.activeElement).toBe(viewport());
  });
});

describe("drawn at once (M7)", () => {
  it("the stroke shows on the stage before the hub answers", () => {
    render(<Stage initial={[canvas()]} geometryFresh={false} />);
    stroke([at(1, 1), at(4, 1)]);
    expect(overlay()?.dataset.pending).toBe("4");
  });

  it("the hub's answer for the stroke takes its place", () => {
    const { rerender } = render(<Stage initial={[canvas()]} geometryFresh={false} />);
    stroke([at(1, 1), at(4, 1)]);
    rerender(<Stage initial={[canvas()]} geometryFresh />);
    expect(overlay()?.dataset.pending ?? "0").toBe("0");
  });

  it("shows the stroke while it is being drawn", () => {
    render(<Stage initial={[canvas()]} geometryFresh={false} />);
    down(at(1, 1));
    move(at(3, 1));
    expect(overlay()?.dataset.pending).toBe("3");
  });
});

describe("touch", () => {
  it("one finger paints", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    stroke([at(1, 1), at(4, 1)], "touch");
    expect(pixelsOf(last(spy))[1].slice(0, 6)).toBe(".aaaa.");
  });

  it("a stroke that becomes a pinch leaves no pixels", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    down(at(1, 1), "touch", 1);
    move(at(4, 1), "touch", 1);
    down(at(30, 20), "touch", 2);
    move(at(40, 25), "touch", 2);
    up(at(4, 1), "touch", 1);
    up(at(40, 25), "touch", 2);
    expect(spy).not.toHaveBeenCalled();
  });

  it("a stroke that becomes a pinch leaves nothing drawn on the stage", () => {
    render(<Stage initial={[canvas()]} touch geometryFresh={false} />);
    down(at(1, 1), "touch", 1);
    move(at(4, 1), "touch", 1);
    down(at(30, 20), "touch", 2);
    expect(overlay()?.dataset.pending ?? "0").toBe("0");
  });

  it("the loupe shows while a finger is down", () => {
    render(<Stage initial={[canvas()]} touch />);
    down(at(5, 5), "touch");
    expect(loupe()?.dataset.pixel).toBe("5,5");
  });

  it("the loupe follows the finger", () => {
    render(<Stage initial={[canvas()]} touch />);
    down(at(5, 5), "touch");
    move(at(9, 6), "touch");
    expect(loupe()?.dataset.pixel).toBe("9,6");
  });

  it("the loupe goes when the finger lifts", () => {
    render(<Stage initial={[canvas()]} touch />);
    stroke([at(5, 5)], "touch");
    expect(loupe()).toBeNull();
  });

  it("a mouse shows no loupe", () => {
    render(<Stage initial={[canvas()]} />);
    down(at(5, 5));
    expect(loupe()).toBeNull();
  });
});

describe("keyboard pixel cursor (5.11)", () => {
  it("the first arrow shows the cursor on the canvas's centre", () => {
    render(<Stage initial={[canvas()]} />);
    key("ArrowRight");
    // The centre of 119 × 55 is (59, 27).
    expect(cursor()?.dataset.pixel).toBe("59,27");
  });

  it("the next arrow moves it", () => {
    render(<Stage initial={[canvas()]} />);
    key("ArrowRight");
    key("ArrowRight");
    expect(cursor()?.dataset.pixel).toBe("60,27");
  });

  it("Space paints at the cursor", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    key("ArrowRight");
    key(" ");
    fireEvent.keyUp(viewport(), { key: " " });
    expect(colorAt(last(spy), 59, 27)).toBe("#ff0000");
  });

  it("Space paints nothing before an arrow key", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    key(" ");
    fireEvent.keyUp(viewport(), { key: " " });
    expect(spy).not.toHaveBeenCalled();
  });

  const run = () => {
    key("ArrowRight");
    key(" ");
    key("ArrowRight");
    key("ArrowRight");
    fireEvent.keyUp(viewport(), { key: " " });
  };

  it("Space held with arrows paints a run", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    run();
    expect(pixelsOf(last(spy))[27].slice(58, 63)).toBe(".aaa.");
  });

  it("a run is one step", () => {
    const spy = vi.fn();
    const { getByTestId } = render(<Stage initial={[canvas()]} spy={spy} />);
    run();
    fireEvent.click(getByTestId("host-undo"));
    expect(pixelsOf(last(spy))).toEqual([]);
  });

  it("a run says how many pixels it painted", async () => {
    vi.useFakeTimers();
    render(<Stage initial={[canvas()]} />);
    run();
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();
    expect(document.querySelector('[data-slot="canvas-stage-announce"]')?.textContent).toBe("Painted 3 pixels");
  });

  it("a run counts only the pixels it changed", async () => {
    vi.useFakeTimers();
    render(
      <Stage
        initial={[
          canvas({ size: [119, 55], palette: { a: "#ff0000" }, pixels: [...Array(27).fill(""), ".".repeat(60) + "a"] }),
        ]}
      />,
    );
    run();
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();
    expect(document.querySelector('[data-slot="canvas-stage-announce"]')?.textContent).toBe("Painted 2 pixels");
  });

  it("Esc hides the cursor", () => {
    render(<Stage initial={[canvas()]} />);
    key("ArrowRight");
    key("Escape");
    expect(cursor()).toBeNull();
  });

  it("X erases the cursor's pixel", () => {
    const spy = vi.fn();
    const row = ".".repeat(60) + "a";
    render(
      <Stage
        initial={[canvas({ size: [119, 55], palette: { a: "#ff0000" }, pixels: [...Array(27).fill(""), row] })]}
        spy={spy}
      />,
    );
    key("ArrowRight");
    key("ArrowRight");
    key("x");
    expect(spy).toHaveBeenCalled();
    expect(colorAt(last(spy), 60, 27)).toBeNull();
  });

  it("the cursor's place is announced", async () => {
    vi.useFakeTimers();
    render(<Stage initial={[canvas()]} />);
    key("ArrowRight");
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();
    expect(document.querySelector('[data-slot="canvas-stage-announce"]')?.textContent).toMatch(/x 59, y 27/);
  });
});

describe("Space on the stage", () => {
  it("takes the key, so the page doesn't scroll", () => {
    render(<Stage initial={[canvas()]} />);
    expect(fireEvent.keyDown(viewport(), { key: " " })).toBe(false);
  });

  it("Space held with a drag paints nothing", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    key(" ");
    stroke([at(2, 2), at(12, 6)]);
    fireEvent.keyUp(viewport(), { key: " " });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Space held with a drag pans the stage", () => {
    render(<Stage initial={[canvas()]} />);
    viewport().scrollLeft = 100;
    key(" ");
    stroke([at(20, 2), at(10, 2)]);
    fireEvent.keyUp(viewport(), { key: " " });
    expect(viewport().scrollLeft).toBe(100 + 10 * Z);
  });

  it("a drag after Space is let go paints again", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} />);
    key(" ");
    fireEvent.keyUp(viewport(), { key: " " });
    stroke([at(2, 2)]);
    expect(colorAt(last(spy), 2, 2)).toBe("#ff0000");
  });
});

describe("the paint message", () => {
  it("goes when the tool changes", () => {
    render(<Stage initial={[canvas()]} tool="picker" />);
    stroke([at(0, 0)]);
    key("b");
    expect(paintError()).toBeNull();
  });
});

describe("the zoom holds", () => {
  it("arming a paint tool keeps it", () => {
    render(<Stage initial={[canvas()]} tool="select" />);
    key("b");
    expect(root().dataset.zoom).toBe(String(Z));
  });

  it("painting keeps it", () => {
    render(<Stage initial={[canvas()]} />);
    stroke([at(1, 1), at(30, 20)]);
    expect(root().dataset.zoom).toBe(String(Z));
  });

  it("a stroke that becomes a pinch with no spread keeps it", () => {
    render(<Stage initial={[canvas()]} touch />);
    down(at(1, 1), "touch", 1);
    down(at(30, 20), "touch", 2);
    up(at(1, 1), "touch", 1);
    up(at(30, 20), "touch", 2);
    expect(root().dataset.zoom).toBe(String(Z));
  });
});

describe("handles give way to the brush", () => {
  it("arming a paint tool puts a selected canvas's handles away", () => {
    const onState = vi.fn();
    render(<Stage initial={[canvas()]} tool="select" state={{ ...LEVEL1, selected: true }} onState={onState} />);
    key("b");
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ selected: false }));
  });

  it("arming a paint tool puts a selected shape's handles away", () => {
    const onState = vi.fn();
    const rect: CanvasShape = { type: "rect", x: 10, y: 10, w: 5, h: 5, fill: "#abcdef" };
    render(
      <Stage
        initial={[canvas({ shapes: [rect] })]}
        tool="select"
        state={{ ...LEVEL1, shapeIndex: 0 }}
        onState={onState}
      />,
    );
    key("b");
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ shapeIndex: null }));
  });

  it("a touch on the active canvas's own chip paints the pixel under it", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch />);
    const chip = document.querySelector<HTMLElement>('[data-stage-chip="canvas1"]')!;
    fireEvent.pointerDown(chip, ev(at(1, 1), "touch", 1));
    fireEvent.pointerUp(viewport(), ev(at(1, 1), "touch", 1));
    expect(colorAt(last(spy), 1, 1)).toBe("#ff0000");
  });

  it("a touch near a selected canvas's edge paints, once the brush is armed", () => {
    const spy = vi.fn();
    render(<Stage initial={[canvas()]} spy={spy} touch tool="brush" state={{ ...LEVEL1, selected: true }} />);
    stroke([at(1, 1)], "touch");
    expect(colorAt(last(spy), 1, 1)).toBe("#ff0000");
  });
});

describe("focus", () => {
  it("arming a paint tool from the toolbar puts focus on the stage", () => {
    render(<Stage initial={[canvas()]} tool="select" />);
    fireEvent.click(toolButton("brush"));
    expect(document.activeElement).toBe(viewport());
  });
});
