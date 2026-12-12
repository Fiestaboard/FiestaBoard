/**
 * The template card (editor UX pass, FP-4): the card header carries the line
 * count and a caret readout that follows the selection (UX-3-2), rows past
 * the board are tinted and counted (UX-3-4), ⌘E inserts a formula (UX-9-1),
 * and the toolbar's tooltips name their shortcuts (UX-2-3) and call the T
 * menu "Spacing" (UX-2-4).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { type ComponentProps, createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  TipTapTemplateEditor,
  type TipTapTemplateEditorHandle,
} from "@/components/tiptap-template-editor/TipTapTemplateEditor";

vi.mock("@/lib/api", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    api: {
      ...(mod.api as Record<string, unknown>),
      getTemplateVariables: vi.fn().mockResolvedValue({
        variables: { weather: ["temp"] },
        colors: { red: 63 },
        formatting: { fill_space: { syntax: "{{fill_space}}" } },
      }),
    },
  };
});

type Props = ComponentProps<typeof TipTapTemplateEditor>;

function renderEditor(props: Partial<Props> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const all: Props = {
    value: "HELLO\nWORLD\n\n\n\n",
    onChange: vi.fn(),
    showToolbar: false,
    boardLines: 6,
    boardWidth: 22,
    ...props,
  };
  return render(
    <QueryClientProvider client={client}>
      <TipTapTemplateEditor {...all} />
    </QueryClientProvider>,
  );
}

async function editorOf(): Promise<Editor> {
  let editor: Editor | undefined;
  await waitFor(() => {
    const dom = document.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
    editor = dom?.editor;
    expect(editor).toBeDefined();
  });
  return editor!;
}

const meta = () => screen.getByTestId("template-card-meta");

describe("the stretched card (UX-3-1, FP-4b)", () => {
  it("puts the caret at the end on a click in the empty space under the last row", async () => {
    renderEditor({ value: "HELLO\nWORLD" });
    const editor = await editorOf();
    act(() => {
      editor.commands.setTextSelection(1);
    });
    const area = document.querySelector<HTMLElement>('[data-slot="template-rows-area"]')!;
    // jsdom lays nothing out: the rows end at y 0, so any y > 0 is under them.
    fireEvent.mouseDown(area, { button: 0, clientY: 40 });
    // The end of the last line with content, as Ctrl+End (F6-3), not the blank rows' end.
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 2, Col 6"));
    await waitFor(() => expect(editor.isFocused).toBe(true));
  });

  it("leaves a click on a row to the editor", async () => {
    renderEditor({ value: "HELLO\nWORLD" });
    const editor = await editorOf();
    act(() => {
      editor.commands.setTextSelection(1);
    });
    fireEvent.mouseDown(document.querySelector(".ProseMirror")!, { button: 0, clientY: 40 });
    expect(editor.state.selection.from).toBe(1);
  });
});

describe("template card header", () => {
  it("reads the count first and the caret second, inside the card, with no caption", async () => {
    renderEditor({ cardTitle: <span>Template</span> });
    await editorOf();
    const header = document.querySelector('[data-slot="template-card-header"]')!;
    expect(header.closest('[data-slot="template-card"]')).not.toBeNull();
    expect(header).toHaveTextContent("Template");
    expect(meta()).toHaveTextContent("2 / 6 lines · Ln 1, Col 1");
    // The old caption under the card is gone: the count is said once.
    expect(screen.getAllByText(/\/ 6 lines/)).toHaveLength(1);
  });

  it("follows the caret, counting an atom as one column", async () => {
    renderEditor({ value: "HELLO\nA{{red}}BC\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("end");
    });
    // The end of the document is the last (blank) row.
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6, Col 1"));
    // Row 2 is "A", a colour tile, "B", "C": the caret after "C" is column 5.
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes("BC")) end = pos + node.text.indexOf("BC") + 2;
    });
    act(() => {
      editor.commands.setTextSelection(end);
    });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 2, Col 5"));
  });

  // F6-3 (471:78182): Enter at the end of the last row adds nothing; a row past
  // the board comes from pushing a full board (Enter mid-text) or a paste.
  it("tints, counts and marks a row pushed past a full board (UX-3-4, F6-3)", async () => {
    renderEditor({ value: "A\nB\nC\nD\nE\nF" });
    const editor = await editorOf();
    expect(screen.queryByTestId("template-rows-past-board")).toBeNull();
    expect(screen.queryByTestId("template-overflow-rows")).toBeNull();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(1);
    });
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("template-rows-past-board")).toHaveTextContent("7 > 6 rows"));
    expect(meta()).toHaveTextContent("Ln 2, Col 1");
    expect(screen.getByTestId("template-overflow-rows")).toBeInTheDocument();
    expect(screen.getByTestId("template-end-of-board")).toHaveTextContent("End of the board · 6 rows");
    expect(document.querySelectorAll("[data-past-board]")).toHaveLength(1);
  });
});

describe("Insert a formula (Mod+E)", () => {
  // binding: insertFormula
  it("inserts an empty formula chip at the caret that opens its editor", async () => {
    renderEditor();
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("start");
    });
    const event = fireEvent.keyDown(editor.view.dom, { key: "e", ctrlKey: true });
    expect(event).toBe(false);
    let formula: { expression: string; autoOpen: boolean } | null = null;
    editor.state.doc.descendants((node) => {
      if (node.type.name === "formula") formula = node.attrs as { expression: string; autoOpen: boolean };
    });
    expect(formula).toMatchObject({ expression: "" });
  });

  it("leaves a plain e to typing", async () => {
    renderEditor();
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("start");
    });
    fireEvent.keyDown(editor.view.dom, { key: "e" });
    let formulas = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === "formula") formulas++;
    });
    expect(formulas).toBe(0);
  });
});

describe("Go to the toolbar (Alt+F10, Z-5)", () => {
  // binding: focusToolbar
  it("moves focus from the template to the toolbar's first tool it can use", async () => {
    renderEditor({ showToolbar: true });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("start");
    });
    const event = fireEvent.keyDown(editor.view.dom, { key: "F10", altKey: true });
    expect(event).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Paste" }));
  });

  it("goes back to the template on Esc", async () => {
    renderEditor({ showToolbar: true });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("start");
    });
    fireEvent.keyDown(editor.view.dom, { key: "F10", altKey: true });
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.activeElement).toBe(editor.view.dom);
  });
});

describe("toolbar labels", () => {
  it("names each shortcut in the tooltip and keeps the accessible names plain (UX-2-3)", async () => {
    const user = userEvent.setup();
    renderEditor({ showToolbar: true });
    await editorOf();
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(undo).toBeInTheDocument();
    await user.hover(screen.getByRole("button", { name: /Insert formula/ }));
    expect(await screen.findByText(/^Insert formula \((⌘E|Ctrl\+E)\)$/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('calls the T menu "Spacing", not "Formatting" (UX-2-4)', async () => {
    renderEditor({ showToolbar: true });
    await editorOf();
    expect(await screen.findByRole("button", { name: "Spacing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Formatting" })).toBeNull();
  });
});

// W-4: a new page's template is ready before the first keystroke.
describe("the empty template (W-4)", () => {
  it("shows its prompt on row 1 inside the grid, and drops it once there is content", async () => {
    renderEditor({ value: "", placeholder: "Type what the Kitchen should say…" });
    const editor = await editorOf();
    const prompt = await screen.findByTestId("template-placeholder");
    expect(prompt).toHaveTextContent("Type what the Kitchen should say…");
    expect(prompt.closest('[data-slot="template-rows"]')).not.toBeNull();
    act(() => {
      editor.commands.focus("start");
      editor.commands.insertContent("HI");
    });
    await waitFor(() => expect(screen.queryByTestId("template-placeholder")).toBeNull());
  });

  it("reads Ln 1, Col 1 before focus, after the host pads the empty template", async () => {
    const { rerender } = renderEditor({ value: "" });
    await editorOf();
    const client = new QueryClient();
    rerender(
      <QueryClientProvider client={client}>
        <TipTapTemplateEditor value={"\n\n\n\n\n"} onChange={vi.fn()} showToolbar={false} boardLines={6} />
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(meta()).toHaveTextContent("Ln 1, Col 1");
  });

  // FABLE-WALK-6 F6-3 (07c 471:78182) replaces W-4's "every click goes to row
  // 1": blank rows are real lines, so a click on an empty template's row is
  // the editor's to place (Ln 4 on row 4, checked in the real browser).
  it("leaves a click on an empty template's row to the editor (F6-3)", async () => {
    renderEditor({ value: "\n\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6"));
    const area = document.querySelector('[data-slot="template-rows-area"]')!;
    const event = fireEvent.mouseDown(area.querySelector(".ProseMirror")!, { button: 0 });
    expect(event).toBe(true);
    expect(meta()).toHaveTextContent("Ln 6");
  });

  it("leaves a click on a template with content to the editor", async () => {
    renderEditor({ value: "\n\nHELLO\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus("end");
    });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6"));
    const area = document.querySelector('[data-slot="template-rows-area"]')!;
    const event = fireEvent.mouseDown(area.querySelector(".ProseMirror")!, { button: 0 });
    expect(event).toBe(true);
    expect(meta()).toHaveTextContent("Ln 6");
  });

  it("takes Enter's new row from the blank rows below, so no row lands past the board", async () => {
    renderEditor({ value: "HELLO\n\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(7);
    });
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 2, Col 1"));
    expect(screen.queryByTestId("template-rows-past-board")).toBeNull();
    expect(screen.queryByTestId("template-overflow-rows")).toBeNull();
    expect(editor.getText({ blockSeparator: "\n" }).replace(/​/g, "")).toContain("HELLO");
  });
});

describe("the empty template, more (W-4)", () => {
  it("puts a click under the rows of an empty template on row 1 too", async () => {
    renderEditor({ value: "\n\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6"));
    const area = document.querySelector('[data-slot="template-rows-area"]')!;
    fireEvent.mouseDown(area, { button: 0, clientY: 10_000 });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 1, Col 1"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(meta()).toHaveTextContent("Ln 1, Col 1");
  });

  it("undoes Enter's new row in one step, blank row and all", async () => {
    renderEditor({ value: "HELLO\n\n\n\n\n" });
    const editor = await editorOf();
    const before = editor.getJSON();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(7);
    });
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 2, Col 1"));
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getJSON()).toEqual(before);
  });
});

// FABLE-WALK-4 Y-4 (07c 445:69216, 445:72720): the data bands live in the
// card's gutter, beside the line numbers, not in a 144 px column outside it.
describe("Template card bands (Y-4)", () => {
  const value = "DEN TV\n\n{{blue}}{{blue}}{{blue}}\n\n{{date_time.day_of_week}}\n\n\n\n\n\n\n\n\n";

  it("draws a data band inside the card, named for its integration and line", async () => {
    renderEditor({ value, boardLines: 14, boardWidth: 34, rowBands: { onChange: vi.fn() } });
    await editorOf();
    const card = document.querySelector('[data-slot="template-card"]')!;
    const bands = card.querySelectorAll('[data-testid="row-band"]');
    expect(bands).toHaveLength(1);
    expect(bands[0]).toHaveAccessibleName("date_time · line 5");
  });

  it("draws no band without the host's say-so", async () => {
    renderEditor({ value, boardLines: 14, boardWidth: 34 });
    await editorOf();
    expect(document.querySelectorAll('[data-testid="row-band"]')).toHaveLength(0);
  });
});

// FABLE-WALK-4 Y-7 (07c 451:73581, strip 451:75178): after Wrap, a line draws
// its board rows: broken where the board breaks, the rows it flows into tied
// to it and not numbered, the count in lines and rows.
describe("Wrapped lines draw their board rows (Y-7)", () => {
  const HELLO = "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE";
  const numbers = () =>
    Array.from(document.querySelectorAll('[data-slot="template-line-numbers"] > *')).map((row) =>
      (row.firstChild?.textContent ?? "").trim(),
    );

  it("breaks a wrapped line where the board does and does not number the rows it flows into", async () => {
    renderEditor({
      value: `${HELLO}\n\n\nLUNCH AT NOON\n\nBACK BY 2`,
      lineWrapEnabled: [true, false, false, false, false, false],
    });
    await editorOf();
    await waitFor(() => expect(document.querySelectorAll('[data-slot="board-break"]')).toHaveLength(2));
    expect(numbers()).toEqual(["1", "", "", "4", "5", "6"]);
    expect(screen.getByTestId("template-line-count")).toHaveTextContent("4 lines · 6 of 6 rows");
  });

  it("shows a variable line's rest as read-only value text from the preview", async () => {
    renderEditor({
      value: "GOOD MORNING\n\nN JUDAH {{weather.temp}}\n\nBACK BY 2\n",
      lineWrapEnabled: [false, false, true, false, false, false],
      previewRows: ["GOOD MORNING", "", "N JUDAH 4 MIN, 12 MIN", "AND 21 MIN", "BACK BY 2", ""],
    });
    await editorOf();
    const rest = await screen.findByText("AND 21 MIN");
    expect(rest.closest('[contenteditable="false"]')).not.toBeNull();
    expect(numbers()).toEqual(["1", "2", "3", "", "5", "6"]);
  });

  it("draws a variable line as it is when the preview has not rendered it", async () => {
    renderEditor({
      value: "GOOD MORNING\n\nN JUDAH {{weather.temp}}\n\nBACK BY 2\n",
      lineWrapEnabled: [false, false, true, false, false, false],
    });
    await editorOf();
    expect(numbers()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(document.querySelectorAll('[data-slot="board-continuation"]')).toHaveLength(0);
  });
});

// FABLE-WALK-6 F6-3 (07c 471:78182): a board template is always its rows.
describe("A board template is always its rows (F6-3)", () => {
  const plain = (editor: Editor) =>
    editor
      .getText({ blockSeparator: "\n" })
      .replace(/\u200B/g, "")
      .split("\n");
  const lineCount = (editor: Editor) => {
    let lines = 1;
    editor.state.doc.firstChild?.forEach((child) => {
      if (child.type.name === "hardBreak") lines++;
    });
    return lines;
  };

  it("holds six lines from the first paint of an empty page", async () => {
    renderEditor({ value: "" });
    const editor = await editorOf();
    expect(lineCount(editor)).toBe(6);
    expect(meta()).toHaveTextContent("0 / 6 lines · Ln 1, Col 1");
  });

  it("Ctrl+End goes to the end of the last line with content, a colour tile included", async () => {
    renderEditor({ value: "A\nB\n{red}\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(1);
    });
    fireEvent.keyDown(editor.view.dom, { key: "End", ctrlKey: true });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 3, Col 2"));
  });

  it("Ctrl+End on an empty page stays on Ln 1, Col 1", async () => {
    renderEditor({ value: "\n\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6"));
    fireEvent.keyDown(editor.view.dom, { key: "End", ctrlKey: true });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 1, Col 1"));
  });

  it("Enter at the end of a line moves into the blank row under it and adds no line", async () => {
    const onChange = vi.fn();
    renderEditor({ value: "A\nB\n\n\n\n", onChange });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
    });
    fireEvent.keyDown(editor.view.dom, { key: "End", ctrlKey: true });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 2, Col 2"));
    for (const line of [3, 4, 5, 6]) {
      fireEvent.keyDown(editor.view.dom, { key: "Enter" });
      await waitFor(() => expect(meta()).toHaveTextContent(`Ln ${line}, Col 1`));
    }
    expect(lineCount(editor)).toBe(6);
    expect(plain(editor)).toEqual(["A", "B", "", "", "", ""]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Enter at the end of the last row adds nothing and says Row 6 is the last row", async () => {
    renderEditor({ value: "A\nB\nC\nD\nE\nBACK AT 6", boardName: "Kitchen" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
    });
    fireEvent.keyDown(editor.view.dom, { key: "End", ctrlKey: true });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 6, Col 10"));
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    expect(lineCount(editor)).toBe(6);
    expect(meta()).toHaveTextContent("Ln 6, Col 10");
    const hint = await screen.findByTestId("template-last-row-hint");
    expect(hint).toHaveAttribute("aria-live", "polite");
    expect(hint).toHaveTextContent("Row 6 is the last row on Kitchen");
  });

  it("joining two lines puts a blank row back at the bottom, and Undo takes both back", async () => {
    renderEditor({ value: "A\nB\n\n\n\n" });
    const editor = await editorOf();
    const before = editor.getJSON();
    let firstBreak = -1;
    editor.state.doc.descendants((node, pos) => {
      if (firstBreak < 0 && node.type.name === "hardBreak") firstBreak = pos;
    });
    act(() => {
      editor.commands.deleteRange({ from: firstBreak, to: firstBreak + 1 });
    });
    expect(plain(editor)[0]).toBe("AB");
    expect(lineCount(editor)).toBe(6);
    act(() => {
      editor.commands.undo();
    });
    expect(editor.getJSON()).toEqual(before);
  });

  it("draws lines past the board under “End of Kitchen · 6 rows”", async () => {
    renderEditor({ value: "MON\nTUE\nWED\nTHU\nFRI\nSAT\nSUN\nMON", boardName: "Kitchen" });
    await editorOf();
    const end = await screen.findByTestId("template-end-of-board");
    expect(end).toHaveTextContent("End of Kitchen · 6 rows");
  });
});

// FABLE-2689 review follow-up (F6-3, F6-1).
describe("Board rows, review follow-up (FABLE-2689)", () => {
  const plain = (editor: Editor) =>
    editor
      .getText({ blockSeparator: "\n" })
      .replace(/\u200B/g, "")
      .split("\n");
  const lineCount = (editor: Editor) => {
    let lines = 1;
    editor.state.doc.firstChild?.forEach((child) => {
      if (child.type.name === "hardBreak") lines++;
    });
    return lines;
  };
  const linesContent = (texts: string[]) =>
    texts.flatMap((text, i) => [
      ...(text ? [{ type: "text", text }] : []),
      ...(i < texts.length - 1 ? [{ type: "hardBreak" }] : []),
    ]);

  it("Must-fix 1: select all and delete leaves the caret on row 1, and typing goes there", async () => {
    renderEditor({ value: "ONE\nTWO\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.selectAll();
      editor.commands.deleteSelection();
    });
    expect(lineCount(editor)).toBe(6);
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 1, Col 1"));
    act(() => {
      editor.commands.insertContent("A");
    });
    expect(plain(editor)[0]).toBe("A");
  });

  it("Must-fix 4: a paste of 3 lines keeps 6 rows; of 8 lines keeps 8, no blank rows past them", async () => {
    renderEditor({ value: "\n\n\n\n\n" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(1);
      editor.commands.insertContent(linesContent(["A", "B", "C"]));
    });
    expect(lineCount(editor)).toBe(6);
    expect(plain(editor).slice(0, 3)).toEqual(["A", "B", "C"]);
    act(() => {
      editor.commands.setTextSelection(1);
      editor.commands.insertContent(linesContent(["1", "2", "3", "4", "5", "6", "7", "8"]));
    });
    expect(lineCount(editor)).toBe(10);
    expect(plain(editor).at(-1)).toBe("C");
  });

  it("Must-fix 2: Delete lines past the board is one editor transaction; Undo brings them back", async () => {
    const ref = createRef<TipTapTemplateEditorHandle>();
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <TipTapTemplateEditor
          ref={ref}
          value={"A\nB\nC\nD\nE\nF\nG\nH"}
          onChange={vi.fn()}
          showToolbar={false}
          boardLines={6}
        />
      </QueryClientProvider>,
    );
    const editor = await editorOf();
    let taken = false;
    act(() => {
      taken = ref.current!.deletePastLines();
    });
    expect(taken).toBe(true);
    expect(plain(editor)).toEqual(["A", "B", "C", "D", "E", "F"]);
    act(() => {
      editor.commands.undo();
    });
    expect(plain(editor)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
  });

  it("Must-fix 5: Ctrl+Enter with no chip to open is consumed and breaks no line", async () => {
    renderEditor({ value: "{{weather.temp}}\nB\nC\nD\nE\nF" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection(1);
    });
    const handled = !fireEvent.keyDown(editor.view.dom, { key: "Enter", ctrlKey: true });
    expect(handled).toBe(true);
    expect(lineCount(editor)).toBe(6);
    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    expect(!fireEvent.keyDown(editor.view.dom, { key: "Enter", metaKey: true })).toBe(true);
    expect(lineCount(editor)).toBe(6);
  });

  it("Must-fix 3: past the board, Enter at the end names the board's last row, and the hint clears on a caret move", async () => {
    renderEditor({ value: "A\nB\nC\nD\nE\nF\nG\nH", boardName: "Kitchen" });
    const editor = await editorOf();
    act(() => {
      editor.commands.focus();
    });
    fireEvent.keyDown(editor.view.dom, { key: "End", ctrlKey: true });
    await waitFor(() => expect(meta()).toHaveTextContent("Ln 8, Col 2"));
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    expect(lineCount(editor)).toBe(8);
    const hint = await screen.findByTestId("template-last-row-hint");
    expect(hint).toHaveTextContent("Row 6 is the last row on Kitchen");
    act(() => {
      editor.commands.setTextSelection(1);
    });
    await waitFor(() => expect(screen.getByTestId("template-last-row-hint")).toHaveTextContent(/^$/));
  });
});
