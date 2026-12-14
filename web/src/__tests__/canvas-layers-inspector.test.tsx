// Canvas stage A2: Layers (Figma 3.11, 4.16; keys 5.11) and the single-shape
// inspector (3.11, 3.12, 3.15, 4.11): every Layers action is one step and keeps
// focus off <body>; ƒ binds a field without typing braces; a bound field shows
// its value now and unbinds to it.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { CanvasLayersList, type LayerChange } from "@/components/canvas-editor/canvas-layers-list";
import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import { recordStep, undoStep } from "@/hooks/use-canvases-history";
import type { CanvasShape, StageShape } from "@/lib/api";

vi.mock("@/components/tiptap-template-editor/components/VariablePickerContent", () => ({
  VariablePickerContent: ({ onInsert }: { onInsert: (v: string) => void }) => (
    <button type="button" onClick={() => onInsert("{{weather.temp}}")}>
      weather.temp
    </button>
  ),
}));
vi.mock("@/components/variable-autocomplete-textarea", async () => {
  const React = await import("react");
  return {
    VariableAutocompleteTextarea: React.forwardRef<
      HTMLTextAreaElement,
      {
        value: string;
        onChange: (v: string) => void;
        id?: string;
        ariaInvalid?: boolean;
        ariaDescribedBy?: string;
        onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
      }
    >(function Field({ value, onChange, id, ariaInvalid, ariaDescribedBy, onKeyDown }, ref) {
      return (
        <textarea
          ref={ref}
          id={id}
          value={value}
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={ariaDescribedBy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
      );
    }),
  };
});

const RECT: CanvasShape = { type: "rect", x: 0, y: 0, w: 4, h: 4, fill: "#ff0000" };
const SUN: CanvasShape = { type: "circle", cx: 8, cy: 8, r: 3, fill: "#ffcc00", name: "Sun", if: "{{weather.is_day}}" };
const TEMP: CanvasShape = { type: "text", x: 2, y: 24, text: "{{weather.temp}}°F", color: "#ffffff" };

function Layers({
  initial,
  spy = vi.fn(),
  onSelect = vi.fn(),
  painted = 0,
  onClearPixels = vi.fn(),
  geometry,
}: {
  initial: CanvasShape[];
  spy?: (c: LayerChange) => void;
  onSelect?: (index: number | null) => void;
  painted?: number;
  onClearPixels?: () => void;
  geometry?: StageShape[];
}) {
  const [shapes, setShapes] = useState(initial);
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <CanvasLayersList
      canvasId="sky"
      shapes={shapes}
      geometry={geometry}
      pixelsPainted={painted}
      selected={selected}
      onSelect={(index) => {
        onSelect(index);
        setSelected(index);
      }}
      onChange={(change) => {
        spy(change);
        setShapes(change.shapes);
      }}
      onClearPixels={onClearPixels}
    />
  );
}

const rows = () => within(screen.getByRole("listbox")).getAllByRole("option");
const lastChange = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as LayerChange;

describe("Layers", () => {
  it("lists shapes top first", () => {
    render(<Layers initial={[RECT, SUN, TEMP]} />);
    expect(rows().map((row) => row.dataset.layerIndex)).toEqual(["2", "1", "0"]);
  });

  it("names a shape by its type and text or variable", () => {
    render(<Layers initial={[TEMP]} />);
    expect(screen.getByText("Text · {{weather.temp}}°F")).toBeInTheDocument();
  });

  it("names a shape by its name when it has one", () => {
    render(<Layers initial={[SUN]} />);
    expect(screen.getByText("Sun")).toBeInTheDocument();
  });

  it("names a plain shape by its type and number", () => {
    render(<Layers initial={[RECT, RECT]} />);
    expect(screen.getByText("Rectangle 2")).toBeInTheDocument();
  });

  it("the eye hides a shape with hidden, leaving its if alone", async () => {
    const spy = vi.fn();
    render(<Layers initial={[SUN]} spy={spy} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Hide Sun" }));
    expect(lastChange(spy).shapes[0]).toEqual({ ...SUN, hidden: true });
  });

  it("the eye shows a hidden shape again by removing hidden", async () => {
    const spy = vi.fn();
    render(<Layers initial={[{ ...SUN, hidden: true }]} spy={spy} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Show Sun" }));
    expect(lastChange(spy).shapes[0]).toEqual(SUN);
  });

  it("Alt+↓ moves the shape down a layer and keeps it selected", () => {
    const spy = vi.fn();
    const onSelect = vi.fn();
    render(<Layers initial={[RECT, SUN]} spy={spy} onSelect={onSelect} />);
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown", altKey: true });
    expect(lastChange(spy).shapes).toEqual([SUN, RECT]);
    expect(onSelect).toHaveBeenLastCalledWith(0);
  });

  it("Enter selects the row under the cursor", () => {
    const onSelect = vi.fn();
    render(<Layers initial={[RECT, SUN]} onSelect={onSelect} />);
    const list = screen.getByRole("listbox");
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.keyDown(list, { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith(0);
  });

  it("Space hides the row under the cursor", () => {
    const spy = vi.fn();
    render(<Layers initial={[RECT]} spy={spy} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: " " });
    expect(lastChange(spy).shapes[0]).toEqual({ ...RECT, hidden: true });
  });

  it("a rename is trimmed", async () => {
    const spy = vi.fn();
    render(<Layers initial={[RECT]} spy={spy} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Name of Rectangle 1" });
    fireEvent.change(field, { target: { value: "  Progress track  " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(lastChange(spy).shapes[0]).toEqual({ ...RECT, name: "Progress track" });
  });

  it("an empty rename removes the name", () => {
    const spy = vi.fn();
    render(<Layers initial={[SUN]} spy={spy} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Name of Sun" });
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.keyDown(field, { key: "Enter" });
    const { name: _name, ...unnamed } = SUN;
    expect(lastChange(spy).shapes[0]).toEqual(unnamed);
  });

  it("a rename with a line break is refused", () => {
    const spy = vi.fn();
    render(<Layers initial={[RECT]} spy={spy} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Name of Rectangle 1" });
    fireEvent.change(field, { target: { value: "a b" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText("A name is one line, without control characters.")).toBeInTheDocument();
  });

  it("Delete moves focus to the next row", async () => {
    render(<Layers initial={[RECT, SUN]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sun: more actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await act(async () => {});
    expect(rows()).toHaveLength(1);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("Duplicate moves focus to the copy", async () => {
    render(<Layers initial={[RECT]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Rectangle 1: more actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
    await act(async () => {});
    expect(document.activeElement).toBe(rows()[0]);
    expect(rows()[0].dataset.layerIndex).toBe("1");
  });

  it("the Pixels row has no eye and no drag handle", () => {
    render(<Layers initial={[RECT]} painted={12} />);
    const pixels = document.querySelector<HTMLElement>('[data-slot="canvas-pixels-row"]')!;
    expect(pixels).toHaveTextContent("12 painted · always on top");
    expect(pixels.querySelector('[data-slot="canvas-layer-eye"]')).toBeNull();
    expect(pixels.querySelector('[data-slot="canvas-layer-grip"]')).toBeNull();
  });

  it("the Pixels row's Clear clears the pixels", async () => {
    const onClearPixels = vi.fn();
    render(<Layers initial={[]} painted={3} onClearPixels={onClearPixels} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Clear" }));
    expect(onClearPixels).toHaveBeenCalledTimes(1);
  });

  it("flags a shape drawn partly outside the canvas", () => {
    render(
      <Layers
        initial={[RECT]}
        geometry={[
          {
            index: 0,
            instance: null,
            type: "rect",
            values: {},
            box: { x: -2, y: 0, w: 4, h: 4 },
            clipped: true,
            filled: true,
            stroked: false,
            skipped: null,
          },
        ]}
      />,
    );
    expect(rows()[0]).toHaveTextContent("Outside the canvas");
  });
});

function Inspector({
  initial,
  spy = vi.fn(),
  geometry,
}: {
  initial: CanvasShape;
  spy?: (s: CanvasShape) => void;
  geometry?: StageShape[];
}) {
  const [shape, setShape] = useState(initial);
  return (
    <CanvasShapeInspector
      shape={shape}
      index={0}
      geometry={geometry}
      onChange={(next) => {
        spy(next);
        setShape(next);
      }}
    />
  );
}
const lastShape = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as CanvasShape;

describe("the shape inspector", () => {
  it("Align writes align", async () => {
    const spy = vi.fn();
    render(<Inspector initial={{ type: "text", x: 2, y: 2, text: "HI", color: "#fff" }} spy={spy} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Right" }));
    expect(lastShape(spy)).toMatchObject({ align: "right" });
  });

  it("ƒ binds a number field to a variable without typing braces", async () => {
    const spy = vi.fn();
    render(<Inspector initial={RECT} spy={spy} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Use a variable for Width" }));
    await user.click(await screen.findByRole("button", { name: "weather.temp" }));
    expect(lastShape(spy)).toMatchObject({ w: "{{weather.temp}}" });
  });

  it("a bound field shows its value now", () => {
    render(
      <Inspector
        initial={{ ...RECT, w: "{{progress.width}}" }}
        geometry={[
          {
            index: 0,
            instance: null,
            type: "rect",
            values: { x: 0, y: 0, w: 62, h: 4 },
            box: { x: 0, y: 0, w: 62, h: 4 },
            clipped: false,
            filled: true,
            stroked: false,
            skipped: null,
          },
        ]}
      />,
    );
    expect(screen.getByText("= 62 now")).toBeInTheDocument();
  });

  it("Unbind sets the value it shows now", async () => {
    const spy = vi.fn();
    render(
      <Inspector
        initial={{ ...RECT, w: "{{progress.width}}" }}
        spy={spy}
        geometry={[
          {
            index: 0,
            instance: null,
            type: "rect",
            values: { x: 0, y: 0, w: 62, h: 4 },
            box: { x: 0, y: 0, w: 62, h: 4 },
            clipped: false,
            filled: true,
            stroked: false,
            skipped: null,
          },
        ]}
      />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Unbind" }));
    expect(lastShape(spy)).toMatchObject({ w: 62 });
  });

  it("text bound to a variable says what it shows now", () => {
    render(
      <Inspector
        initial={TEMP}
        geometry={[
          {
            index: 0,
            instance: null,
            type: "text",
            values: { text: "64°F" },
            box: { x: 2, y: 24, w: 23, h: 7 },
            clipped: false,
            filled: true,
            stroked: false,
            skipped: null,
          },
        ]}
      />,
    );
    expect(screen.getByText("Shows “64°F” now")).toBeInTheDocument();
  });
});

describe("the phone's peek inspector", () => {
  it("the stepper changes the picked field", async () => {
    const spy = vi.fn();
    render(<CanvasShapeInspector shape={RECT} index={0} touch onChange={spy} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Width 4" }));
    await user.click(screen.getByRole("button", { name: "Increase Width" }));
    expect(spy).toHaveBeenLastCalledWith({ ...RECT, w: 5 }, expect.objectContaining({ key: "step:0:w" }));
  });
});

describe("the canvases history keeps the selected shape", () => {
  it("Undo puts back the shape that was selected", () => {
    const before = [{ id: "c", area: { row: 1, col: 1, rows: 1, cols: 1 } }];
    const after = [{ ...before[0], text: "flow" as const }];
    const history = recordStep(
      { past: [], future: [] },
      { before, after, selection: { activeId: "c", selected: false, shapeIndex: 2 }, now: 0 },
    );
    const step = undoStep(history, after, { activeId: "c", selected: false, shapeIndex: null });
    expect(step?.restore.selection).toEqual({ activeId: "c", selected: false, shapeIndex: 2 });
  });
});

describe("focus never drops to <body> (FABLE-2708 must-fix 8)", () => {
  const bound = (): StageShape[] => [
    {
      index: 0,
      instance: null,
      type: "rect",
      values: { x: 0, y: 0, w: 62, h: 4 },
      box: { x: 0, y: 0, w: 62, h: 4 },
      clipped: false,
      filled: true,
      stroked: false,
      skipped: null,
    },
  ];

  it("after a variable is picked from ƒ: on the bound field's Edit formula", async () => {
    render(<Inspector initial={RECT} geometry={bound()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Use a variable for Width" }));
    await user.click(await screen.findByRole("button", { name: "weather.temp" }));
    await act(async () => {});
    const cell = document.querySelector('[data-field="w"]')!;
    expect(document.activeElement).toBe(within(cell as HTMLElement).getByRole("button", { name: "Edit formula" }));
  });

  it("after Unbind: on the field", async () => {
    render(<Inspector initial={{ ...RECT, w: "{{progress.width}}" }} geometry={bound()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Unbind" }));
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByLabelText("Width *"));
  });

  it("after Edit formula: on the field it shows", async () => {
    render(<Inspector initial={{ ...RECT, w: "{{progress.width}}" }} geometry={bound()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Edit formula" }));
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByLabelText("Width *"));
  });

  it("after the Pixels row's Clear: on the Layers list", async () => {
    function Painted() {
      const [painted, setPainted] = useState(4);
      return (
        <CanvasLayersList
          canvasId="sky"
          shapes={[RECT]}
          pixelsPainted={painted}
          selected={null}
          onSelect={vi.fn()}
          onChange={vi.fn()}
          onClearPixels={() => setPainted(0)}
        />
      );
    }
    render(<Painted />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Clear" }));
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByRole("listbox"));
  });

  it("a rename starts with the old name selected, so typing replaces it", () => {
    render(<Layers initial={[SUN]} />);
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name of Sun" });
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
  });
});

// Canvas stage B (3.12): the Text tool's text, typed in the inspector's Text field.
describe("a text being typed in the inspector (canvas stage B)", () => {
  const TEXT: CanvasShape = { type: "text", x: 4, y: 2, text: "Now ok", color: "#ffffff" };

  it("a variable picked after { lands at the caret", async () => {
    const onChange = vi.fn();
    render(<CanvasShapeInspector shape={TEXT} index={0} onChange={onChange} textEditing />);
    const field = screen.getByLabelText("Text") as HTMLTextAreaElement;
    field.focus();
    field.setSelectionRange(4, 4);
    fireEvent.keyDown(field, { key: "{" });
    await userEvent.setup().click(await screen.findByRole("button", { name: "weather.temp" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ text: "Now {{weather.temp}}ok" }), undefined);
  });

  it("Enter commits the text", () => {
    const onTextCommit = vi.fn();
    render(<CanvasShapeInspector shape={TEXT} index={0} onChange={vi.fn()} textEditing onTextCommit={onTextCommit} />);
    fireEvent.keyDown(screen.getByLabelText("Text"), { key: "Enter" });
    expect(onTextCommit).toHaveBeenCalledTimes(1);
  });

  it("Enter in a text that isn't being typed commits nothing", () => {
    const onTextCommit = vi.fn();
    render(<CanvasShapeInspector shape={TEXT} index={0} onChange={vi.fn()} onTextCommit={onTextCommit} />);
    fireEvent.keyDown(screen.getByLabelText("Text *"), { key: "Enter" });
    expect(onTextCommit).not.toHaveBeenCalled();
  });

  it("says how many characters fit before the canvas's edge", () => {
    render(<CanvasShapeInspector shape={TEXT} index={0} onChange={vi.fn()} contentSize={[40, 24]} />);
    expect(screen.getByText("6 characters fit before the edge")).toBeInTheDocument();
  });

  it("keeps a text's lines from Source JSON while its last line is typed", () => {
    const onChange = vi.fn();
    const lines: CanvasShape = { ...TEXT, text: "A\n\nB" };
    render(<CanvasShapeInspector shape={lines} index={0} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Text *"), { target: { value: "A\n\nBC" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ text: "A\n\nBC" }), undefined);
  });

  it("refuses a newly typed line break in a text that has lines", () => {
    const onChange = vi.fn();
    const lines: CanvasShape = { ...TEXT, text: "A\n\nB" };
    render(<CanvasShapeInspector shape={lines} index={0} onChange={onChange} />);
    const field = screen.getByLabelText("Text *");
    fireEvent.change(field, { target: { value: "A\n\nB\nC" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(field).toHaveValue("A\n\nB");
  });
});
