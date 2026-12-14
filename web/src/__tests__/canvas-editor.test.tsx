/**
 * The page editor's pixel canvas panel (design PIXEL_CANVAS.md §5): the
 * canvases list, area / bleed / scale / text controls, the Draw tab's pixel
 * pad, the Shapes list + JSON editor, and the Source picker.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasDrawTab } from "@/components/canvas-editor/canvas-draw-tab";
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
    expect(screen.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Source expression")).toHaveValue("{{art.canvas}}");
  });

  it("opens mixed pixel and shape art in Draw without flattening the shapes", () => {
    const spy = vi.fn();
    const canvas = makeCanvas("mixed", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.content = {
      size: [2, 2],
      palette: { a: "#00ff00" },
      pixels: ["a.", ".."],
      shapes: [{ type: "rect", x: 0, y: 0, w: 1, h: 1, fill: "#ff0000" }],
    };
    render(<Panel spy={spy} initial={[canvas]} />);
    expect(screen.getByRole("tab", { name: "Draw" })).toHaveAttribute("aria-selected", "true");
    const pad = screen.getByRole("application");
    fireEvent.keyDown(pad, { key: "ArrowRight" });
    fireEvent.keyDown(pad, { key: " " });
    expect(spy.mock.calls.at(-1)![0][0].content.shapes).toEqual([
      { type: "rect", x: 0, y: 0, w: 1, h: 1, fill: "#ff0000" },
    ]);
  });

  it("keeps the Draw pad and brush when its canvas ID is renamed", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    const pad = screen.getByRole("application");
    fireEvent.change(screen.getByLabelText("Hex colour"), { target: { value: "#12ab34" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "renamed" } });
    expect(screen.getByRole("application")).toBe(pad);
    expect(screen.getByLabelText("Hex colour")).toHaveValue("#12ab34");
  });

  it("keeps an unfinished shapes JSON draft when visiting Draw and returning", async () => {
    // Complete tab transitions before returning so a quick click cannot mask an unmount.
    vi.stubGlobal("BASE_UI_ANIMATIONS_DISABLED", true);
    try {
      const user = userEvent.setup();
      render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
      // A2: the shapes' JSON is in Source.
      await user.click(screen.getByRole("tab", { name: "Source" }));
      fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: "[{" } });
      await user.click(screen.getByRole("tab", { name: "Draw" }));
      await user.click(screen.getByRole("tab", { name: "Source" }));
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
    await user.click(screen.getByRole("tab", { name: "Source" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Shapes JSON" }), { target: { value: "[{" } });
    const idInput = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(idInput, { target: { value: "renamed" } });
    expect(screen.getByRole("textbox", { name: "Name" })).toBe(idInput);
    await user.click(screen.getByRole("button", { name: "Edit canvas sea" }));
    expect(screen.getAllByRole("textbox", { name: "Name" })).toHaveLength(1);
    expect(screen.getByTestId("canvas-editor-renamed")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit canvas renamed" }));
    expect(screen.getByRole("tab", { name: "Source" })).toHaveAttribute("aria-selected", "true");
    expect(
      screen
        .getAllByRole("textbox", { name: "Shapes JSON" })
        .find((el) => el.closest("[data-testid='canvas-editor-renamed']")),
    ).toHaveValue("[{");
  });

  it("explains the Draw layer when stored shapes and a background are shown in the page preview", async () => {
    const user = userEvent.setup();
    const canvas = makeCanvas("poster", { row: 1, col: 1, rows: 2, cols: 2 });
    canvas.content = { background: "#123456", shapes: [{ type: "rect", x: 3, y: 0, w: 4, h: 4 }] };
    render(<Panel spy={vi.fn()} initial={[canvas]} />);
    await user.click(screen.getByRole("tab", { name: "Draw" }));
    expect(
      screen.getByText("Draw edits pixels only. The page preview shows the canvas background and shapes."),
    ).toBeVisible();
  });

  it("explains that Draw edits fallback pixels when a source is bound", async () => {
    const user = userEvent.setup();
    const canvas = { ...makeCanvas("live", { row: 1, col: 1, rows: 2, cols: 2 }), source: "{{art.canvas}}" };
    render(<Panel spy={vi.fn()} initial={[canvas]} />);
    await user.click(screen.getByRole("tab", { name: "Draw" }));
    expect(
      screen.getByText(
        "This canvas uses a source. Drawing edits its fallback pixels; the preview shows the source when available.",
      ),
    ).toBeVisible();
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
    await user.click(screen.getByRole("tab", { name: "Source" }));
    fireEvent.change(screen.getByLabelText("Shapes JSON"), { target: { value: "[{" } });
    await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
    await user.click(screen.getByRole("tab", { name: "Source" }));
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

  it("keeps the chosen brush colour when returning from Source", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    fireEvent.change(screen.getByLabelText("Hex colour"), { target: { value: "#12ab34" } });
    fireEvent.keyDown(screen.getByTestId("pixel-pad"), { key: " " });

    for (const [index, tab] of ["Source"].entries()) {
      await user.click(screen.getByRole("tab", { name: tab }));
      await waitFor(() => expect(screen.queryByRole("application")).not.toBeInTheDocument());
      await user.click(screen.getByRole("tab", { name: "Draw" }));
      expect(screen.getByLabelText("Hex colour")).toHaveValue("#12ab34");
      const pad = screen.getByTestId("pixel-pad");
      fireEvent.keyDown(pad, { key: "ArrowRight" });
      fireEvent.keyDown(pad, { key: " " });
      const content: CanvasContent = spy.mock.calls.at(-1)![0][0].content;
      expect(content.palette![content.pixels![0][0]]).toBe("#12ab34");
      expect(content.palette![content.pixels![0][index + 1]]).toBe("#12ab34");
    }
  });

  it("does not carry a deleted canvas's brush into the next canvas", async () => {
    const user = userEvent.setup();
    render(
      <Panel
        spy={vi.fn()}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 }),
          makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 }),
        ]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Hex colour"), { target: { value: "#12ab34" } });
    await user.click(screen.getByRole("button", { name: "Delete canvas sky" }));
    expect(screen.getByTestId("canvas-editor-sea")).toBeInTheDocument();
    expect(screen.getByLabelText("Hex colour")).toHaveValue("#ff0000");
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

describe("CanvasDrawTab (pixel pad)", () => {
  function Draw({ spy, initial = null }: { spy: (c: CanvasContent) => void; initial?: CanvasContent | null }) {
    const [content, setContent] = useState<CanvasContent | null>(initial);
    return (
      <CanvasDrawTab
        content={content}
        width={4}
        height={2}
        onContentChange={(c) => {
          spy(c);
          setContent(c);
        }}
      />
    );
  }

  it("paints from the keyboard: arrows move the cursor, Space paints, pixels + palette are written", () => {
    const spy = vi.fn();
    render(<Draw spy={spy} />);
    const pad = screen.getByRole("application", { name: "Pixel pad, 4 by 2 pixels" });
    pad.focus();
    fireEvent.keyDown(pad, { key: "ArrowRight" });
    fireEvent.keyDown(pad, { key: "ArrowDown" });
    fireEvent.keyDown(pad, { key: " " });
    const content: CanvasContent = spy.mock.calls.at(-1)![0];
    expect(content.size).toEqual([4, 2]);
    expect(content.pixels).toHaveLength(2);
    const key = content.pixels![1][1];
    expect(content.pixels).toEqual(["....", `.${key}..`]);
    expect(content.palette).toEqual({ [key]: "#ff0000" });
    expect(screen.getByTestId("pixel-pad-cursor")).toHaveTextContent("Pixel 2, 2: #ff0000");
  });

  it("paints with the pointer in the chosen colour", () => {
    const spy = vi.fn();
    render(<Draw spy={spy} />);
    fireEvent.change(screen.getByLabelText("Hex colour"), { target: { value: "#00ff00" } });
    const pad = screen.getByTestId("pixel-pad");
    // Zoom 8: pixel (2, 0) spans x 16..23.
    fireEvent.pointerDown(pad, { clientX: 17, clientY: 3, pointerId: 1 });
    fireEvent.pointerMove(pad, { clientX: 25, clientY: 3, pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    const content: CanvasContent = spy.mock.calls.at(-1)![0];
    const key = Object.keys(content.palette!)[0];
    expect(content.palette).toEqual({ [key]: "#00ff00" });
    expect(content.pixels).toEqual([`..${key}${key}`, "...."]);
  });

  it.each([
    { background: "a" },
    { shapes: [{ type: "rect" as const, x: 0, y: 0, w: 2, h: 2, fill: "a" }] },
    { shapes: [{ type: "text" as const, x: 0, y: 0, text: "Hi", color: "{{weather.color}}" }] },
  ])("preserves non-pixel palette references when painting and clearing: %j", (layer) => {
    const spy = vi.fn();
    render(<Draw spy={spy} initial={{ ...layer, palette: { a: "#00ff00" }, pixels: [] }} />);
    fireEvent.keyDown(screen.getByTestId("pixel-pad"), { key: " " });
    const painted: CanvasContent = spy.mock.calls.at(-1)![0];
    expect(painted.palette!.a).toBe("#00ff00");
    expect(painted.palette![painted.pixels![0][0]]).toBe("#ff0000");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(spy.mock.calls.at(-1)![0]).toMatchObject({ ...layer, palette: { a: "#00ff00" }, pixels: [] });
  });

  it("clears pixels while retaining expression-valued shape colors", () => {
    const spy = vi.fn();
    render(
      <Draw
        spy={spy}
        initial={{ background: "a", palette: { a: "{{weather.color}}", b: "#ff0000" }, pixels: ["b..."] }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(spy.mock.calls.at(-1)![0]).toMatchObject({ palette: { a: "{{weather.color}}" }, pixels: [] });
  });

  it("refuses painting when expression-referenced palette keys are exhausted", () => {
    const palette = Object.fromEntries(
      [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].map((key, i) => [
        key,
        `#0000${i.toString(16).padStart(2, "0")}`,
      ]),
    );
    const spy = vi.fn();
    render(<Draw spy={spy} initial={{ background: "{{weather.color}}", palette }} />);
    fireEvent.keyDown(screen.getByTestId("pixel-pad"), { key: " " });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("erases, fills and picks colours", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Draw spy={spy} initial={{ size: [4, 2], palette: { a: "#123456" }, pixels: ["a...", "...."] }} />);
    const pad = screen.getByTestId("pixel-pad");

    await user.click(screen.getByRole("button", { name: "Fill" }));
    fireEvent.pointerDown(pad, { clientX: 20, clientY: 3, pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    let content: CanvasContent = spy.mock.calls.at(-1)![0];
    const red = Object.entries(content.palette!).find(([, v]) => v === "#ff0000")![0];
    expect(content.pixels).toEqual([`a${red}${red}${red}`, red.repeat(4)]);

    await user.click(screen.getByRole("button", { name: "Pick colour" }));
    fireEvent.pointerDown(pad, { clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    expect(screen.getByLabelText("Hex colour")).toHaveValue("#123456");

    await user.click(screen.getByRole("button", { name: "Eraser" }));
    fireEvent.pointerDown(pad, { clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(pad, { pointerId: 1 });
    content = spy.mock.calls.at(-1)![0];
    expect(content.pixels![0][0]).toBe(".");
    expect(Object.values(content.palette!)).toEqual(["#ff0000"]);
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
    await user.click(screen.getByRole("tab", { name: "Source" }));
    const json = screen.getByLabelText<HTMLTextAreaElement>("Shapes JSON");
    expect(JSON.parse(json.value)).toHaveLength(1);
    fireEvent.change(json, { target: { value: `${json.value} ` } });
    expect(spy.mock.calls.at(-1)![0][0].content.shapes).toHaveLength(1);
  });

  it("an unfinished JSON draft stays while Layers edits the shapes", async () => {
    const user = userEvent.setup();
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]} />);
    await user.click(screen.getByRole("tab", { name: "Source" }));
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
