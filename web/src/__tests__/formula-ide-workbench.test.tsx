import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { type ReactNode, useCallback, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { FormulaBuilderCard, GeneratedCodeCard } from "@/components/formula-ide/formula-builder-card";
import { FormulaCodeCard } from "@/components/formula-ide/formula-code-card";
import { type FormulaIdeBridge, FormulaIdeContext } from "@/components/formula-ide/formula-ide-context";
import { FormulaWorkbenchLeft } from "@/components/formula-ide/formula-workbench";
import type { OpenFormulaState } from "@/components/formula-ide/use-formula-ide";
import type { WorkbenchProps } from "@/components/formula-ide/workbench-types";

import { server } from "./mocks/server";

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

function Workbench({
  card,
  initial,
  onState,
  extra,
}: {
  card: (props: WorkbenchProps) => ReactNode;
  initial: OpenFormulaState;
  onState?: (state: OpenFormulaState | null) => void;
  extra?: Partial<WorkbenchProps>;
}) {
  const [open, setOpenState] = useState<OpenFormulaState | null>(initial);
  // Stable, like the hook's state setter.
  const setOpen: WorkbenchProps["setOpen"] = useCallback(
    (next) =>
      setOpenState((current) => {
        const value = typeof next === "function" ? next(current) : next;
        onState?.(value);
        return value;
      }),
    [onState],
  );
  return (
    <>
      {card({
        open,
        setOpen,
        focus: null,
        setFocus: vi.fn(),
        inspect: false,
        iteration: 0,
        formula: undefined,
        cell: null,
        diagnostics: null,
        rendered: [],
        trace: null,
        traceLoading: false,
        traceFailed: false,
        sourceMapStatus: null,
        renderFailed: false,
        boardCols: 22,
        onReplaceFormula: vi.fn(),
        ...extra,
      })}
      {open && <GeneratedCodeCard {...({ open, setOpen } as WorkbenchProps)} />}
    </>
  );
}

const opened = (overrides: Partial<OpenFormulaState> = {}): OpenFormulaState => ({
  key: 1,
  tab: "builder",
  draft: null,
  expression: "",
  apply: vi.fn(),
  cancel: vi.fn(),
  ...overrides,
});

describe("FormulaBuilderCard", () => {
  it("writes a fallback recipe as plain formula text", async () => {
    const apply = vi.fn();
    wrap(<Workbench card={(p) => <FormulaBuilderCard {...p} />} initial={opened({ apply })} />);
    const recipes = screen.getByRole("radiogroup", { name: "Recipes" });
    await userEvent.click(within(recipes).getByRole("radio", { name: /Fallback when missing/ }));
    await userEvent.type(screen.getByLabelText("Value"), "weather.temp");
    await waitFor(() =>
      expect(screen.getByTestId("generated-code-text")).toHaveTextContent('DEFAULT( weather.temp, "--" )'),
    );
    // A new formula (empty chip) is inserted, not updated (UX-2-5).
    await userEvent.click(screen.getByRole("button", { name: /Insert formula/ }));
    expect(apply).toHaveBeenCalledWith('DEFAULT(weather.temp, "--")');
  });

  // BB-B-14: a hand-written formula is not a blank recipe the Builder would
  // overwrite; it says it can't show it and offers Code.
  it("does not dress a hand-written formula up as an empty recipe", async () => {
    const onState = vi.fn();
    wrap(
      <Workbench
        card={(p) => <FormulaBuilderCard {...p} />}
        initial={opened({ expression: "1 / 0" })}
        onState={onState}
      />,
    );
    expect(screen.getByText(/Builder can’t show this formula/)).toBeInTheDocument();
    const recipes = screen.getByRole("radiogroup", { name: "Recipes" });
    expect(within(recipes).queryByRole("radio", { checked: true })).toBeNull();
    expect(screen.queryByLabelText("List")).toBeNull();
    expect(screen.getByRole("button", { name: /Update formula/ })).toBeDisabled();
    expect(screen.getByTestId("generated-code-text")).toHaveTextContent("1 / 0");
  });

  it("sums the list's column budget against the board", async () => {
    wrap(<Workbench card={(p) => <FormulaBuilderCard {...p} />} initial={opened()} />);
    await userEvent.click(screen.getByRole("button", { name: /Add a column/ }));
    await userEvent.click(screen.getByRole("button", { name: /Add a column/ }));
    expect(screen.getByTestId("column-budget")).toHaveTextContent("5 + 1 + 5 = 11 of 22 columns · fits on every row");
  });

  it("switches to Code from the generated code", async () => {
    const onState = vi.fn();
    wrap(<Workbench card={(p) => <FormulaBuilderCard {...p} />} initial={opened()} onState={onState} />);
    await userEvent.click(screen.getByRole("button", { name: "Edit in Code" }));
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ tab: "code" }));
  });

  it("cancels on Esc, as the Code card does (UX-2-5)", () => {
    const apply = vi.fn();
    const cancel = vi.fn();
    wrap(<Workbench card={(p) => <FormulaBuilderCard {...p} />} initial={opened({ apply, cancel })} />);
    fireEvent.keyDown(screen.getByTestId("formula-builder-card"), { key: "Escape" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    expect(screen.queryByTestId("formula-builder-card")).toBeNull();
  });

  it("cancels without applying", async () => {
    const apply = vi.fn();
    const cancel = vi.fn();
    wrap(<Workbench card={(p) => <FormulaBuilderCard {...p} />} initial={opened({ apply, cancel })} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });
});

// Over 60 characters, so it opens pretty-printed (Y-6: shorter ones stay on one line).
const LONG_IF = 'IF(weather.temperature > 80, "TOO HOT TODAY", "NICE OUT TODAY")';

describe("FormulaCodeCard", () => {
  // axe color-contrast at 1440 light: `--warning` is a fill token (about 3:1
  // on the light surface); code text uses the kit's ink tokens.
  it("colours code with ink tokens, never the warning fill", () => {
    wrap(
      <Workbench
        card={(p) => <FormulaCodeCard {...p} />}
        initial={opened({ tab: "code", expression: "SUM(1, 80)" })}
      />,
    );
    const css = [...document.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");
    expect(css).toContain("var(--hue-yellow)");
    expect(css).not.toMatch(/color:\s*var\(--warning\)/);
  });

  it("pretty-prints the chip's formula and writes it back flat once valid", async () => {
    const apply = vi.fn();
    wrap(
      <Workbench
        card={(p) => <FormulaCodeCard {...p} />}
        initial={opened({ tab: "code", expression: LONG_IF, apply })}
      />,
    );
    const code = screen.getByTestId("formula-code");
    expect(code.querySelectorAll(".cm-line")).toHaveLength(5);
    await waitFor(() => expect(screen.getByText("Valid")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: /Update formula/ }));
    expect(apply).toHaveBeenCalledWith(LONG_IF);
  });

  // BB-B-13: the docked editor opens under the preview, sometimes below the
  // fold; opening a chip brings the line being edited into view. Not the whole
  // card: its foot scrolled the board off screen (FABLE-2649, FP-3).
  it("scrolls the edited line into view, not the whole card", () => {
    const original = Element.prototype.scrollIntoView;
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      wrap(
        <Workbench card={(p) => <FormulaCodeCard {...p} />} initial={opened({ tab: "code", expression: "1 / 0" })} />,
      );
      const card = screen.getByTestId("formula-code-card");
      expect(scrolled).not.toContain(card);
      expect(scrolled).toHaveLength(1);
      expect(card.contains(scrolled[0])).toBe(true);
      expect(scrolled[0].querySelector(".cm-editor")).not.toBeNull();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

// FABLE-WALK-4 Y-6 (07c 448:72407, states 448:74851): one result row inside
// the workbench says what the formula puts on the board, at every width.
describe("FormulaCodeCard result row (Y-6)", () => {
  const bridge: FormulaIdeBridge = {
    hint: () => undefined,
    openFormula: () => false,
    inspectFormula: () => undefined,
    preview: { target: { deviceType: "flagship", boardId: "kitchen" }, context: null, boardCols: 22, boardRows: 6 },
  };
  function renders(value: string) {
    server.use(
      http.post("/api/templates/render", () =>
        HttpResponse.json({
          rendered: value,
          lines: [value],
          line_count: 1,
          diagnostics: {
            formulas: [{ line: 1, start: 0, end: 9, source: "x", value, error: null, error_at: null, message: null }],
            lines: [],
          },
        }),
      ),
    );
  }
  function openCode(expression: string, extra?: Partial<WorkbenchProps>) {
    return wrap(
      <FormulaIdeContext.Provider value={bridge}>
        <Workbench
          card={(p) => <FormulaCodeCard {...p} />}
          initial={opened({ tab: "code", expression })}
          extra={extra}
        />
      </FormulaIdeContext.Provider>,
    );
  }

  it("shows the value in board case and the columns it takes", async () => {
    renders("Saturday");
    openCode("UPPER(date_time.day_of_week)");
    const row = await screen.findByTestId("formula-result-row");
    await waitFor(() => expect(row).toHaveTextContent("→ SATURDAY · 8 of 22 columns"));
  });

  it("says how much a value too long for the board loses, in the overflow card's words", async () => {
    renders("SATURDAY, DECEMBER 12, 2026");
    openCode("date_time.long");
    const row = await screen.findByTestId("formula-result-row");
    await waitFor(() => expect(row).toHaveTextContent("27 of 22 columns · 5 cut off"));
  });

  it("says when the formula's line is past the board's last row", async () => {
    renders("SOUP");
    openCode("date_time.day", {
      formula: { line: 8, start: 0, end: 4, source: "x", value: "SOUP", error: null, error_at: null, message: null },
      rendered: ["A", "B", "C", "D", "E", "F"],
    });
    expect(await screen.findByTestId("formula-result-row")).toHaveTextContent(
      "Line 8 is past the board’s 6 rows · it won’t show",
    );
  });

  it("says how to close it and what comes back", () => {
    renders("SOUP");
    openCode("date_time.day");
    expect(screen.getByText("Esc closes · the Inspector comes back")).toBeInTheDocument();
  });

  it("opens a formula of 60 characters or fewer on one line", () => {
    renders("SATURDAY");
    openCode("UPPER(date_time.day_of_week)");
    expect(screen.getByTestId("formula-code").querySelectorAll(".cm-line")).toHaveLength(1);
  });
});

// Y-6: the result row replaced the "Line N produces" card, which pushed the Console down.
it("puts nothing under the template while Code is open on a chip", () => {
  const formula = { line: 1, start: 0, end: 4, source: "x", value: "SOUP", error: null, error_at: null, message: null };
  const line = {
    line: 1,
    first_row: 1,
    rows_wanted: 1,
    rows_shown: 1,
    clip: null,
    clip_line: null,
    widest: 4,
    cut: false,
    hidden: [],
  };
  wrap(
    <Workbench
      card={(p) => <FormulaWorkbenchLeft {...p} />}
      initial={opened({ tab: "code", expression: "x" })}
      extra={{ formula, diagnostics: { formulas: [formula], lines: [line] }, rendered: ["SOUP"] }}
    />,
  );
  expect(screen.queryByTestId("line-produces")).toBeNull();
});

// FABLE-2685 must-fix 4: the row counts what the board shows and uses the board's rows.
describe("FormulaCodeCard result row, review follow-up (FABLE-2685 M4)", () => {
  const bridge: FormulaIdeBridge = {
    hint: () => undefined,
    openFormula: () => false,
    inspectFormula: () => undefined,
    preview: { target: { deviceType: "flagship", boardId: "kitchen" }, context: null, boardCols: 22, boardRows: 6 },
  };
  function renders(value: string, error: { error: string; message: string } | null = null) {
    const formula = {
      line: 1,
      start: 0,
      end: 9,
      source: "x",
      value,
      error: error?.error ?? null,
      error_at: null,
      message: error?.message ?? null,
    };
    server.use(
      http.post("/api/templates/render", () =>
        HttpResponse.json({
          rendered: value,
          lines: [value],
          line_count: 1,
          diagnostics: { formulas: [formula], lines: [] },
        }),
      ),
    );
  }
  function openCode(expression: string, extra?: Partial<WorkbenchProps>) {
    return wrap(
      <FormulaIdeContext.Provider value={bridge}>
        <Workbench
          card={(p) => <FormulaCodeCard {...p} />}
          initial={opened({ tab: "code", expression })}
          extra={extra}
        />
      </FormulaIdeContext.Provider>,
    );
  }

  it("counts a colour code as the one tile the board shows, and draws it as a tile", async () => {
    renders("{66}");
    openCode('COLOR("green")');
    const row = await screen.findByTestId("formula-result-row");
    await waitFor(() => expect(row).toHaveTextContent("1 of 22 columns"));
    expect(row).not.toHaveTextContent("{66}");
    expect(row.querySelectorAll('[data-slot="result-tile"]')).toHaveLength(1);
  });

  it("names the missing value as the no-data row, not as a formula it can't read", async () => {
    renders("", { error: "#REF", message: "No value at date_time.day_of_week" });
    openCode("UPPER(date_time.day_of_week)");
    const row = await screen.findByTestId("formula-result-row");
    await waitFor(() => expect(row).toHaveTextContent("→ #REF · no value for date_time.day_of_week"));
    expect(row).not.toHaveTextContent("Can’t read this yet");
  });

  it("measures past-the-board against the board's rows, not the rendered lines", async () => {
    renders("SOUP");
    openCode("date_time.day", {
      formula: { line: 3, start: 0, end: 4, source: "x", value: "SOUP", error: null, error_at: null, message: null },
      rendered: ["ONE"],
    });
    const row = await screen.findByTestId("formula-result-row");
    await waitFor(() => expect(row).toHaveTextContent("→ SOUP"));
    expect(row).not.toHaveTextContent("past the board");
  });
});
