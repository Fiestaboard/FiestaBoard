/**
 * LED walk 1, pack LED-B: the canvas form never loses work without a way
 * back (L1-6), and says what is wrong in a sentence beside the field instead
 * of the hub's validation JSON (L1-7). The pad fits its card (L1-3).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasDrawTab } from "@/components/canvas-editor/canvas-draw-tab";
import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import { CanvasSourcePicker } from "@/components/canvas-editor/canvas-source-picker";
import { CanvasesPanel } from "@/components/canvas-editor/canvases-panel";
import type { Canvas, CanvasContent, CanvasIssue, CanvasShape, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";
import { makeCanvas } from "@/lib/canvas-editing";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return { ...actual, api: { ...(actual as { api: object }).api, getTemplateVariables: vi.fn() } };
});

const NO_VARIABLES = {
  variables: {},
  max_lengths: {},
  variable_metadata: {},
  colors: {},
  symbols: [],
  filters: [],
  formatting: {},
  syntax_examples: {},
} as unknown as TemplateVariables;

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const PIXOO = { width: 64, height: 64, font: "3x5" as const };

function Panel({
  initial = [],
  spy,
  issues = [],
  error = null,
}: {
  initial?: Canvas[];
  spy: (c: Canvas[]) => void;
  issues?: CanvasIssue[];
  error?: string | null;
}) {
  const [canvases, setCanvases] = useState<Canvas[]>(initial);
  return wrap(
    <CanvasesPanel
      canvases={canvases}
      onChange={(next) => {
        spy(next);
        setCanvases(next);
      }}
      gridRows={10}
      gridCols={16}
      board={PIXOO}
      issues={issues}
      error={error}
    />,
  );
}

/** The pad on the page's one canvases history (canvas stage R1): Ctrl+Z on the pad steps it. */
function Draw({ spy, initial = null }: { spy: (c: CanvasContent) => void; initial?: CanvasContent | null }) {
  return (
    <CanvasesHistoryHost
      initial={[{ ...makeCanvas("c", { row: 1, col: 1, rows: 1, cols: 1 }), content: initial }]}
      spy={(next) => spy(next[0].content ?? {})}
    >
      {({ canvases, onChange, onUndo, onRedo, canUndo, canRedo }) => (
        <CanvasDrawTab
          content={canvases[0].content}
          width={4}
          height={2}
          onContentChange={(c, step) => onChange([{ ...canvases[0], content: c }], step ? { key: step } : undefined)}
          onUndo={onUndo}
          onRedo={onRedo}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      )}
    </CanvasesHistoryHost>
  );
}

function Shapes({
  spy,
  initial,
  problems,
}: {
  spy: (s: CanvasShape[]) => void;
  initial: CanvasShape[];
  problems?: ReadonlyMap<string, string>;
}) {
  // A2: a shape's fields are in the inspector (the per-row editor is gone).
  const [shapes, setShapes] = useState<CanvasShape[]>(initial);
  return wrap(
    <CanvasShapeInspector
      shape={shapes[0]}
      index={0}
      fieldProblems={problems}
      onChange={(next) => {
        const all = shapes.map((s, i) => (i === 0 ? next : s));
        spy(all);
        setShapes(all);
      }}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTemplateVariables).mockResolvedValue(NO_VARIABLES);
});

describe("L1-6 · nothing vanishes without a way back", () => {
  it("deleting a canvas shows “Deleted” with an Undo that puts it back in place with its pixels", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const sky = makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 });
    sky.content = { size: [2, 1], palette: { a: "#ff0000" }, pixels: ["a."] };
    const sea = makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 });
    render(<Panel spy={spy} initial={[sky, sea]} />);

    await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
    expect(spy.mock.calls.at(-1)![0].map((c: Canvas) => c.id)).toEqual(["sea"]);
    expect(toast).toHaveBeenCalledWith("Deleted “sky”", expect.objectContaining({ action: expect.anything() }));
    const action = vi.mocked(toast).mock.calls.at(-1)![1]!.action as { label: string; onClick: () => void };
    expect(action.label).toBe("Undo");

    act(() => action.onClick());
    expect(spy.mock.calls.at(-1)![0]).toEqual([sky, sea]);
  });

  it("strokes the pad and Ctrl+Z on the pad takes back the whole stroke", () => {
    const spy = vi.fn();
    render(<Draw spy={spy} />);
    const pad = screen.getByTestId("pixel-pad");
    // Zoom 8 (no room measured in jsdom): a drag across pixels 0..2 of row 0.
    fireEvent.pointerDown(pad, { clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 9, clientY: 1, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 17, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    expect(spy.mock.calls.at(-1)![0].pixels[0]).toMatch(/^[^.]{3}\.$/);

    fireEvent.keyDown(pad, { key: "z", ctrlKey: true });
    expect(spy.mock.calls.at(-1)![0].pixels ?? []).not.toContainEqual(expect.stringMatching(/[^.]/));
  });

  it("keeps Ctrl+Z on the pad from reaching the browser's undo of another field", () => {
    render(<Draw spy={vi.fn()} />);
    const pad = screen.getByTestId("pixel-pad");
    fireEvent.keyDown(pad, { key: " " });
    // `false`: default prevented, so the browser does not undo the last typed field (Columns).
    expect(fireEvent.keyDown(pad, { key: "z", ctrlKey: true })).toBe(false);
  });

  it("redoes the stroke with ⌘+Shift+Z on the pad", () => {
    const spy = vi.fn();
    render(<Draw spy={spy} />);
    const pad = screen.getByTestId("pixel-pad");
    fireEvent.keyDown(pad, { key: " " });
    const painted = spy.mock.calls.at(-1)![0].pixels;
    fireEvent.keyDown(pad, { key: "z", metaKey: true });
    fireEvent.keyDown(pad, { key: "Z", metaKey: true, shiftKey: true });
    expect(spy.mock.calls.at(-1)![0].pixels).toEqual(painted);
  });
});

describe("L1-7 · a wrong field says so in a sentence", () => {
  it("clamps Columns 99 to the board's 16 columns and says the range under the field", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    const columns = screen.getByLabelText("Columns");
    fireEvent.change(columns, { target: { value: "99" } });
    expect(spy.mock.calls.at(-1)![0][0].area.cols).toBe(16);
    expect(columns).toHaveAccessibleDescription("Columns must be 1–16");
  });

  it("refuses Row 0 with a sentence and keeps the row", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 3, col: 1, rows: 2, cols: 2 })]} />);
    const row = screen.getByLabelText("Row");
    fireEvent.change(row, { target: { value: "0" } });
    expect(spy).not.toHaveBeenCalled();
    expect(row).toHaveAttribute("aria-invalid", "true");
    expect(row).toHaveAccessibleDescription("Row must be 1–10");
  });

  it("refuses a radius that is not a number, keeping the last good shape", () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "circle", cx: 4, cy: 4, r: 2 }]} />);
    const radius = screen.getByLabelText("Radius *");
    fireEvent.change(radius, { target: { value: "banana(" } });
    expect(spy).not.toHaveBeenCalled();
    expect(radius).toHaveValue("banana(");
    expect(radius).toHaveAttribute("aria-invalid", "true");
    expect(radius).toHaveAccessibleDescription("Radius needs a number or one {{…}} value");
  });

  it("refuses a radius with text around its {{…}} value", () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "circle", cx: 4, cy: 4, r: 2 }]} />);
    fireEvent.change(screen.getByLabelText("Radius *"), { target: { value: "{{date_time.minute}} / 10" } });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText("Radius needs a number or one {{…}} value")).toBeInTheDocument();
  });

  it("refuses a fill that is not a colour", () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "rect", x: 0, y: 0, w: 2, h: 2, fill: "#ff0000" }]} />);
    fireEvent.change(screen.getByLabelText("Fill"), { target: { value: "bananas" } });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText("Fill needs a colour such as #ff0000, or one {{…}} value")).toBeInTheDocument();
  });

  it("refuses emptying a required field", () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "circle", cx: 4, cy: 4, r: 2 }]} />);
    fireEvent.change(screen.getByLabelText("Radius *"), { target: { value: "" } });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText("Radius is required")).toBeInTheDocument();
  });

  it("marks the shape field a render problem names", () => {
    render(
      <Shapes
        spy={vi.fn()}
        initial={[{ type: "circle", cx: 4, cy: 4, r: "{{a.b}}" }]}
        problems={new Map([["0.r", "Radius needs a number or one {{…}} value"]])}
      />,
    );
    expect(screen.getByLabelText("Radius *")).toHaveAccessibleDescription("Radius needs a number or one {{…}} value");
  });

  it("puts the hub's refusal in a sentence and never shows its JSON", () => {
    const detail = [
      {
        type: "value_error",
        loc: ["body", "canvases", 0, "content", "shapes", 1, "circle", "r"],
        msg: "Value error, r must be a number or a {{…}} expression, got 'banana('",
        input: "banana(",
      },
    ];
    render(
      <Panel
        spy={vi.fn()}
        initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]}
        error={JSON.stringify(detail)}
      />,
    );
    const error = screen.getByTestId("canvas-error");
    expect(error).toHaveTextContent("sky, shape 2: Radius needs a number or one {{…}} value");
    expect(document.body.textContent).not.toContain('"loc"');
  });

  it("shows the hub's canvas_field sentence under the field it names (#2694)", () => {
    const sky = makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 });
    sky.content = {
      shapes: [
        { type: "rect", x: 0, y: 0, w: 2, h: 2 },
        { type: "circle", cx: 4, cy: 4, r: 5 },
      ],
    };
    const detail = [
      {
        type: "canvas_field",
        loc: ["body", "canvases", 0, "content", "shapes", 1, "circle", "r"],
        msg: "Radius must be between -1024 and 1024",
        ctx: { field: "r", label: "Radius" },
      },
    ];
    render(<Panel spy={vi.fn()} initial={[sky]} error={JSON.stringify(detail)} />);
    // A2: the shape's fields are in the inspector once it's selected in Layers.
    fireEvent.click(screen.getByText("Circle 1"));
    expect(screen.getAllByLabelText("Radius *")[0]).toHaveAccessibleDescription(
      "Radius must be between -1024 and 1024",
    );
    expect(screen.getByTestId("canvas-error")).toHaveTextContent("sky, shape 2: Radius must be between -1024 and 1024");
  });

  it("shows the hub's canvas_field words as sent, under the field its ctx names (#2694)", () => {
    const poly = makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 });
    poly.content = {
      shapes: [
        {
          type: "polygon",
          points: [
            [0, 0],
            [4, 0],
            [2, 4],
          ],
          stroke: "#ffffff",
        },
      ],
    };
    const detail = [
      {
        type: "canvas_field",
        loc: ["body", "canvases", 0, "content", "shapes", 0, "polygon", "points", 1, 0],
        msg: "Point 2 x needs a number",
        ctx: { field: "points[1].x", label: "Point 2 x" },
      },
    ];
    render(<Panel spy={vi.fn()} initial={[poly]} error={JSON.stringify(detail)} />);
    fireEvent.click(screen.getByText("Polygon 1"));
    expect(screen.getByLabelText("Points *")).toHaveAccessibleDescription("Point 2 x needs a number");
  });

  it("says the hub's sentence for a canvas field the form has no rule for (#2694)", () => {
    const detail = [
      {
        type: "canvas_field",
        loc: ["body", "canvases", 0, "content", "background"],
        msg: "Background needs a colour: use #rgb or #rrggbb",
        ctx: { field: "background", label: "Background" },
      },
    ];
    render(
      <Panel
        spy={vi.fn()}
        initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]}
        error={JSON.stringify(detail)}
      />,
    );
    expect(screen.getByTestId("canvas-error")).toHaveTextContent("sky: Background needs a colour: use #rgb or #rrggbb");
  });

  it("says a canvas issue on a shape field in words, not a path", () => {
    render(
      <Panel
        spy={vi.fn()}
        initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]}
        issues={[{ canvas_id: "sky", path: "shapes[1].r", message: "expected a number, got '07 / 10'" }]}
      />,
    );
    expect(screen.getByTestId("canvas-issues")).toHaveTextContent(
      "sky, shape 2: Radius needs a number or one {{…}} value",
    );
    expect(screen.getByTestId("canvas-issues")).not.toHaveTextContent("shapes[1]");
  });
});

describe("L1-3 · the pad fits its card", () => {
  let observed: ResizeObserverCallback | null = null;
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          observed = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    observed = null;
  });

  it("zooms the pad down so a wide canvas fits the room it has", () => {
    function Wide() {
      const [content, setContent] = useState<CanvasContent | null>(null);
      return <CanvasDrawTab content={content} width={100} height={10} onContentChange={setContent} />;
    }
    render(<Wide />);
    act(() => observed!([{ contentRect: { width: 300 } } as ResizeObserverEntry], {} as ResizeObserver));
    const pad = screen.getByTestId("pixel-pad");
    expect(parseFloat(pad.style.width)).toBeLessThanOrEqual(300);
  });

  it("zooms a portrait pad down so it fits the phone's height too (FABLE-2700)", () => {
    vi.stubGlobal("innerHeight", 844);
    function Portrait() {
      const [content, setContent] = useState<CanvasContent | null>(null);
      return <CanvasDrawTab content={content} width={53} height={95} onContentChange={setContent} />;
    }
    render(<Portrait />);
    act(() => observed!([{ contentRect: { width: 360 } } as ResizeObserverEntry], {} as ResizeObserver));
    // The room between the pinned board and the phone bar: under half the screen.
    expect(parseFloat(screen.getByTestId("pixel-pad").style.height)).toBeLessThanOrEqual(844 * 0.45);
  });
});

describe("L1-13 · no developer placeholder", () => {
  it("leaves the source expression empty when no plugin can fill it", async () => {
    render(wrap(<CanvasSourcePicker source={null} onChange={vi.fn()} />));
    await screen.findByTestId("canvas-source-empty");
    expect(screen.getByLabelText("Source expression")).not.toHaveAttribute("placeholder");
  });
});

describe("FABLE-2695 · Tab and Enter keep a typed value", () => {
  const VARIABLES = {
    ...NO_VARIABLES,
    variables: { date_time: ["time_12h", "time_24h"], countdown: ["is_expired"] },
  } as unknown as TemplateVariables;
  beforeEach(() => vi.mocked(api.getTemplateVariables).mockResolvedValue(VARIABLES));

  async function typeInto(label: string, text: string, shape: CanvasShape) {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[shape]} />);
    await waitFor(() => expect(api.getTemplateVariables).toHaveBeenCalled());
    const field = screen.getByLabelText(label);
    await user.clear(field);
    await user.type(field, text);
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    return { user, spy, field };
  }

  it("Tab after 12 in Radius keeps 12 and moves on", async () => {
    const { user, field } = await typeInto("Radius *", "12", { type: "circle", cx: 4, cy: 4, r: 2 });
    await user.tab();
    expect(field).toHaveValue("12");
    expect(field).not.toHaveFocus();
  });

  it("Enter after red in Fill keeps red", async () => {
    const { user, field } = await typeInto("Fill", "red", { type: "rect", x: 0, y: 0, w: 2, h: 2, fill: "#ff0000" });
    await user.keyboard("{Enter}");
    expect(field).toHaveValue("red");
  });

  it("Tab inside {{ accepts the variable with its braces", async () => {
    const { user, field } = await typeInto("Radius *", "{{{{date", { type: "circle", cx: 4, cy: 4, r: 2 });
    await user.tab();
    expect(field).toHaveValue("{{date_time.time_12h}}");
    expect(field).not.toHaveAttribute("aria-invalid");
  });
});

describe("FABLE-2695 · the canvas always fits the board", () => {
  it("Column 12 on a 16-wide canvas shrinks Columns to fit and says so under Column", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 7, cols: 16 })]} />);
    const column = screen.getByLabelText("Column");
    fireEvent.change(column, { target: { value: "12" } });
    expect(spy.mock.calls.at(-1)![0][0].area).toEqual({ row: 1, col: 12, rows: 7, cols: 5 });
    expect(column).toHaveAccessibleDescription("Columns is now 5 so the canvas fits the board");
    expect(screen.getByLabelText("Columns")).toHaveValue(5);
  });

  it("Row 9 on a 7-tall canvas shrinks Rows to fit", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 7, cols: 4 })]} />);
    fireEvent.change(screen.getByLabelText("Row"), { target: { value: "9" } });
    expect(spy.mock.calls.at(-1)![0][0].area).toEqual({ row: 9, col: 1, rows: 2, cols: 4 });
  });

  it("drops a range sentence once its field's value changes from elsewhere", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    const columns = screen.getByLabelText("Columns");
    fireEvent.change(columns, { target: { value: "99" } });
    expect(columns).toHaveAccessibleDescription("Columns must be 1–16");
    fireEvent.change(screen.getByLabelText("Column"), { target: { value: "16" } });
    expect(screen.queryByText(/Columns must be/)).not.toBeInTheDocument();
  });
});
