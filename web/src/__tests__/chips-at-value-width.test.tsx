/**
 * Z-2 (07c 461:75950): off the caret's line a chip is drawn as its value at
 * the board's tile width, tinted; on the caret's line it shows its name and
 * `= value`. `Names | Values` switches every chip to its name.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FormulaIdeBridge,
  FormulaIdeContext,
  type OpenFormulaRequest,
} from "@/components/formula-ide/formula-ide-context";
import { resetChipsShowForTests, setChipsShow, useChipsShow } from "@/components/tiptap-template-editor/chips-show";
import { ChipsShowSwitch } from "@/components/tiptap-template-editor/components/ChipsShowSwitch";
import { FormulaNodeView } from "@/components/tiptap-template-editor/node-views/FormulaNodeView";
import { VariableNodeView } from "@/components/tiptap-template-editor/node-views/VariableNodeView";
import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";

vi.mock("@/lib/api", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    api: {
      ...(mod.api as object),
      getTemplateVariables: vi.fn().mockResolvedValue({ variables: {}, max_lengths: {}, colors: {}, symbols: [] }),
    },
  };
});

const value = (text: string) => ({ line: 1, start: 0, value: { kind: "value" as const, text }, state: "ok" as const });

function bridge(overrides: Partial<FormulaIdeBridge> = {}): FormulaIdeBridge {
  return { hint: () => undefined, openFormula: vi.fn(() => false), inspectFormula: vi.fn(), ...overrides };
}

function renderVariable(b: FormulaIdeBridge) {
  const props = {
    node: { attrs: { pluginId: "date_time", field: "day_of_week", filters: [] } },
  } as unknown as Parameters<typeof VariableNodeView>[0];
  return render(
    <FormulaIdeContext.Provider value={b}>
      <VariableNodeView {...props} />
    </FormulaIdeContext.Provider>,
  );
}

function renderFormula(b: FormulaIdeBridge, expression: string) {
  const props = {
    node: { attrs: { expression, autoOpen: false }, nodeSize: 1 },
    updateAttributes: vi.fn(),
    deleteNode: vi.fn(),
  } as unknown as Parameters<typeof FormulaNodeView>[0];
  return render(
    <FormulaIdeContext.Provider value={b}>
      <FormulaNodeView {...props} />
    </FormulaIdeContext.Provider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  resetChipsShowForTests();
});
afterEach(() => {
  act(() => setChipsShow("values"));
});

describe("a variable chip at value width", () => {
  it("draws its value in a tinted value chip beside the name atom", () => {
    renderVariable(bridge({ variableHint: () => value("Saturday") }));
    const chip = screen.getByTestId("variable-value-chip");
    expect(chip).toHaveTextContent(/^Saturday$/);
    expect(chip.className).toMatch(/\buppercase\b/);
    expect(chip.className).toMatch(/bg-tag-variable/);
  });

  it("takes the template grid's letter spacing back, so each character is one board column (FABLE-2687 M3)", () => {
    renderVariable(bridge({ variableHint: () => value("Saturday") }));
    expect(screen.getByTestId("variable-value-chip").style.letterSpacing).toBe(
      "var(--template-letter-spacing, inherit)",
    );
  });

  // FABLE-WALK-6 F6-1 (470:78167): the caret's line re-lays nothing. The
  // name atom beside a value is never drawn in the line (the card's last row
  // reads it), and the value chip never steps aside on the caret's line.
  it("keeps its value on the caret's line: no name swap, no reflow (F6-1)", () => {
    renderVariable(bridge({ variableHint: () => value("Saturday") }));
    expect(screen.getByTestId("variable-atom-chip").className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(screen.getByTestId("variable-atom-chip").className).not.toContain("data-caret-line");
    expect(screen.getByTestId("variable-value-chip").className).not.toContain("data-caret-line");
  });

  it("draws a blank in Missing data as ??? at value width, not a red name box (F6-1)", () => {
    renderVariable(
      bridge({
        variableHint: () => ({ line: 1, start: 0, value: { kind: "error", tag: "???" }, state: "error" }),
      }),
    );
    const chip = screen.getByTestId("variable-value-chip");
    expect(chip).toHaveTextContent(/^\?\?\?$/);
    expect(chip).toHaveAttribute("data-missing");
    expect(chip.className).toMatch(/text-destructive/);
  });

  it("puts the caret before itself on a click (F6-1)", () => {
    const setTextSelection = vi.fn();
    const focus = vi.fn();
    const editor = { isDestroyed: false, commands: { setTextSelection }, view: { focus } };
    const props = {
      node: { attrs: { pluginId: "date_time", field: "day_of_week", filters: [] } },
      editor,
      getPos: () => 7,
    } as unknown as Parameters<typeof VariableNodeView>[0];
    render(
      <FormulaIdeContext.Provider value={bridge({ variableHint: () => value("Saturday") })}>
        <VariableNodeView {...props} />
      </FormulaIdeContext.Provider>,
    );
    fireEvent.click(screen.getByTestId("variable-value-chip"));
    expect(setTextSelection).toHaveBeenCalledWith(7);
    expect(focus).toHaveBeenCalled();
  });

  it("draws the name everywhere, with no value box, in Names", () => {
    act(() => setChipsShow("names"));
    renderVariable(bridge({ variableHint: () => value("Saturday") }));
    expect(screen.queryByTestId("variable-value-chip")).toBeNull();
    expect(screen.getByTestId("variable-atom-chip").querySelector('[data-slot="formula-atom-value"]')).toBeNull();
  });
});

describe("a formula chip at value width", () => {
  it("draws a colour result as its tile, never = {66}", () => {
    renderFormula(bridge({ hint: () => value("{66}") }), "IF(countdown.days<1,{66},{63})");
    const chip = screen.getByTestId("formula-value-chip");
    expect(chip.querySelector('[data-board-color="66"]')).not.toBeNull();
    expect(chip).not.toHaveTextContent("{66}");
  });

  // FABLE-2689 should-fix: in Missing a formula with a blank input prints #REF.
  it("draws #REF as the board prints it, in red, not a red name box", () => {
    renderFormula(
      bridge({ hint: () => ({ line: 1, start: 0, value: { kind: "error", tag: "#REF" }, state: "error" }) }),
      '"LUNCH: " & random.choice',
    );
    const chip = screen.getByTestId("formula-value-chip");
    expect(chip).toHaveTextContent(/^#REF$/);
    expect(chip).toHaveAttribute("data-missing");
  });

  it("draws a text result as the board prints it", () => {
    renderFormula(bridge({ hint: () => value("Launch") }), "UPPER(countdown.event_name)");
    expect(screen.getByTestId("formula-value-chip")).toHaveTextContent(/^Launch$/);
  });
});

describe("Names | Values", () => {
  it("starts on Values and remembers Names", async () => {
    function Probe() {
      return <span data-testid="probe">{useChipsShow()}</span>;
    }
    render(
      <>
        <ChipsShowSwitch />
        <Probe />
      </>,
    );
    expect(screen.getByRole("button", { name: "Values" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Names" }));
    expect(screen.getByTestId("probe")).toHaveTextContent("names");
    expect(window.localStorage.getItem("fiestaboard.templateEditor.chipsShow")).toBe("names");
  });

  it("is one toggle in a squeezed header that switches Values to Names (FABLE-2687 M6)", async () => {
    render(<ChipsShowSwitch />);
    await userEvent.click(screen.getByRole("button", { name: "Chips show · Values" }));
    // One way to say the state: the name, not aria-pressed too (FABLE-2687 re-review).
    const toggle = screen.getByRole("button", { name: "Chips show · Names" });
    expect(toggle).not.toHaveAttribute("aria-pressed");
  });

  // W8-B (#2691): from 1280 px the switch is always reachable in the header,
  // even when the Explorer squeezes the header under 300 px.
  it("keeps its one toggle at every header width when the host says it must stay", () => {
    render(<ChipsShowSwitch alwaysInHeader />);
    const toggle = screen.getByRole("button", { name: "Chips show · Values" });
    expect(toggle.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(toggle.className).toContain("@min-[420px]/card-header:hidden");
  });

  it("lets the squeezed header drop the toggle by default (FABLE-2687 M6)", () => {
    render(<ChipsShowSwitch />);
    expect(screen.getByRole("button", { name: "Chips show · Values" }).className).toMatch(/(^|\s)hidden(\s|$)/);
  });

  it("is off in Plain, saying chips show in Rich", () => {
    render(<ChipsShowSwitch plain />);
    expect(screen.getByRole("button", { name: "Names" })).toBeDisabled();
    expect(screen.getByLabelText("Chips show in Rich")).toBeInTheDocument();
  });
});

// FABLE-WALK-6 F6-1 (470:78167): the one chip the caret touches is marked
// (an outline that adds no size) and read in the card's last row.
describe("the chip the caret touches", () => {
  async function renderEditor(text: string, b: FormulaIdeBridge | null = null) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <FormulaIdeContext.Provider value={b}>
          <TipTapTemplateEditor value={text} onChange={vi.fn()} showToolbar={false} boardLines={6} boardWidth={22} />
        </FormulaIdeContext.Provider>
      </QueryClientProvider>,
    );
    let editor: Editor | undefined;
    await waitFor(() => {
      editor = (document.querySelector(".ProseMirror") as HTMLElement & { editor?: Editor }).editor;
      expect(editor).toBeDefined();
    });
    return editor!;
  }
  const atoms = () => Array.from(document.querySelectorAll('[data-testid="variable-atom-chip"]'));

  it("marks only the chip after the caret, and only while the template has focus", async () => {
    const editor = await renderEditor("{{weather.temp}}\n{{weather.temp}}\n\n\n\n");
    act(() => {
      editor.commands.setTextSelection(1);
    });
    expect(document.querySelectorAll("[data-chip-touched]")).toHaveLength(0);
    act(() => {
      editor.view.focus();
    });
    await waitFor(() => expect(document.querySelectorAll("[data-chip-touched]")).toHaveLength(1));
    const [first, second] = atoms();
    expect(first.closest("[data-chip-touched]")).not.toBeNull();
    expect(second.closest("[data-chip-touched]")).toBeNull();
  });

  it("marks nothing on a line without chips", async () => {
    const editor = await renderEditor("{{weather.temp}}\nPLAIN\n\n\n\n");
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    expect(document.querySelectorAll("[data-chip-touched]")).toHaveLength(0);
  });

  it("reads the touched variable's full name and value, in board case, in the card's last row", async () => {
    const editor = await renderEditor(
      "{{date_time.day_of_week}}\n\n\n\n\n",
      bridge({ variableHint: () => value("Saturday") }),
    );
    const readout = document.querySelector('[data-slot="chip-readout"]') as HTMLElement;
    // Reserved from the first paint; while the caret touches no chip it holds the
    // line count alone (F7-3: the count moved here from the Template header).
    expect(readout).toBeInTheDocument();
    expect(readout).toHaveTextContent(/^1 \/ 6 lines$/);
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(1);
    });
    await waitFor(() => expect(readout).toHaveTextContent("date_time.day_of_week = SATURDAY"));
  });

  it("reads a formula, and a colour result as its tile and name", async () => {
    const editor = await renderEditor(
      "{{= IF(countdown.days<1,1,2) }}\n\n\n\n\n",
      bridge({ hint: () => value("{66}") }),
    );
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(1);
    });
    const readout = document.querySelector('[data-slot="chip-readout"]') as HTMLElement;
    await waitFor(() => expect(readout).toHaveTextContent("IF(countdown.days<1,1,2) = Green"));
    expect(readout.querySelector('[data-board-color="66"]')).not.toBeNull();
    expect(readout).not.toHaveTextContent("= {66}");
  });

  it("says a blank value in Missing data is blank there", async () => {
    const editor = await renderEditor(
      "{{date_time.day_of_week}}\n\n\n\n\n",
      bridge({
        variableHint: () => ({ line: 1, start: 0, value: { kind: "error", tag: "???" }, state: "error" }),
        preview: {
          target: { boardId: "b" } as never,
          context: { missing: ["date_time"] },
          boardCols: 22,
          boardRows: 6,
        },
      }),
    );
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(1);
    });
    const readout = document.querySelector('[data-slot="chip-readout"]') as HTMLElement;
    await waitFor(() => expect(readout).toHaveTextContent("date_time.day_of_week = ??? · blank in Missing data"));
  });

  // FABLE-2689 Must-fix 3: the last-row hint is drawn in the card's last row,
  // which has the room at every width.
  it("says Row 6 is the last row in the card's last row", async () => {
    const editor = await renderEditor("A\nB\nC\nD\nE\nF", bridge());
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    });
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    const readout = document.querySelector('[data-slot="chip-readout"]') as HTMLElement;
    await waitFor(() => expect(readout).toHaveTextContent("Row 6 is the last row on the board"));
  });

  // FABLE-2689 Must-fix 7: name and value are one size, and the name gives way.
  it("sets the name at the row's size and keeps the value whole", async () => {
    const editor = await renderEditor(
      "{{date_time.day_of_week}}\n\n\n\n\n",
      bridge({ variableHint: () => value("Saturday") }),
    );
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(1);
    });
    const readout = document.querySelector('[data-slot="chip-readout"]') as HTMLElement;
    await waitFor(() => expect(readout).toHaveTextContent("= SATURDAY"));
    const name = readout.querySelector('[data-slot="chip-readout-name"]') as HTMLElement;
    const val = readout.querySelector('[data-slot="chip-readout-value"]') as HTMLElement;
    expect(name.className).toMatch(/text-\[11px\]/);
    expect(name.className).toMatch(/\btruncate\b/);
    expect(val.className).toMatch(/\bshrink-0\b/);
  });

  // binding: openChip
  it("opens the touched formula with Ctrl+Enter", async () => {
    const openFormula = vi.fn((_request: OpenFormulaRequest) => true);
    const editor = await renderEditor(
      "{{= UPPER(countdown.event_name) }}\n\n\n\n\n",
      bridge({ hint: () => value("Launch"), openFormula }),
    );
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(1);
    });
    await waitFor(() => expect(document.querySelectorAll("[data-chip-touched]")).toHaveLength(1));
    fireEvent.keyDown(editor.view.dom, { key: "Enter", ctrlKey: true });
    expect(openFormula).toHaveBeenCalledTimes(1);
    expect(openFormula.mock.calls[0][0]).toMatchObject({ expression: "UPPER(countdown.event_name)" });
  });
});
