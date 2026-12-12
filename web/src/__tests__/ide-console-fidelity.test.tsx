/**
 * BB-FP-18 (Figma 184:159319): the console's Problems / Warnings / Sent tabs
 * share the list's width, and a formula problem reads "#REF · Line 2" with the
 * hub's message beside it, not "Formula error · Row 2" over "Formula #REF: …".
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { IdeConsole, IdeProblemList } from "@/components/ide/ide-console";
import type { CreatorIdeState } from "@/components/ide/use-creator-ide";
import { problemsFromValidation, problemTitleParts } from "@/lib/ide/problems";

describe("console fidelity (BB-FP-18)", () => {
  it("stretches the three tabs across the list", () => {
    const ide = { problems: [], warnings: [], sends: [], sendsError: false } as unknown as CreatorIdeState;
    render(<IdeConsole ide={ide} tab="problems" onTabChange={() => {}} />);
    for (const tab of screen.getAllByRole("tab")) expect(tab).toHaveClass("flex-1");
  });

  // FABLE-2687 M5: a line that fits today is a warning in the amber row's words, never "cut off".
  it("words a can-grow line as the amber row does", () => {
    render(
      <IdeProblemList
        layout="inline"
        emptyLabel="none"
        problems={[
          {
            id: "g",
            severity: "warning",
            kind: "line_too_long",
            line: 1,
            message: "Line may be too long (up to 31 chars, max 22)",
            overflow: { columns: 31, maxColumns: 22 },
            grow: { now: 15 },
          },
        ]}
      />,
    );
    expect(screen.getByText("Fits now · can grow · Line 1")).toBeInTheDocument();
    expect(screen.getByText("15 of 22 columns now, up to 31")).toBeInTheDocument();
    expect(screen.queryByText(/cut off/)).toBeNull();
  });

  it("titles a formula problem by its error tag and keeps the hub's reason as detail", () => {
    render(
      <IdeProblemList
        layout="inline"
        emptyLabel="none"
        problems={[
          { id: "f", severity: "error", kind: "formula", line: 2, message: "Formula #REF: Unknown source: missing" },
        ]}
      />,
    );
    expect(screen.getByText("#REF · Line 2")).toBeInTheDocument();
    expect(screen.getByText("Unknown source: missing")).toBeInTheDocument();
    expect(screen.queryByText(/Formula error/)).toBeNull();
  });

  it("leaves other problems' wording alone", () => {
    expect(problemTitleParts({ kind: "line_too_long", message: "Line 3 is 24 of 22 columns" })).toEqual({
      tag: null,
      detail: "Line 3 is 24 of 22 columns",
    });
    expect(problemTitleParts({ kind: "formula", message: "Formula #DIV/0: Division by zero" })).toEqual({
      tag: "#DIV/0",
      detail: "Division by zero",
    });
  });

  // UX-4-3: the console row says a cut line in the H4 card's words.
  it("words a too-long line as the H4 card does: columns of the board, and how many are cut off", () => {
    render(
      <IdeProblemList
        layout="inline"
        emptyLabel="none"
        problems={problemsFromValidation([
          {
            line: 14,
            column: 34,
            message: "Line may be too long (up to 85 chars, max 34)",
            code: "line_too_long",
            max_length: 85,
          },
        ])}
      />,
    );
    expect(screen.getByText("85 of 34 columns · 51 cut off")).toBeInTheDocument();
    expect(screen.queryByText(/up to 85 chars/)).toBeNull();
  });
});
