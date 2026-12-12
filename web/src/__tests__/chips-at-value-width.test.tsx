/**
 * Z-2 (07c 461:75950): off the caret's line a chip is drawn as its value at
 * the board's tile width, tinted; on the caret's line it shows its name and
 * `= value`. `Names | Values` switches every chip to its name.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type FormulaIdeBridge, FormulaIdeContext } from "@/components/formula-ide/formula-ide-context";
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

  it("shows the name atom only on the caret's line", () => {
    renderVariable(bridge({ variableHint: () => value("Saturday") }));
    expect(screen.getByTestId("variable-atom-chip").className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(screen.getByTestId("variable-atom-chip").className).toContain("[[data-caret-line]_&]:inline-flex");
    expect(screen.getByTestId("variable-value-chip").className).toContain("[[data-caret-line]_&]:hidden");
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

  it("is off in Plain, saying chips show in Rich", () => {
    render(<ChipsShowSwitch plain />);
    expect(screen.getByRole("button", { name: "Names" })).toBeDisabled();
    expect(screen.getByLabelText("Chips show in Rich")).toBeInTheDocument();
  });
});

describe("the caret's line", () => {
  it("marks only the chips on the caret's line", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TipTapTemplateEditor
          value={"{{weather.temp}}\n{{weather.temp}}\n\n\n\n"}
          onChange={vi.fn()}
          showToolbar={false}
          boardLines={6}
          boardWidth={22}
        />
      </QueryClientProvider>,
    );
    let editor: Editor | undefined;
    await waitFor(() => {
      editor = (document.querySelector(".ProseMirror") as HTMLElement & { editor?: Editor }).editor;
      expect(editor).toBeDefined();
    });
    act(() => {
      editor!.commands.setTextSelection(1);
    });
    // Unfocused, no line is the caret's (FABLE-2687 S1).
    expect(document.querySelectorAll("[data-caret-line]")).toHaveLength(0);
    act(() => {
      editor!.view.focus();
    });
    await waitFor(() => expect(document.querySelectorAll("[data-caret-line]")).toHaveLength(1));
    const [first, second] = Array.from(document.querySelectorAll('[data-testid="variable-atom-chip"]'));
    expect(first.closest("[data-caret-line]")).not.toBeNull();
    expect(second.closest("[data-caret-line]")).toBeNull();
  });
});
