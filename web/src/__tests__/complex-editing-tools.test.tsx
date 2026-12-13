import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ComplexPreviewOverview,
  ComplexPreviewRuler,
  ComplexPreviewSeams,
} from "@/components/complex-editing/complex-preview-tools";
import { ComplexTemplateHeader, NoteSeamSummary } from "@/components/complex-editing/complex-template-tools";
import { LineOverflowWarnings } from "@/components/complex-editing/line-overflow-warnings";
import { type ComplexEditing, useComplexEditing } from "@/components/complex-editing/use-complex-editing";

function fakeComplex(overrides: Partial<ComplexEditing> = {}): ComplexEditing {
  return {
    active: true,
    bigBoard: true,
    ownsZoom: true,
    noteArray: false,
    rows: 24,
    cols: 96,
    notesWide: 1,
    notesTall: 1,
    zoom: "sm",
    setZoom: vi.fn(),
    previewMode: "actual",
    previewSize: "sm",
    tile: "sm",
    setMode: vi.fn(),
    rulerOpen: true,
    setRulerOpen: vi.fn(),
    note: null,
    setNote: vi.fn(),
    geometry: {
      first: 1,
      last: 44,
      pitch: 16,
      originX: 12,
      originY: 16,
      tileWidth: 13,
      tileHeight: 18,
      columnGap: 3,
      rowGap: 3,
      seamGap: 0,
      clip: { x: 0, y: 0, width: 720, height: 480 },
    },
    scrollToColumn: vi.fn(),
    ...overrides,
  } as ComplexEditing;
}

describe("useComplexEditing", () => {
  it("turns on the big-board lenses only on the desktop pane", () => {
    const big = { rows: 24, cols: 96, deviceType: "panel", notesWide: 1, notesTall: 1, stage: null };
    expect(renderHook(() => useComplexEditing({ ...big, enabled: true })).result.current.bigBoard).toBe(true);
    expect(renderHook(() => useComplexEditing({ ...big, enabled: false })).result.current.active).toBe(false);
    const flagship = {
      rows: 6,
      cols: 22,
      deviceType: "flagship",
      notesWide: 1,
      notesTall: 1,
      enabled: true,
      stage: null,
    };
    expect(renderHook(() => useComplexEditing(flagship)).result.current.active).toBe(false);
  });

  it("drives the preview from the zoom and forgets a Note the array no longer has", () => {
    const { result, rerender } = renderHook((props) => useComplexEditing(props), {
      initialProps: {
        rows: 6,
        cols: 30,
        deviceType: "note_array",
        notesWide: 2,
        notesTall: 2,
        enabled: true,
        stage: null as HTMLElement | null,
      },
    });
    expect(result.current.noteArray).toBe(true);
    act(() => result.current.setZoom("sm"));
    expect(result.current.previewSize).toBe("sm");
    act(() => result.current.setZoom("fit"));
    expect(result.current.previewMode).toBe("fit");
    act(() => result.current.setNote(4));
    expect(result.current.note).toBe(4);
    rerender({ rows: 3, cols: 30, deviceType: "note_array", notesWide: 2, notesTall: 1, enabled: true, stage: null });
    expect(result.current.note).toBeNull();
  });
});

describe("useComplexEditing zoom and the session preview mode", () => {
  const big = { rows: 24, cols: 96, deviceType: "panel", notesWide: 1, notesTall: 1, enabled: true, stage: null };

  // UX-4-2: Den TV opened at Tile sm, cropped at column 28, when Fit shows all 34.
  it("opens a big board at Fit, even when the session last chose Actual size", () => {
    expect(renderHook(() => useComplexEditing(big)).result.current.zoom).toBe("fit");
    expect(renderHook(() => useComplexEditing({ ...big, previewMode: "actual" })).result.current.zoom).toBe("fit");
  });

  it("returns to the last tile size for Actual size", () => {
    const { result } = renderHook(() => useComplexEditing({ ...big, previewMode: "fit" }));
    act(() => result.current.setZoom("lg"));
    act(() => result.current.setMode("fit"));
    expect(result.current.zoom).toBe("fit");
    act(() => result.current.setMode("actual"));
    expect(result.current.zoom).toBe("lg");
  });

  it("keeps a big board's zoom through draw mode while the lenses step aside", () => {
    const { result, rerender } = renderHook((props) => useComplexEditing(props), {
      initialProps: { ...big, paused: false },
    });
    act(() => result.current.setZoom("md"));
    rerender({ ...big, paused: true });
    expect(result.current.bigBoard).toBe(false);
    expect(result.current.ownsZoom).toBe(true);
    expect(result.current.previewSize).toBe("md");
  });

  it("keeps the ruler off by default except over a note array (DD-W131 seams)", () => {
    expect(renderHook(() => useComplexEditing(big)).result.current.rulerOpen).toBe(false);
    const notes = { ...big, deviceType: "note_array", notesWide: 4, notesTall: 4 };
    expect(renderHook(() => useComplexEditing(notes)).result.current.rulerOpen).toBe(true);
  });

  it("starts from the session's Fit and reports Fit-or-Actual intent back", () => {
    const onPreviewModeChange = vi.fn();
    const { result } = renderHook(() => useComplexEditing({ ...big, previewMode: "fit", onPreviewModeChange }));
    expect(result.current.zoom).toBe("fit");
    act(() => result.current.setZoom("md"));
    expect(onPreviewModeChange).toHaveBeenLastCalledWith("actual");
    expect(result.current.previewSize).toBe("md");
  });

  it("does not report a mode the session already has", () => {
    const onPreviewModeChange = vi.fn();
    const { result } = renderHook(() => useComplexEditing({ ...big, previewMode: "actual", onPreviewModeChange }));
    act(() => result.current.setZoom("sm"));
    onPreviewModeChange.mockClear();
    act(() => result.current.setZoom("lg"));
    expect(onPreviewModeChange).not.toHaveBeenCalled();
    act(() => result.current.setZoom("fit"));
    expect(onPreviewModeChange).toHaveBeenCalledWith("fit");
  });
});

describe("complex preview tools", () => {
  const board = { message: "HELLO", deviceType: "panel" as const, gridRows: 24, gridCols: 96 };

  function Preview({ complex }: { complex: ComplexEditing }) {
    return (
      <>
        <ComplexPreviewRuler complex={complex} />
        <div className="relative">
          <div>board</div>
          <ComplexPreviewSeams complex={complex} />
        </div>
        <ComplexPreviewOverview complex={complex} board={board} minimapId="map" />
      </>
    );
  }

  it("adds nothing when no lens applies", () => {
    render(<Preview complex={fakeComplex({ active: false, bigBoard: false })} />);
    expect(screen.getByText("board")).toBeInTheDocument();
    expect(document.querySelector('[data-slot^="complex-preview"]')).toBeNull();
  });

  it("adds the ruler and the minimap around a big board the zoom crops, and no cut chart (UX-4-3)", () => {
    render(<Preview complex={fakeComplex()} />);
    expect(screen.getByRole("img", { name: "Column ruler · 96 columns" })).toBeInTheDocument();
    expect(screen.getByText("Overview · 96 × 24")).toBeInTheDocument();
    expect(document.getElementById("map")).not.toBeNull();
    expect(screen.queryByText("Where lines are cut")).toBeNull();
  });

  it("shows the minimap only while the zoom crops the board (UX-4-2)", () => {
    const complex = fakeComplex();
    const { rerender } = render(<Preview complex={{ ...complex, zoom: "fit" }} />);
    expect(document.getElementById("map")).toBeNull();
    rerender(<Preview complex={{ ...complex, geometry: { ...complex.geometry, first: 1, last: 96 } }} />);
    expect(document.getElementById("map")).toBeNull();
  });

  it("draws the ruler only when the View menu turns it on", () => {
    render(<Preview complex={fakeComplex({ rulerOpen: false })} />);
    expect(document.querySelector('[data-slot="complex-preview-ruler"]')).toBeNull();
  });

  it("waits for the board to be measured before drawing the ruler", () => {
    const complex = fakeComplex();
    render(<Preview complex={{ ...complex, geometry: { ...complex.geometry, pitch: 0 } }} />);
    expect(document.querySelector('[data-slot="complex-preview-ruler"]')).toBeNull();
  });

  it("draws Note seams over a measured note array, without big-board tools", () => {
    render(
      <Preview
        complex={fakeComplex({
          bigBoard: false,
          noteArray: true,
          notesWide: 2,
          notesTall: 2,
          note: 2,
          cols: 30,
          rows: 6,
        })}
      />,
    );
    expect(document.querySelector('[data-slot="complex-preview-seams"]')).not.toBeNull();
    expect(screen.queryByText("Where lines are cut")).toBeNull();
    expect(document.querySelector('[data-slot="complex-preview-ruler"]')).toBeNull();
  });
});

describe("ComplexTemplateHeader", () => {
  it("adds no Row · Col pill or explanatory caption on a big board (UX-3-2)", () => {
    const { container } = render(<ComplexTemplateHeader complex={fakeComplex()} editorRootRef={createRef()} />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("textbox", { name: "Go to row and column" })).toBeNull();
    expect(screen.queryByText(/rendered length per row/)).toBeNull();
  });

  it("focuses a Note and scrolls the preview to it", async () => {
    const complex = fakeComplex({ bigBoard: false, noteArray: true, notesWide: 2, notesTall: 2, cols: 30, rows: 6 });
    render(<ComplexTemplateHeader complex={complex} editorRootRef={createRef()} onGo={vi.fn()} />);
    await userEvent.click(screen.getByRole("radio", { name: "Note 2" }));
    expect(complex.setNote).toHaveBeenCalledWith(2);
    expect(complex.scrollToColumn).toHaveBeenCalledWith(16);
  });

  it("renders nothing without a lens", () => {
    const { container } = render(
      <ComplexTemplateHeader complex={fakeComplex({ active: false })} editorRootRef={createRef()} onGo={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("NoteSeamSummary", () => {
  it("says when nothing straddles and names each straddle", () => {
    const { rerender } = render(<NoteSeamSummary straddles={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("nothing straddles a seam");
    rerender(<NoteSeamSummary straddles={[{ row: 2, column: 15, word: "4.75MOCHA" }]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Row 2: “4.75MOCHA” runs across the seam after column 15.");
  });
});

describe("LineOverflowWarnings", () => {
  const overflow = { line: 4, columns: 24, maxColumns: 22, cut: 2 };
  const KITCHEN = ["THIS LINE IS MUCH TOO LONG FOR THE KITCHEN", "LUNCH AT NOON", "", "BACK BY 2", "", ""];
  const kitchenOverflow = { line: 1, columns: 42, maxColumns: 22, cut: 20 };

  function renderCard(props: Partial<Parameters<typeof LineOverflowWarnings>[0]> = {}) {
    const onWrap = vi.fn();
    const view = render(
      <LineOverflowWarnings
        overflows={[kitchenOverflow]}
        lines={KITCHEN}
        rows={6}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={onWrap}
        {...props}
      />,
    );
    return { onWrap, ...view };
  }

  // X-1: the title quotes the words the board cuts; the numbers are said once.
  it("quotes the cut text in the title and says the numbers once", () => {
    const { container } = renderCard();
    const card = container.querySelector('[data-slot="editor-warning"]') as HTMLElement;
    expect(within(card).getByText("“…LONG FOR THE KITCHEN” won’t show")).toBeInTheDocument();
    expect(within(card).getAllByText(/42 of 22 columns · 20 cut off/)).toHaveLength(1);
    expect(card).not.toHaveTextContent(/shows the first|\+20/);
  });

  // The Console's flicker (editor-console-steady): before the render has
  // measured a line, the hub's "too long" is not yet a cut. One quiet, busy
  // card holds the slot instead of a red card that turns amber a beat later.
  it("says Checking line N…, not won't show, for a line the render has not measured yet", () => {
    const { container } = renderCard({ measuring: true });
    expect(container).not.toHaveTextContent(/won’t show|cut off/);
    expect(container.querySelector('[data-slot="editor-warning"]')).toBeNull();
    const checking = screen
      .getByText("Checking line 1…")
      .closest('[data-slot="line-overflow-checking"]') as HTMLElement;
    expect(checking).toHaveAttribute("aria-busy", "true");
    expect(within(checking).queryByRole("button")).toBeNull();
  });

  it("keeps a measured cut line red while another render is pending", () => {
    const { container } = renderCard({
      measuring: true,
      previewRows: ["THIS LINE IS MUCH TOO L", "", "", "", "", ""],
      lineReports: [{ line: 1, widest: 42 }],
    });
    expect(container).toHaveTextContent("won’t show");
    expect(screen.queryByText("Checking line 1…")).toBeNull();
  });

  it("names the cut columns when the line's text is the hub's to render", () => {
    renderCard({ lines: ["", "", "", "{{news.headline}} TODAY"], overflows: [overflow] });
    expect(screen.getByText("The last 2 columns won’t show")).toBeInTheDocument();
  });

  // X-1: Wrap pushes the lines below down when the board has blank rows anywhere.
  it("offers Wrap line N above a line of text, saying what moves", async () => {
    // The template editor takes the plan (its wrapLines); the host's set-wrap fallback is not used.
    const onWrapLines = vi.fn(() => true);
    const { onWrap } = renderCard({ onWrapLines });
    const wrap = screen.getByRole("button", { name: "Wrap line 1" });
    expect(wrap).toBeEnabled();
    expect(screen.getByText("Moves lines 2–4 down one row")).toBeVisible();
    await userEvent.click(wrap);
    expect(onWrapLines).toHaveBeenCalledWith([1], expect.any(Function));
    expect(onWrap).not.toHaveBeenCalled();
  });

  // FABLE-WALK-4 Y-7 (451:73581): a line with a variable plans from the width
  // the card prints, so it pushes the line under it instead of stopping.
  it("offers Wrap line N above a line with a variable, planned from the measured width", async () => {
    const onWrapLines = vi.fn(() => true);
    renderCard({
      lines: ["GOOD MORNING", "", "N JUDAH {{muni.next}}", "BACK BY 2", "", ""],
      overflows: [{ line: 3, columns: 32, maxColumns: 22, cut: 10 }],
      onWrapLines,
    });
    const wrap = screen.getByRole("button", { name: "Wrap line 3" });
    expect(wrap).toBeEnabled();
    expect(screen.getByText("Moves line 4 down one row")).toBeVisible();
    await userEvent.click(wrap);
    expect(onWrapLines).toHaveBeenCalledWith([3], expect.any(Function));
    const [, measure] = onWrapLines.mock.calls[0] as unknown as [number[], (text: string) => number | undefined];
    expect(measure("N JUDAH {{muni.next}}")).toBe(32);
  });

  it("falls back to setting wrap when no template editor takes the plan", async () => {
    const { onWrap } = renderCard();
    await userEvent.click(screen.getByRole("button", { name: "Wrap line 1" }));
    expect(onWrap).toHaveBeenCalledWith(1);
  });

  it("says which lines move up when the blank rows are above them", () => {
    renderCard({
      lines: ["", "", "", "HELLO WORLD", "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE", ""],
      overflows: [{ line: 5, columns: 46, maxColumns: 22, cut: 24 }],
    });
    expect(screen.getByRole("button", { name: "Wrap line 5" })).toBeEnabled();
    expect(screen.getByText("Moves lines 4–5 up one row")).toBeVisible();
  });

  it("disables Wrap only when the board is full, with the reason (X-1)", () => {
    renderCard({ lines: [KITCHEN[0], "B", "C", "D", "E", "F"] });
    const wrap = screen.getByRole("button", { name: "Wrap line 1" });
    expect(wrap).toBeDisabled();
    expect(wrap).toHaveAccessibleDescription("Kitchen has 6 rows · this needs 7");
  });

  // F7-6: a disabled Wrap that is the card's only control says the other fix.
  it("beside a Wrap the full board stops, says how much shorter the line must be", () => {
    renderCard({ lines: [KITCHEN[0], "B", "C", "D", "E", "F"] });
    expect(screen.getByRole("button", { name: "Wrap line 1" })).toBeDisabled();
    expect(screen.getByText("or shorten it by 20")).toBeVisible();
  });

  it("says no other fix while Wrap can act", () => {
    renderCard();
    expect(screen.getByRole("button", { name: "Wrap line 1" })).toBeEnabled();
    expect(screen.queryByText(/or shorten it by/)).toBeNull();
  });

  // FABLE-2680 M3: a line with variables cannot push past text under it.
  // FABLE-WALK-4 Y-7 overrules the old contract (a line with variables could
  // only wrap into blank rows): it plans from the card's measured width.
  it("lets a line with variables push the line under it, from the measured width", () => {
    renderCard({
      lines: ["TODAY IS {{date_time.day_of_week}} AND THE KITCHEN IS OPEN LATE", "LUNCH AT NOON", "", "", "", ""],
      overflows: [{ line: 1, columns: 47, maxColumns: 22, cut: 25 }],
    });
    const wrap = screen.getByRole("button", { name: "Wrap line 1" });
    expect(wrap).toBeEnabled();
    expect(screen.getByText("Moves line 2 down 2 rows")).toBeVisible();
  });

  // FABLE-2680 M1: a second wrap never takes the row the first wrap flows into.
  it("disables a second Wrap that would take the first wrap's row", () => {
    renderCard({
      lines: [KITCHEN[0], "", "LUNCH AT NOON", "DINNER IS AT SIX IN THE DINING ROOM", "D", "E"],
      overflows: [{ line: 4, columns: 35, maxColumns: 22, cut: 13 }],
      wrapped: [true, false, false, false, false, false],
    });
    const wrap = screen.getByRole("button", { name: "Wrap line 4" });
    expect(wrap).toBeDisabled();
    expect(wrap).toHaveAccessibleDescription("Kitchen has 6 rows · this needs 7");
  });

  it("counts only the lines that still fit once the first one wraps", () => {
    renderCard({
      lines: [KITCHEN[0], "LUNCH AT NOON", "DINNER IS AT SIX IN THE DINING ROOM", "D", "E", ""],
      overflows: [kitchenOverflow, { line: 3, columns: 35, maxColumns: 22, cut: 13 }],
    });
    expect(screen.getByText("1 of 2 fit · 1 row moves down")).toBeVisible();
  });

  // FABLE-2680 M2: Plain and LED have no rich editor: the host's rows take the same plan.
  it("applies the plan to the host's rows when no template editor takes it", async () => {
    const apply = vi.fn();
    const { onWrap } = renderCard({
      onWrapLines: () => false,
      hostRows: {
        lines: KITCHEN,
        alignments: KITCHEN.map(() => "left" as const),
        wraps: KITCHEN.map(() => false),
        apply,
      },
    });
    await userEvent.click(screen.getByRole("button", { name: "Wrap line 1" }));
    expect(apply).toHaveBeenCalledWith({
      lines: [KITCHEN[0], "", "LUNCH AT NOON", "", "BACK BY 2", ""],
      alignments: Array(6).fill("left"),
      wraps: [true, false, false, false, false, false],
    });
    expect(onWrap).not.toHaveBeenCalled();
  });

  // FABLE-WALK-6 F6-3 (471:78182; was Y-8, 452:73710): lines past the last row
  // are one card with one row, `Lines 7–8 · Past the last row · they won’t show`,
  // the board's rows, and `Delete lines 7–8`.
  const EIGHT = ["WEEKEND PLANS", "SAT", "SUN", "", "", "LUNCH AT NOON", "CALL GRANDMA", "TAKE OUT THE BINS"];
  const pastLines = [
    { line: 7, message: "Line 7 is past the board's 6 rows · it won't show", kind: "beyond_board" as const },
    { line: 8, message: "Line 8 is past the board's 6 rows · it won't show", kind: "beyond_board" as const },
  ];
  function renderPast(boardName?: string, apply = vi.fn()) {
    return render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={pastLines}
        lines={EIGHT}
        rows={6}
        boardName={boardName}
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
        hostRows={{ lines: EIGHT, alignments: EIGHT.map(() => "left"), wraps: EIGHT.map(() => false), apply }}
      />,
    );
  }

  it("says Lines 7–8 · Past the last row · they won’t show, once (F6-3)", () => {
    const { container } = renderPast("Kitchen");
    const card = container.querySelector('[data-slot="editor-warning"]') as HTMLElement;
    expect(within(card).getByText("Lines 7–8")).toBeInTheDocument();
    expect(within(card).getAllByText("Past the last row · they won’t show")).toHaveLength(1);
    expect(card).toHaveTextContent("Kitchen has 6 rows.");
    expect(card).not.toHaveTextContent("Line 7 is past");
  });

  it("says “The board” when it has no name", () => {
    const { container } = renderPast();
    expect(container.querySelector('[data-slot="editor-warning"]')).toHaveTextContent("The board has 6 rows.");
  });

  it("deletes the lines past the board, leaving the board's rows (F6-3)", async () => {
    const apply = vi.fn();
    renderPast("Kitchen", apply);
    await userEvent.click(screen.getByRole("button", { name: "Delete lines 7–8" }));
    expect(apply).toHaveBeenCalledWith({
      lines: EIGHT.slice(0, 6),
      alignments: Array(6).fill("left"),
      wraps: Array(6).fill(false),
    });
  });

  // FABLE-2689 Must-fix 2: the editor deletes them, as one undo step; the host
  // rows are only the fallback when no editor takes it.
  it("deletes through the template editor when one takes it", async () => {
    const apply = vi.fn();
    const onDeletePastLines = vi.fn(() => true);
    render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={pastLines}
        lines={EIGHT}
        rows={6}
        boardName="Kitchen"
        checkedAt={null}
        touch
        wrapped={[]}
        onWrap={vi.fn()}
        onDeletePastLines={onDeletePastLines}
        hostRows={{ lines: EIGHT, alignments: EIGHT.map(() => "left"), wraps: EIGHT.map(() => false), apply }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete lines 7–8" }));
    expect(onDeletePastLines).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });

  it("says Line 7 · it won’t show for one line", () => {
    const { container } = render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={[pastLines[0]]}
        lines={EIGHT.slice(0, 7)}
        rows={6}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
        hostRows={{ lines: EIGHT.slice(0, 7), alignments: [], wraps: [], apply: vi.fn() }}
      />,
    );
    const card = container.querySelector('[data-slot="editor-warning"]') as HTMLElement;
    expect(within(card).getByText("Line 7")).toBeInTheDocument();
    expect(card).toHaveTextContent("Past the last row · it won’t show");
    expect(screen.getByRole("button", { name: "Delete line 7" })).toBeInTheDocument();
  });

  it("names a row past the board as the Problems console does (W-1)", () => {
    const message = "Line 5 wraps past the board's 6 rows · 1 row won't show";
    const { container } = render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={[{ line: 5, message, kind: "beyond_board" }]}
        lines={[]}
        rows={6}
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
      />,
    );
    const card = container.querySelector('[data-slot="editor-warning"]');
    expect(card).toHaveTextContent("Past the last row");
    expect(card).toHaveTextContent(message);
  });

  // FABLE-2659: a wrap a line below stops short is named for what happened.
  it("names a wrap stopped by a line below in the hub's words", () => {
    const message = "Line 4 wraps into line 5 · 2 rows won't show";
    const { container } = render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={[{ line: 4, message, kind: "wrap_stopped" }]}
        lines={[]}
        rows={6}
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
      />,
    );
    const card = container.querySelector('[data-slot="editor-warning"]');
    expect(card).toHaveTextContent("Wrap cut short");
    expect(card).not.toHaveTextContent("Past the last row");
    expect(card).toHaveTextContent(message);
  });

  // W-11 (M2): who checked it and when is the card's tooltip, not a visible caption.
  it("names the hub check in the card's title, not as visible text", () => {
    const { container } = renderCard({ boardName: "Kitchen board", checkedAt: new Date(2026, 10, 17, 18, 5) });
    const card = container.querySelector('[data-slot="line-overflow-warnings"] [title]');
    expect(card?.getAttribute("title")).toMatch(/^Checked by the hub at Kitchen board's real width · /);
    expect(card).toContainElement(container.querySelector('[data-slot="editor-warning"]') as HTMLElement);
    expect(screen.queryByText(/Checked by the hub/)).not.toBeInTheDocument();
  });

  // X-1 / BB-E-10: one card, one row per line, the first line's Wrap plus Wrap all that fit.
  it("lists several cut lines in one card and wraps all that fit", async () => {
    const lines = [KITCHEN[0], "LUNCH AT NOON", "", "SEE YOU ALL AT SIX PM IN THE DINING ROOM", "", ""];
    const { onWrap, container } = renderCard({
      lines,
      overflows: [kitchenOverflow, { line: 4, columns: 40, maxColumns: 22, cut: 18 }],
    });
    expect(container.querySelectorAll('[data-slot="editor-warning"]')).toHaveLength(1);
    expect(screen.getByText("“…IN THE DINING ROOM” won’t show")).toBeInTheDocument();
    expect(screen.getByText("40 of 22 columns · 18 cut off")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Wrap line 1" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Wrap line 4" })).toBeNull();
    expect(screen.getByText("Both fit · 1 row moves down")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Wrap all that fit" }));
    expect(onWrap.mock.calls).toEqual([[1], [4]]);
  });

  it("drops the wrap action once the line wraps, and renders nothing without overflow", () => {
    const { rerender, container } = render(
      <LineOverflowWarnings
        lines={[]}
        rows={6}
        overflows={[overflow]}
        checkedAt={null}
        touch
        wrapped={[false, false, false, true]}
        onWrap={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Wrap line 4" })).toBeNull();
    rerender(
      <LineOverflowWarnings overflows={[]} lines={[]} rows={6} checkedAt={null} touch wrapped={[]} onWrap={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("LineOverflowWarnings · fits now, can grow (Z-1)", () => {
  const LAUNCH = "NOW {{countdown.event_name}} {{date_time.year}}";
  const longest = { line: 1, columns: 31, maxColumns: 22, cut: 9 };
  const maxLengths = { "countdown.event_name": 22, "date_time.year": 4 };

  function renderGrow(props: Partial<Parameters<typeof LineOverflowWarnings>[0]> = {}) {
    const onWrapLines = vi.fn(() => true);
    const view = render(
      <LineOverflowWarnings
        overflows={[longest]}
        lines={[LAUNCH, "", "", "", "", ""]}
        rows={6}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
        onWrapLines={onWrapLines}
        previewRows={["NOW LAUNCH 2026", "", "", "", "", ""]}
        lineReports={[{ line: 1, widest: 15 }]}
        maxLengths={maxLengths}
        {...props}
      />,
    );
    return { onWrapLines, ...view };
  }

  it("shows no red card for a line that fits today", () => {
    const { container } = renderGrow();
    expect(container.querySelector('[data-slot="editor-warning"]')).toBeNull();
    expect(container).not.toHaveTextContent(/won’t show|cut off/);
  });

  it("names the value that can grow in one amber row", () => {
    const { container } = renderGrow();
    const row = container.querySelector('[data-slot="line-overflow-grow"]') as HTMLElement;
    expect(within(row).getByText("Line 1")).toBeInTheDocument();
    expect(within(row).getByText("Fits now · can grow")).toBeInTheDocument();
    expect(
      within(row).getByText("15 of 22 columns now · Event name can run to 22 characters, then the last 9 are cut"),
    ).toBeInTheDocument();
    expect(within(row).getByText("Nothing moves until it does")).toBeInTheDocument();
  });

  it("wraps ahead of growth at today's width", async () => {
    const { onWrapLines } = renderGrow();
    await userEvent.click(screen.getByRole("button", { name: "Wrap in case it grows" }));
    const [lines, measure] = onWrapLines.mock.calls[0] as unknown as [
      number[],
      ((text: string) => number | undefined) & { ahead?: boolean },
    ];
    expect(lines).toEqual([1]);
    expect(measure(LAUNCH)).toBe(15);
    expect(measure.ahead).toBe(true);
  });

  it("turns Wrap off on a full board and says how many rows a grown line needs", () => {
    renderGrow({ lines: [LAUNCH, "LUNCH AT NOON", "BACK BY 2", "TRASH NIGHT", "CALL GRANDMA", "FEED THE CAT"] });
    const button = screen.getByRole("button", { name: "Wrap in case it grows" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Kitchen has 6 rows · a wrapped line 1 would need 7");
  });

  // FABLE-WALK-6 F6-2: line 7 of a 6-row board is past the last row; the
  // board never shows it, so it gets the red past-the-last-row card only.
  it("says nothing about growing for a line past the board's last row", () => {
    const { container } = renderGrow({
      overflows: [{ ...longest, line: 7 }],
      pastBoard: [{ line: 7, message: "Line 7 is past the board's 6 rows · it won't show", kind: "beyond_board" }],
      lines: ["A", "B", "C", "D", "E", "F", LAUNCH],
      previewRows: ["A", "B", "C", "D", "E", "F"],
      lineReports: [{ line: 7, widest: 0 }],
    });
    expect(container.querySelector('[data-slot="line-overflow-grow"]')).toBeNull();
    expect(container).not.toHaveTextContent(/Fits now|columns now/);
    const cards = container.querySelectorAll('[data-slot="editor-warning"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveTextContent("Past the last row · it won’t show");
    expect(cards[0]).not.toHaveTextContent(/cut off|columns/);
  });

  it("keeps the red card for a line whose row the board fills today", () => {
    const { container } = renderGrow({
      previewRows: ["NOW SUMMER STREET FEST", "", "", "", "", ""],
      lineReports: [{ line: 1, widest: 27 }],
    });
    expect(container.querySelector('[data-slot="editor-warning"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="line-overflow-grow"]')).toBeNull();
  });
});

describe("LineOverflowWarnings · wrap cut short (Z-5)", () => {
  const FULL = [
    "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE AND THE WAREHOUSE",
    "",
    "",
    "LUNCH AT NOON",
    "CALL GRANDMA",
    "BACK BY 2",
  ];
  const stopped = { line: 1, kind: "wrap_stopped" as const, message: "Line 1 wraps into line 4 · 1 row won't show" };

  function renderShort() {
    const onWrapLines = vi.fn(() => true);
    render(
      <LineOverflowWarnings
        overflows={[]}
        pastBoard={[stopped]}
        lines={FULL}
        rows={6}
        cols={22}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[true, false, false, false, false, false]}
        onWrap={vi.fn()}
        onWrapLines={onWrapLines}
      />,
    );
    return { onWrapLines };
  }

  it("quotes the words the stopped wrap cannot show and the rows it needs", () => {
    renderShort();
    expect(screen.getByText("Wrap cut short · “WAREHOUSE” won’t show")).toBeInTheDocument();
    expect(
      screen.getByText("Line 1 needs 4 rows and has 3 · Kitchen has 6 rows · this page needs 7"),
    ).toBeInTheDocument();
  });

  it("offers Wrap line 1 again, saying which line leaves the board", async () => {
    const { onWrapLines } = renderShort();
    const again = screen.getByRole("button", { name: "Wrap line 1 again" });
    expect(again).toHaveAccessibleDescription("Moves line 6 past the last row");
    await userEvent.click(again);
    const [lines, measure] = onWrapLines.mock.calls[0] as unknown as [number[], { again?: boolean }];
    expect(lines).toEqual([1]);
    expect(measure.again).toBe(true);
  });
});

describe("LineOverflowWarnings · a wrapped value that grew past its rows (FABLE-2687 B)", () => {
  const LINE = "NOW {{countdown.event_name}} {{date_time.year}}";
  const report = { line: 1, widest: 22, rows_wanted: 2, rows_shown: 1, hidden: ["2026"] };

  it("says the grown value won't show, with Wrap line 1 again and what it moves", async () => {
    const onWrapLines = vi.fn(() => true);
    render(
      <LineOverflowWarnings
        overflows={[]}
        lines={[LINE, "OK", "", "", "", ""]}
        rows={6}
        cols={22}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[true, false, false, false, false, false]}
        onWrap={vi.fn()}
        onWrapLines={onWrapLines}
        lineReports={[report]}
      />,
    );
    expect(screen.getByText("Wrap cut short · “2026” won’t show")).toBeInTheDocument();
    const again = screen.getByRole("button", { name: "Wrap line 1 again" });
    expect(again).toHaveAccessibleDescription("Moves line 2 down one row");
    await userEvent.click(again);
    const [, measure] = onWrapLines.mock.calls[0] as unknown as [number[], { again?: boolean; report?: unknown }];
    expect(measure.again).toBe(true);
    expect(measure.report).toEqual(report);
  });

  it("says a used row under a can-grow line will hide it, instead of 'Nothing moves'", () => {
    render(
      <LineOverflowWarnings
        overflows={[{ line: 1, columns: 31, maxColumns: 22, cut: 9 }]}
        lines={[LINE, "OK", "", "", "", ""]}
        rows={6}
        boardName="Kitchen"
        checkedAt={null}
        touch={false}
        wrapped={[]}
        onWrap={vi.fn()}
        lineReports={[{ line: 1, widest: 15 }]}
        previewRows={["NOW LAUNCH 2026", "OK", "", "", "", ""]}
      />,
    );
    expect(screen.getByRole("button", { name: "Wrap in case it grows" })).toHaveAccessibleDescription(
      "Line 2 is in the way · it won’t show if this grows",
    );
  });
});
