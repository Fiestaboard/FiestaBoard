/**
 * FABLE-WALK-8, pack LED-B2 (canvases): a click on a canvas never puts the
 * caret in its name (L8-3); Add canvas starts where there is no text, and a
 * canvas that hides text says which (L8-2); the form's words (L8-7); the
 * phone bar drives the form through its handle (FOLLOWUPS-WAVE2), and a
 * shrunken size comes back with the start that shrank it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CanvasBoardLine, coveredText, placeNewCanvas } from "@/components/canvas-editor/canvas-placement";
import { CanvasesPanel, type CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import type { StageTool } from "@/components/canvas-editor/canvas-stage";
import { CanvasTouchBar } from "@/components/canvas-touch-bar";
import type { Canvas, TemplateVariables } from "@/lib/api";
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

const PIXOO = { width: 64, height: 64, font: "3x5" as const };

/** Four lines of text on a 10 × 16 page, rows 1–4. */
const FOUR_LINES = ["GOOD MORNING", "WEATHER 72F SUN", "BUS 5 MIN", "TRASH DAY", "", "", "", "", "", ""];

function Panel({
  initial = [],
  spy,
  lines,
  handle,
}: {
  initial?: Canvas[];
  spy: (c: Canvas[]) => void;
  lines?: CanvasBoardLine[];
  handle?: React.Ref<CanvasesPanelHandle>;
}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <input aria-label="Template editor" />
      {/* The page's one canvases history (canvas stage R1), as PageBuilder holds it. */}
      <CanvasesHistoryHost initial={initial} spy={spy}>
        {(hosted) => (
          <CanvasesPanel
            ref={handle}
            {...hosted}
            templateLines={lines}
            gridRows={10}
            gridCols={16}
            board={PIXOO}
            issues={[]}
            error={null}
          />
        )}
      </CanvasesHistoryHost>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTemplateVariables).mockResolvedValue(NO_VARIABLES);
});

describe("L8-3 · selecting a canvas moves no focus", () => {
  it("activateCanvas selects the canvas and leaves document.activeElement where it was", async () => {
    const handle = createRef<CanvasesPanelHandle>();
    const spy = vi.fn();
    render(
      <Panel
        spy={spy}
        handle={handle}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 }),
          makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 }),
        ]}
      />,
    );
    const template = screen.getByRole("textbox", { name: "Template editor" });
    template.focus();
    act(() => handle.current!.activateCanvas("sea"));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("sea");
    expect(document.activeElement).toBe(template);

    // What the walk typed after the click: it stays out of the canvas's name.
    await userEvent.setup().keyboard("XYZ");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("L8-2 · Add canvas covers no text when it can", () => {
  it("places the new canvas below a page with text in rows 1–4", async () => {
    const spy = vi.fn();
    render(<Panel spy={spy} lines={FOUR_LINES} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Add canvas" }));
    const area = spy.mock.calls.at(-1)![0][0].area;
    expect(area.row).toBeGreaterThanOrEqual(5);
    expect(coveredText(area, FOUR_LINES)).toBeNull();
  });

  it("handle.add(lines) uses the lines it is given and returns the new id", () => {
    const handle = createRef<CanvasesPanelHandle>();
    const spy = vi.fn();
    render(<Panel spy={spy} handle={handle} />);
    let id: string | null = null;
    act(() => {
      id = handle.current!.add(FOUR_LINES);
    });
    expect(id).toBe("canvas1");
    expect(spy.mock.calls.at(-1)![0][0].area.row).toBeGreaterThanOrEqual(5);
  });

  it("says which text a Hide canvas covers and Flow around frees it", async () => {
    const spy = vi.fn();
    render(<Panel spy={spy} lines={FOUR_LINES} initial={[makeCanvas("logo", { row: 1, col: 1, rows: 3, cols: 8 })]} />);
    const line = screen.getByTestId("canvas-covers");
    expect(line).toHaveTextContent("Covers “GOOD MOR…” on lines 1–3");
    await userEvent.setup().click(within(line).getByRole("button", { name: "Flow around" }));
    expect(spy.mock.calls.at(-1)![0][0].text).toBe("flow");
    expect(screen.queryByTestId("canvas-covers")).not.toBeInTheDocument();
  });

  it("says nothing when the canvas covers no text", () => {
    render(
      <Panel spy={vi.fn()} lines={FOUR_LINES} initial={[makeCanvas("logo", { row: 6, col: 1, rows: 3, cols: 8 })]} />,
    );
    expect(screen.queryByTestId("canvas-covers")).not.toBeInTheDocument();
  });
});

describe("canvas placement", () => {
  it("on the walk's four-line page starts beside the short fourth line, covering nothing", () => {
    // 507:81864 captions this page "Row 5, Column 1", but by its own rule (rows
    // first, then columns, the first 7 × 16 with no text) rows 4–10 are clear
    // from Column 7: `Fourth` ends at Column 6. FABLE-2702 asks for the rule.
    const lines = ["Line one of text here", "Second row of words", "Third row is here too", "Fourth"];
    const area = placeNewCanvas({ lines, rows: 13, cols: 32 });
    expect(area).toEqual({ row: 4, col: 7, rows: 7, cols: 16 });
    expect(coveredText(area, lines, 32)).toBeNull();
  });

  it("falls back to Row 1, Column 1 when no 7 × 16 place is clear, and says what it covers", () => {
    const lines = [
      "Good morning Maya",
      "and Sam",
      "Have a good one",
      "",
      "                    Sat 12 Dec",
      "",
      "",
      "Bus 14 to school         7:42",
      "Soccer practice          4:30",
      "Dinner: ramen            6:30",
      "Trash goes out tonight",
      "Dishwasher: Sam's turn",
      "Lights out               9:00",
    ];
    const area = placeNewCanvas({ lines, rows: 13, cols: 32 });
    expect(area).toEqual({ row: 1, col: 1, rows: 7, cols: 16 });
    expect(coveredText(area, lines)).toEqual({ text: "Good mor", first: 1, last: 3 });
  });

  it("counts a colour code as one tile and a variable as filling the rest of its row", () => {
    expect(coveredText({ row: 1, col: 3, rows: 1, cols: 2 }, ["{63}{63}AB"])).toEqual({
      text: "AB",
      first: 1,
      last: 1,
    });
    expect(coveredText({ row: 1, col: 10, rows: 1, cols: 2 }, ["HI {{weather.temp}}"])).not.toBeNull();
  });
});

describe("L8-7 · the form's words", () => {
  it("names the canvas with Name and derives its id", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "My Logo" } });
    expect(spy.mock.calls.at(-1)![0][0].id).toBe("my-logo");
    expect(name).toHaveValue("My Logo");
    expect(name).toHaveAccessibleDescription("Saved as “my-logo”");
  });

  it("offers Delete as a quiet button beside the canvases, not a filled red one", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    const del = screen.getByRole("button", { name: "Delete canvas sky" });
    expect(del).not.toHaveAttribute("data-variant", "destructive");
    expect(screen.getByRole("group", { name: "Canvases" }).parentElement).toContainElement(del);
  });
});

describe("FOLLOWUPS-WAVE2 · the shrunken size comes back with the start", () => {
  it("Column back to 1 after Column 12 gives the 16 columns back", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 7, cols: 16 })]} />);
    const column = screen.getByLabelText("Column");
    fireEvent.change(column, { target: { value: "12" } });
    expect(spy.mock.calls.at(-1)![0][0].area.cols).toBe(5);
    fireEvent.change(column, { target: { value: "1" } });
    expect(spy.mock.calls.at(-1)![0][0].area).toEqual({ row: 1, col: 1, rows: 7, cols: 16 });
  });
});

describe("FOLLOWUPS-WAVE2 · the panel's handle opens Source", () => {
  it("showTab opens the selected canvas's Source (painting is on the stage since C)", () => {
    const handle = createRef<CanvasesPanelHandle>();
    render(<Panel spy={vi.fn()} handle={handle} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    act(() => handle.current!.showTab("source"));
    expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-expanded", "true");
  });

  it("activeId names the selected canvas", () => {
    const handle = createRef<CanvasesPanelHandle>();
    render(<Panel spy={vi.fn()} handle={handle} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    expect(handle.current!.activeId()).toBe("sky");
  });
});

describe("the phone's canvas bar drives the form through the panel's handle (canvas stage A1)", () => {
  const controls = () => ({
    current: {
      activateCanvas: vi.fn(),
      add: vi.fn(),
      showTab: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      activeId: () => "sky",
    },
  });

  // Canvas stage C (4.15): Brush paints on the board itself; no sheet covers it.
  const bar = (tool: StageTool, onToolChange = vi.fn(), onOpenSheet = vi.fn()) =>
    render(
      <CanvasTouchBar
        controls={controls()}
        tool={tool}
        onToolChange={onToolChange}
        sheet={null}
        onOpenSheet={onOpenSheet}
        onAddCanvas={vi.fn()}
        canAddCanvas
        onToggleLayers={vi.fn()}
        onToggleShapes={vi.fn()}
      />,
    );

  it("Brush arms the brush on the board", async () => {
    const onToolChange = vi.fn();
    bar("select", onToolChange);
    await userEvent.setup().click(screen.getByRole("button", { name: "Brush" }));
    expect(onToolChange).toHaveBeenLastCalledWith("brush");
  });

  it("Brush opens no sheet over the board", async () => {
    const onOpenSheet = vi.fn();
    bar("select", vi.fn(), onOpenSheet);
    await userEvent.setup().click(screen.getByRole("button", { name: "Brush" }));
    expect(onOpenSheet).not.toHaveBeenCalledWith("draw", expect.anything());
    expect(onOpenSheet).toHaveBeenLastCalledWith(null);
  });

  it("a second tap on Brush puts the brush down", async () => {
    const onToolChange = vi.fn();
    bar("brush", onToolChange);
    await userEvent.setup().click(screen.getByRole("button", { name: "Brush" }));
    expect(onToolChange).toHaveBeenLastCalledWith("select");
  });

  it("More holds Eraser, Fill and Pick colour", async () => {
    const onToolChange = vi.fn();
    bar("brush", onToolChange);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fill" }));
    expect(onToolChange).toHaveBeenLastCalledWith("fill");
  });

  it("Select is the stage's tool: it closes a sheet and marks itself pressed", async () => {
    const onOpenSheet = vi.fn();
    const onToolChange = vi.fn();
    render(
      <CanvasTouchBar
        controls={controls()}
        tool="select"
        onToolChange={onToolChange}
        sheet={null}
        onOpenSheet={onOpenSheet}
        onAddCanvas={vi.fn()}
        canAddCanvas
        onToggleLayers={vi.fn()}
        onToggleShapes={vi.fn()}
      />,
    );
    const select = screen.getByRole("button", { name: "Select" });
    expect(select).toHaveAttribute("aria-pressed", "true");
    await userEvent.setup().click(select);
    expect(onOpenSheet).toHaveBeenLastCalledWith(null);
    expect(onToolChange).toHaveBeenLastCalledWith("select");
  });
});

// FABLE-2702 review: must-fixes 1, 2 and 4.
describe("FABLE-2702 · placement scans cells, rows first, as the board draws them", () => {
  it("takes Row 1, Column 13 beside the frame's three short lines (507:81864)", () => {
    const lines = ["Good morning", "Maya and Sam", "Sat 12 Dec"];
    expect(placeNewCanvas({ lines, rows: 13, cols: 32 })).toEqual({ row: 1, col: 13, rows: 7, cols: 16 });
  });

  it("puts a list L1…L13 beside it, covering none of it", () => {
    const lines = Array.from({ length: 13 }, (_, i) => `L${i + 1}`);
    const area = placeNewCanvas({ lines, rows: 13, cols: 32 });
    // Rows 1–7 hold L1…L7, two tiles each: Column 3 is the first clear one.
    expect(area).toEqual({ row: 1, col: 3, rows: 7, cols: 16 });
    expect(coveredText(area, lines)).toBeNull();
  });

  it("reads a right-aligned line where the board draws it", () => {
    const lines = [{ text: "Sat 12 Dec", alignment: "right" as const }];
    // Columns 23–32 hold the text, so Column 1 is clear.
    expect(placeNewCanvas({ lines, rows: 4, cols: 32 })).toEqual({ row: 1, col: 1, rows: 2, cols: 16 });
    expect(coveredText({ row: 1, col: 17, rows: 1, cols: 16 }, lines, 32)).toEqual({
      text: "Sat 12 D",
      first: 1,
      last: 1,
    });
    expect(coveredText({ row: 1, col: 1, rows: 1, cols: 16 }, lines, 32)).toBeNull();
  });

  it("centres a line as core does (the odd space on the right)", () => {
    // 32 − 3 = 29 spaces: 14 on the left, so "ABC" is columns 15–17.
    const lines = [{ text: "ABC", alignment: "center" as const }];
    expect(coveredText({ row: 1, col: 1, rows: 1, cols: 14 }, lines, 32)).toBeNull();
    expect(coveredText({ row: 1, col: 15, rows: 1, cols: 1 }, lines, 32)).toEqual({ text: "A", first: 1, last: 1 });
  });
});

/** One canvases edit from the form: the area a row down (painting is on the stage since C). */
function stepRow() {
  fireEvent.click(screen.getByRole("button", { name: "Increase Row" }));
}

describe("FABLE-2702 · Ctrl+Z on the canvas surface is the canvas's", () => {
  it("an edit, then Ctrl+Z on a form control: the edit is gone and the key goes no further", () => {
    const spy = vi.fn();
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    try {
      render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
      stepRow();
      expect(spy.mock.calls.at(-1)![0][0].area.row).toBe(2);
      const step = screen.getByRole("button", { name: "Increase Row" });
      step.focus();
      expect(fireEvent.keyDown(step, { key: "z", ctrlKey: true })).toBe(false);
      expect(spy.mock.calls.at(-1)![0][0].area.row).toBe(1);
      expect(outside).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", outside);
    }
  });

  it("Ctrl+Shift+Z on a form control redoes the edit", () => {
    const spy = vi.fn();
    render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    stepRow();
    const step = screen.getByRole("button", { name: "Increase Row" });
    fireEvent.keyDown(step, { key: "z", ctrlKey: true });
    fireEvent.keyDown(step, { key: "z", ctrlKey: true, shiftKey: true });
    expect(spy.mock.calls.at(-1)![0][0].area.row).toBe(2);
  });

  it("leaves Ctrl+Z in the Name field to the field", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(fireEvent.keyDown(name, { key: "z", ctrlKey: true })).toBe(true);
  });

  it("handle.undo takes back the last canvases edit", () => {
    const handle = createRef<CanvasesPanelHandle>();
    const spy = vi.fn();
    render(<Panel spy={spy} handle={handle} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    stepRow();
    act(() => handle.current!.undo());
    expect(spy.mock.calls.at(-1)![0][0].area.row).toBe(1);
  });
});

describe("FABLE-2702 · focus never drops to the page", () => {
  it("Flow around in the line moves focus to the Flow around toggle", async () => {
    render(
      <Panel spy={vi.fn()} lines={FOUR_LINES} initial={[makeCanvas("logo", { row: 1, col: 1, rows: 3, cols: 8 })]} />,
    );
    await userEvent.setup().click(within(screen.getByTestId("canvas-covers")).getByRole("button"));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toHaveAttribute("data-text-mode", "flow");
  });

  it("activateCanvas from a control that went away focuses the canvas's chip, not a field", () => {
    const handle = createRef<CanvasesPanelHandle>();
    render(
      <Panel
        spy={vi.fn()}
        handle={handle}
        initial={[
          makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 }),
          makeCanvas("sea", { row: 2, col: 1, rows: 1, cols: 1 }),
        ]}
      />,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => handle.current!.activateCanvas("sea"));
    expect(screen.getByRole("button", { name: "Edit canvas sea" })).toHaveFocus();
  });

  it("deleting the last canvas moves focus to Add canvas", async () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Delete canvas sky" }));
    expect(screen.getByRole("button", { name: "Add canvas" })).toHaveFocus();
  });
});
