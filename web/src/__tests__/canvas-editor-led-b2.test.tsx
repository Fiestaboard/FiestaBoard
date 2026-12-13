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

import { CanvasAreaPicker } from "@/components/canvas-editor/canvas-area-picker";
import { type CanvasBoardLine, coveredText, placeNewCanvas } from "@/components/canvas-editor/canvas-placement";
import { CanvasesPanel, type CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import { CanvasTouchBar } from "@/components/canvas-touch-bar";
import type { Canvas, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";
import { makeCanvas } from "@/lib/canvas-editing";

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
  const [canvases, setCanvases] = useState<Canvas[]>(initial);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <input aria-label="Template editor" />
      <CanvasesPanel
        ref={handle}
        canvases={canvases}
        onChange={(next) => {
          spy(next);
          setCanvases(next);
        }}
        templateLines={lines}
        gridRows={10}
        gridCols={16}
        board={PIXOO}
        issues={[]}
        error={null}
      />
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

  it("names the pad's tools in words and says what Ctrl+Z undoes", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    expect(screen.getByRole("button", { name: "Pick colour" })).toBeInTheDocument();
    expect(screen.getByTestId("canvas-tool-rail")).toHaveAttribute("data-labelled", "");
    expect(screen.getByText(/Ctrl\+Z undoes the last stroke|⌘Z undoes the last stroke/)).toBeInTheDocument();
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

describe("FOLLOWUPS-WAVE2 · the panel's handle drives tabs and tools", () => {
  it("showTab and selectTool switch the form's tab and the rail's tool", () => {
    const handle = createRef<CanvasesPanelHandle>();
    render(<Panel spy={vi.fn()} handle={handle} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    act(() => handle.current!.showTab("shapes"));
    expect(screen.getByRole("tab", { name: "Shapes" })).toHaveAttribute("aria-selected", "true");
    act(() => {
      handle.current!.showTab("draw");
      handle.current!.selectTool("eraser");
    });
    expect(screen.getByRole("tab", { name: "Draw" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Eraser" })).toHaveAttribute("aria-pressed", "true");
    expect(handle.current!.activeId()).toBe("sky");
  });
});

describe("L8-4 · the canvas bar starts right of the nav rail", () => {
  let main: HTMLElement;
  beforeEach(() => {
    main = document.createElement("main");
    main.id = "main-content";
    main.getBoundingClientRect = () => ({ left: 72, top: 0, right: 900, bottom: 1180 }) as DOMRect;
    document.body.appendChild(main);
  });
  afterEach(() => main.remove());

  it("takes the text bar's box: the content column's left edge and its layer", () => {
    render(<CanvasTouchBar panel={null} pan={false} onPanChange={vi.fn()} onAddText={() => false} />);
    const bar = screen.getByRole("toolbar", { name: "Canvas tools" });
    expect(bar.style.left).toBe("72px");
    expect(bar.className).toContain("z-[var(--z-mobile-menu)]");
    expect(bar.className).not.toContain("inset-x-0");
  });

  it("drives the form through the panel's handle when it has one", async () => {
    const controls = {
      current: {
        activateCanvas: vi.fn(),
        add: vi.fn(),
        showTab: vi.fn(),
        selectTool: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        activeId: () => "sky",
      },
    };
    render(
      <CanvasTouchBar panel={null} controls={controls} pan={false} onPanChange={vi.fn()} onAddText={() => false} />,
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Shapes" }));
    expect(controls.current.showTab).toHaveBeenCalledWith("shapes");
    await userEvent.setup().click(screen.getByRole("button", { name: "Brush" }));
    expect(controls.current.showTab).toHaveBeenCalledWith("draw");
    expect(controls.current.selectTool).toHaveBeenCalledWith("brush");
  });
});

describe("L8-7 · the area picker draws the selection in the brand colour", () => {
  it("strokes and fills the selected canvas with --primary, not blue-violet", () => {
    document.documentElement.style.setProperty("--primary", "#f5a623");
    const strokes: string[] = [];
    const fills: string[] = [];
    const ctx = {
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      set strokeStyle(value: string) {
        strokes.push(value);
      },
      set fillStyle(value: string) {
        fills.push(value);
      },
      globalAlpha: 1,
      lineWidth: 1,
      font: "",
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    try {
      render(
        <CanvasAreaPicker
          rows={4}
          cols={4}
          canvases={[makeCanvas("sky", { row: 1, col: 1, rows: 2, cols: 2 })]}
          activeId="sky"
          onAreaChange={vi.fn()}
        />,
      );
      expect(strokes).toContain("#f5a623");
      expect(fills).toContain("#f5a623");
      expect([...strokes, ...fills].join(" ")).not.toMatch(/818cf8|99,102,241/);
    } finally {
      getContext.mockRestore();
      document.documentElement.style.removeProperty("--primary");
    }
  });
});

describe("L8-2 · the area picker shows where the text is", () => {
  it("draws the page's text cells grey, so the empty room is visible before a drag", () => {
    const rects: [string, number, number][] = [];
    let fill = "";
    const ctx = {
      fillRect: (x: number, y: number) => rects.push([fill, x, y]),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      set fillStyle(value: string) {
        fill = value;
      },
      strokeStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
      font: "",
    };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    try {
      render(
        <CanvasAreaPicker
          rows={2}
          cols={4}
          canvases={[]}
          activeId=""
          onAreaChange={vi.fn()}
          templateLines={["AB", "   C"]}
        />,
      );
      const grey = rects
        .filter(([color]) => color === "#6b6b6b")
        .map(([, x, y]) => [Math.floor(x / 18), Math.floor(y / 18)]);
      expect(grey).toEqual([
        [0, 0],
        [1, 0],
        [3, 1],
      ]);
    } finally {
      getContext.mockRestore();
    }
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

function paintStroke() {
  const pad = screen.getByTestId("pixel-pad");
  fireEvent.pointerDown(pad, { clientX: 1, clientY: 1, pointerId: 1 });
  fireEvent.pointerMove(pad, { clientX: 9, clientY: 1, pointerId: 1 });
  fireEvent.pointerUp(pad, { pointerId: 1 });
}

describe("FABLE-2702 · Ctrl+Z on the canvas surface is the canvas's", () => {
  it("stroke, click Eraser, Ctrl+Z: the stroke is gone and the key goes no further", () => {
    const spy = vi.fn();
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    try {
      render(<Panel spy={spy} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
      paintStroke();
      expect(spy.mock.calls.at(-1)![0][0].content.pixels.join("")).toMatch(/[^.]/);
      const eraser = screen.getByRole("button", { name: "Eraser" });
      fireEvent.click(eraser);
      eraser.focus();
      expect(fireEvent.keyDown(eraser, { key: "z", ctrlKey: true })).toBe(false);
      expect(spy.mock.calls.at(-1)![0][0].content.pixels.join("")).not.toMatch(/[^.]/);
      expect(outside).not.toHaveBeenCalled();
      // Ctrl+Shift+Z redoes it from the same place.
      fireEvent.keyDown(eraser, { key: "z", ctrlKey: true, shiftKey: true });
      expect(spy.mock.calls.at(-1)![0][0].content.pixels.join("")).toMatch(/[^.]/);
    } finally {
      window.removeEventListener("keydown", outside);
    }
  });

  it("leaves Ctrl+Z in the Name field to the field", () => {
    render(<Panel spy={vi.fn()} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(fireEvent.keyDown(name, { key: "z", ctrlKey: true })).toBe(true);
  });

  it("handle.undo takes back the selected canvas's last stroke", () => {
    const handle = createRef<CanvasesPanelHandle>();
    const spy = vi.fn();
    render(<Panel spy={spy} handle={handle} initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} />);
    paintStroke();
    act(() => handle.current!.undo());
    expect(spy.mock.calls.at(-1)![0][0].content.pixels.join("")).not.toMatch(/[^.]/);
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
