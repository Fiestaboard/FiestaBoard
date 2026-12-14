/**
 * The page editor's pixel canvas panel (design PIXEL_CANVAS.md §5): the
 * canvases list, area / bleed / scale / text controls, the Shapes list +
 * JSON editor, and the Source picker (painting is on the stage since C).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasLayersList } from "@/components/canvas-editor/canvas-layers-list";
import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import { ShapesJsonEditor } from "@/components/canvas-editor/canvas-shapes-editor";
import { CanvasSourcePicker } from "@/components/canvas-editor/canvas-source-picker";
import { CanvasesPanel, type CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import type { Canvas, CanvasContent, CanvasShape, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";
import { makeCanvas } from "@/lib/canvas-editing";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return { ...actual, api: { ...(actual as { api: object }).api, getTemplateVariables: vi.fn() } };
});

const VARIABLES = {
  variables: { art: ["canvas", "title"], weather: ["temp"] },
  max_lengths: {},
  variable_metadata: {
    art: { canvas: { description: "Scene", format: "canvas" }, title: { description: "Title" } },
    weather: { temp: { description: "Temperature" } },
  },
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

/** The panel with its canvases held in state, as the page editor holds them. */
function Panel({ initial = [], spy }: { initial?: Canvas[]; spy: (c: Canvas[]) => void }) {
  const [canvases, setCanvases] = useState<Canvas[]>(initial);
  const panelRef = useRef<CanvasesPanelHandle>(null);
  return wrap(
    <>
      <button onClick={() => panelRef.current?.activateCanvas("sea")}>Open sea settings</button>
      <CanvasesPanel
        ref={panelRef}
        canvases={canvases}
        onChange={(next) => {
          spy(next);
          setCanvases(next);
        }}
        gridRows={10}
        gridCols={16}
        board={PIXOO}
        issues={[]}
        error={null}
      />
    </>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTemplateVariables).mockResolvedValue(VARIABLES);
});

describe("CanvasesPanel", () => {
  it("lists saved shape-only art in Layers and edits a shape in the inspector (A2)", () => {
    const canvas = makeCanvas("poster", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.content = { background: "#123456", shapes: [{ type: "rect", x: 3, y: 0, w: 4, h: 4, fill: "#ff0000" }] };
    render(<Panel spy={vi.fn()} initial={[canvas]} />);
    fireEvent.click(screen.getByText("Rectangle 1"));
    expect(screen.getByLabelText("X *")).toHaveValue("3");
  });

  it("opens source-bound art in Source even when its fallback includes shapes", () => {
    const canvas = makeCanvas("live", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.source = "{{art.canvas}}";
    canvas.content = { shapes: [{ type: "rect", x: 0, y: 0, w: 4, h: 4 }] };
    render(<Panel spy={vi.fn()} initial={[canvas]} />);
    expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Source expression")).toHaveValue("{{art.canvas}}");
  });

  it("keeps an unfinished shapes JSON draft when Source is closed and opened again", async () => {
    // Complete tab transitions before returning so a quick click cannot mask an unmount.
    vi.stubGlobal("BASE_UI_ANIMATIONS_DISABLED", true);
    try {
      const user = userEvent.setup();
      render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
      // A2: the shapes' JSON is in Source.
      await user.click(screen.getByRole("button", { name: "Source" }));
      fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: "[{" } });
      await user.click(screen.getByRole("button", { name: "Source" }));
      await user.click(screen.getByRole("button", { name: "Source" }));
      expect(screen.getByLabelText("Shapes JSON")).toHaveValue("[{");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps unfinished shapes JSON attached to its canvas when selecting another and returning", async () => {
    const user = userEvent.setup();
    render(
      <Panel
        spy={vi.fn()}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 }),
          makeCanvas("sea", { row: 4, col: 1, rows: 2, cols: 2 }),
        ]}
      />,
    );
    expect(screen.queryByTestId("canvas-editor-sea")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Shapes JSON" }), { target: { value: "[{" } });
    const idInput = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(idInput, { target: { value: "renamed" } });
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(idInput);
    await user.click(screen.getByRole("button", { name: "Edit canvas sea" }));
    expect(screen.getAllByRole("textbox", { name: "Name" })).toHaveLength(1);
    expect(screen.getByTestId("canvas-editor-renamed")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit canvas renamed" }));
    expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-expanded", "true");
    expect(
      screen
        .getAllByRole("textbox", { name: "Shapes JSON" })
        .find((el) => el.closest("[data-testid='canvas-editor-renamed']")),
    ).toHaveValue("[{");
  });

  it("does not give the next canvas a deleted canvas's invalid shapes JSON", async () => {
    const user = userEvent.setup();
    render(
      <Panel
        spy={vi.fn()}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 }),
          makeCanvas("sea", { row: 4, col: 1, rows: 2, cols: 2 }),
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: "[{" } });
    await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(screen.getByLabelText("Shapes JSON")).toHaveValue("[]");
  });

  it("activates another canvas and scrolls its settings into view without moving focus or changing content", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(
      <Panel
        spy={spy}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 }),
          makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 }),
        ]}
      />,
    );
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    scroll.mockClear();
    const opener = screen.getByRole("button", { name: "Open sea settings" });
    await user.click(opener);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sea");
    // L8-3: the caret never lands in the name, so typing can't rename the canvas.
    expect(opener).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect(scroll.mock.contexts.at(-1)).toContainElement(screen.getByRole("textbox", { name: "Name" }));
    expect(spy).not.toHaveBeenCalled();
    scroll.mockClear();
    await user.click(opener);
    expect(opener).toHaveFocus();
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect(scroll.mock.contexts.at(-1)).toContainElement(screen.getByRole("textbox", { name: "Name" }));
    expect(spy).not.toHaveBeenCalled();
  });

  // Ported from the pad (FABLE-2712): Clear keeps a palette key an expression uses.
  it("Clear in the Pixels row keeps a palette key that a background expression uses", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const canvas = makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.content = { background: "a", palette: { a: "{{weather.color}}", b: "#ff0000" }, pixels: ["b..."] };
    render(<Panel spy={spy} initial={[canvas]} />);
    await user.click(within(screen.getByTestId("canvas-editor-sky")).getByRole("button", { name: "Clear" }));
    const content: CanvasContent = spy.mock.calls.at(-1)![0][0].content;
    expect(content.palette).toMatchObject({ a: "{{weather.color}}" });
  });

  it("Clear in the Pixels row leaves no painted pixel", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const canvas = makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.content = { background: "a", palette: { a: "{{weather.color}}", b: "#ff0000" }, pixels: ["b..."] };
    render(<Panel spy={spy} initial={[canvas]} />);
    await user.click(within(screen.getByTestId("canvas-editor-sky")).getByRole("button", { name: "Clear" }));
    const content: CanvasContent = spy.mock.calls.at(-1)![0][0].content;
    expect((content.pixels ?? []).join("")).not.toMatch(/[^.]/);
  });

  it("adds a canvas over the top-left half of the grid", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} />);
    await user.click(screen.getByRole("button", { name: "Add canvas" }));
    expect(spy).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "canvas1", area: { row: 1, col: 1, rows: 5, cols: 8 }, text: "hide" }),
    ]);
    expect(screen.getByTestId("canvas-editor-canvas1")).toBeInTheDocument();
  });

  it("edits the area from the row / column fields", async () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    fireEvent.change(screen.getByLabelText("Columns"), { target: { value: "6" } });
    expect(spy.mock.calls.at(-1)![0][0].area).toEqual({ row: 1, col: 1, rows: 2, cols: 6 });
  });

  it("sets bleed sides, scale and text flow", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    await user.click(screen.getByLabelText("Top"));
    expect(spy.mock.calls.at(-1)![0][0].bleed).toEqual(["top"]);
    await user.click(screen.getByRole("button", { name: "Flow around" }));
    expect(spy.mock.calls.at(-1)![0][0].text).toBe("flow");
  });

  it("renames a canvas only to a valid, unused id", async () => {
    const spy = vi.fn();
    render(
      <Panel
        spy={spy}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 }),
          makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 }),
        ]}
      />,
    );
    const id = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(id, { target: { value: "sea" } });
    expect(spy).not.toHaveBeenCalled();
    expect(id).toHaveAttribute("aria-invalid", "true");
    // A name gives its id (L8-7); one with no letter or digit gives none.
    fireEvent.change(id, { target: { value: "!!!" } });
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(id, { target: { value: "sun" } });
    expect(spy.mock.calls.at(-1)![0].map((c: Canvas) => c.id)).toEqual(["sun", "sea"]);
  });

  it("deletes the canvas being edited", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
    expect(spy).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("No canvases yet.")).toBeInTheDocument();
  });

  it("stops adding at 8 canvases", () => {
    const eight = Array.from({ length: 8 }, (_, i) => makeCanvas(`c${i}`, { row: 1, col: 1, rows: 1, cols: 1 }));
    render(<Panel spy={vi.fn()} initial={eight} />);
    expect(screen.getByRole("button", { name: "Add canvas" })).toBeDisabled();
  });

  it("shows the server's refusal and the canvas issues", () => {
    render(
      wrap(
        <CanvasesPanel
          canvases={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]}
          onChange={vi.fn()}
          gridRows={10}
          gridCols={16}
          board={PIXOO}
          issues={[{ canvas_id: "sky", path: "source", message: "nope.canvas is not defined" }]}
          error="shapes[0].x must be a number"
        />,
      ),
    );
    expect(screen.getByTestId("canvas-error")).toHaveTextContent("shapes[0].x must be a number");
    expect(screen.getByTestId("canvas-issues")).toHaveTextContent("sky · source: nope.canvas is not defined");
  });
});

// A2: the per-row shape editor is gone. Its field rules live on in the inspector,
// adding / reordering / deleting in Layers, and the JSON in the Source tab.
describe("shapes in Layers, the inspector and the JSON (A2)", () => {
  function Shapes({ spy, initial = [] }: { spy: (s: CanvasShape[]) => void; initial?: CanvasShape[] }) {
    const [shapes, setShapes] = useState<CanvasShape[]>(initial);
    const [selected, setSelected] = useState<number | null>(initial.length ? 0 : null);
    const change = (next: CanvasShape[]) => {
      spy(next);
      setShapes(next);
    };
    return wrap(
      <>
        <CanvasLayersList
          canvasId="sky"
          shapes={shapes}
          pixelsPainted={0}
          selected={selected}
          onSelect={setSelected}
          contentSize={[32, 16]}
          onChange={(c) => change(c.shapes)}
          onClearPixels={vi.fn()}
        />
        {selected !== null && shapes[selected] && (
          <CanvasShapeInspector
            shape={shapes[selected]}
            index={selected}
            onChange={(next) => change(shapes.map((s, i) => (i === selected ? next : s)))}
          />
        )}
      </>,
    );
  }

  it("adds a shape of the chosen kind in the canvas's middle, selected", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Shapes spy={spy} />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rectangle" }));
    expect(spy).toHaveBeenLastCalledWith([{ type: "rect", x: 12, y: 4, w: 8, h: 8, fill: "#ff0000" }]);
    expect(screen.getByLabelText("X *")).toHaveValue("12");
  });

  it("keeps numbers as numbers and {{…}} expressions as text", async () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "rect", x: 0, y: 0, w: 8, h: 8 }]} />);
    fireEvent.change(screen.getByLabelText("X *"), { target: { value: "12" } });
    expect(spy.mock.calls.at(-1)![0][0].x).toBe(12);
    fireEvent.change(screen.getByLabelText("Width *"), { target: { value: "{{weather.temp}}" } });
    expect(spy.mock.calls.at(-1)![0][0].w).toBe("{{weather.temp}}");
  });

  it("moves a shape up a layer from its row's menu", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const a: CanvasShape = { type: "rect", x: 0, y: 0, w: 1, h: 1 };
    const b: CanvasShape = { type: "circle", cx: 1, cy: 1, r: 1 };
    render(<Shapes spy={spy} initial={[a, b]} />);
    await user.click(screen.getByRole("button", { name: "Rectangle 1: more actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move up" }));
    expect(spy).toHaveBeenLastCalledWith([b, a]);
  });

  it("deletes a shape from its row's menu", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    const a: CanvasShape = { type: "rect", x: 0, y: 0, w: 1, h: 1 };
    const b: CanvasShape = { type: "circle", cx: 1, cy: 1, r: 1 };
    render(<Shapes spy={spy} initial={[a, b]} />);
    await user.click(screen.getByRole("button", { name: "Circle 1: more actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(spy).toHaveBeenLastCalledWith([a]);
  });

  it("preserves leading zeroes in numeric-looking text", () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "text", x: 0, y: 0, text: "HI", color: "white" }]} />);
    fireEvent.change(screen.getByLabelText("Text *"), { target: { value: "00123" } });
    expect(spy.mock.calls.at(-1)![0][0].text).toBe("00123");
  });

  it.each([true, false])("stores Only if %s as a boolean", async (value) => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "rect", x: 0, y: 0, w: 8, h: 8 }]} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Advanced" }));
    fireEvent.change(screen.getByLabelText("Only if"), { target: { value: String(value) } });
    expect(spy.mock.calls.at(-1)![0][0].if).toBe(value);
  });

  it("keeps Only if as text when it is an expression", async () => {
    const spy = vi.fn();
    render(<Shapes spy={spy} initial={[{ type: "rect", x: 0, y: 0, w: 8, h: 8 }]} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Advanced" }));
    fireEvent.change(screen.getByLabelText("Only if"), { target: { value: "{{weather.temp > 20}}" } });
    expect(spy.mock.calls.at(-1)![0][0].if).toBe("{{weather.temp > 20}}");
  });

  it("a shape added in Layers shows in the Source JSON and survives a whitespace edit there", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rectangle" }));
    await user.click(screen.getByRole("button", { name: "Source" }));
    const json = screen.getByLabelText<HTMLTextAreaElement>("Shapes JSON");
    expect(JSON.parse(json.value)).toHaveLength(1);
    fireEvent.change(json, { target: { value: `${json.value} ` } });
    expect(spy.mock.calls.at(-1)![0][0].content.shapes).toHaveLength(1);
  });

  it("an unfinished JSON draft stays while Layers edits the shapes", async () => {
    const user = userEvent.setup();
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    await user.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: "[{" } });
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rectangle" }));
    expect(screen.getByLabelText("Shapes JSON")).toHaveValue("[{");
  });

  function Json({ spy, initial = [] }: { spy: (s: CanvasShape[]) => void; initial?: CanvasShape[] }) {
    const [shapes, setShapes] = useState<CanvasShape[]>(initial);
    return wrap(
      <ShapesJsonEditor
        shapes={shapes}
        onInvalidChange={vi.fn()}
        onChange={(next) => {
          spy(next);
          setShapes(next);
        }}
      />,
    );
  }

  it.each(
    [null, 123, "rect", [], {}, { type: "unknown" }, { type: "toString" }, { type: ["rect"] }].map((entry) => ({
      entry,
    })),
  )("rejects an invalid JSON shape entry $entry without applying it", ({ entry }) => {
    const spy = vi.fn();
    const shape: CanvasShape = { type: "rect", x: 3, y: 0, w: 8, h: 8 };
    render(<Json spy={spy} initial={[shape]} />);
    fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: JSON.stringify([shape, entry]) } });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("edits as JSON, reporting invalid JSON without applying it", () => {
    const spy = vi.fn();
    render(<Json spy={spy} />);
    const json = screen.getByLabelText("Shapes JSON");
    fireEvent.change(json, { target: { value: "[{" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Not valid JSON");
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(json, { target: { value: '{"type": "rect"}' } });
    expect(screen.getByRole("alert")).toHaveTextContent("Shapes JSON must be a list.");
    fireEvent.change(json, {
      target: { value: '[{"type": "line", "x1": 0, "y1": 0, "x2": 3, "y2": 3, "stroke": "red"}]' },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(spy).toHaveBeenLastCalledWith([{ type: "line", x1: 0, y1: 0, x2: 3, y2: 3, stroke: "red" }]);
  });
});

describe("CanvasSourcePicker", () => {
  it("offers only plugin variables whose format is canvas", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(wrap(<CanvasSourcePicker source={null} onChange={onChange} />));
    await user.click(await screen.findByRole("combobox", { name: "Plugin canvas variable" }));
    const listbox = await screen.findByRole("listbox");
    const options = within(listbox)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["None", "art.canvas — Scene"]);
    await user.click(within(listbox).getByRole("option", { name: "art.canvas — Scene" }));
    expect(onChange).toHaveBeenLastCalledWith("{{art.canvas}}");
  });

  it("says so when no plugin offers a canvas variable", async () => {
    vi.mocked(api.getTemplateVariables).mockResolvedValue({ ...VARIABLES, variable_metadata: {} });
    render(wrap(<CanvasSourcePicker source={null} onChange={vi.fn()} />));
    await waitFor(() => expect(screen.getByTestId("canvas-source-empty")).toBeInTheDocument());
  });

  it("takes a typed expression", () => {
    const onChange = vi.fn();
    render(wrap(<CanvasSourcePicker source={null} onChange={onChange} />));
    fireEvent.change(screen.getByLabelText("Source expression"), { target: { value: "{{art.canvas}}" } });
    expect(onChange).toHaveBeenLastCalledWith("{{art.canvas}}");
  });
});
