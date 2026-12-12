import { renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWrapLines } from "@/components/complex-editing/use-wrap-lines";

vi.mock("sonner", () => ({
  toast: Object.assign(
    vi.fn(() => "toast-1"),
    { error: vi.fn(), dismiss: vi.fn() },
  ),
}));

const KITCHEN = ["THIS LINE IS MUCH TOO LONG FOR THE KITCHEN", "LUNCH AT NOON", "", "BACK BY 2", "", ""];
const meta = (lines: string[]) => ({ lines, alignments: lines.map(() => "left"), wraps: lines.map(() => false) });

function setup(lines: string[], { replaces = true, wraps }: { replaces?: boolean; wraps?: boolean[] } = {}) {
  const replaceRows = vi.fn(() => replaces);
  const applyRows = vi.fn();
  const undo = vi.fn();
  const { result } = renderHook(() =>
    useWrapLines({
      rows: 6,
      cols: 22,
      boardName: "Kitchen",
      read: () => ({ ...meta(lines), ...(wraps && { wraps }) }),
      blankAlignment: "left",
      replaceRows,
      applyRows,
      undo,
    }),
  );
  return { wrap: result.current, replaceRows, applyRows, undo };
}

/** The last toast's Undo action. */
function toastUndo(): () => void {
  const options = vi.mocked(toast).mock.calls.at(-1)?.[1] as unknown as { action: { onClick: () => void } };
  return options.action.onClick;
}

beforeEach(() => {
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.dismiss).mockClear();
});

describe("useWrapLines (X-1)", () => {
  it("pushes the lines below down and turns wrap on as one replace step", () => {
    const { wrap, replaceRows } = setup(KITCHEN);
    wrap([1]);
    expect(replaceRows).toHaveBeenCalledWith({
      lines: [KITCHEN[0], "", "LUNCH AT NOON", "", "BACK BY 2", ""],
      alignments: Array(6).fill("left"),
      wraps: [true, false, false, false, false, false],
    });
  });

  it("says which line wrapped, with an Undo that steps the editor back", () => {
    const { wrap, undo } = setup(KITCHEN);
    wrap([1]);
    expect(toast).toHaveBeenCalledWith("Line 1 wrapped", expect.objectContaining({ action: expect.anything() }));
    toastUndo()();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("changes nothing on a full board and says why", () => {
    const { wrap, replaceRows, applyRows } = setup([KITCHEN[0], "B", "C", "D", "E", "F"]);
    wrap([1]);
    expect(replaceRows).not.toHaveBeenCalled();
    expect(applyRows).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Kitchen has 6 rows · this needs 7");
  });

  it("only turns wrap on when no row moves, and Undo turns it off again", () => {
    const lines = [KITCHEN[0], "", "LUNCH", "", "", ""];
    const { wrap, replaceRows, applyRows } = setup(lines);
    wrap([1]);
    expect(replaceRows).not.toHaveBeenCalled();
    expect(applyRows).toHaveBeenLastCalledWith(
      expect.objectContaining({ lines, wraps: [true, false, false, false, false, false] }),
    );
    toastUndo()();
    expect(applyRows).toHaveBeenLastCalledWith(meta(lines));
  });

  it("applies the rows directly where the editor has no one-step replace", () => {
    const { wrap, applyRows } = setup(KITCHEN, { replaces: false });
    wrap([1]);
    expect(applyRows).toHaveBeenCalledWith(
      expect.objectContaining({ wraps: [true, false, false, false, false, false] }),
    );
    toastUndo()();
    expect(applyRows).toHaveBeenLastCalledWith(meta(KITCHEN));
  });

  it("counts the lines it wrapped", () => {
    const lines = [KITCHEN[0], "LUNCH", "SEE YOU ALL AT SIX PM IN THE DINING ROOM", "", "", ""];
    const { wrap } = setup(lines);
    wrap([1, 3]);
    expect(toast).toHaveBeenCalledWith("2 lines wrapped", expect.anything());
  });

  // FABLE-2680 M3: a line with variables cannot push past the text under it.
  it("changes nothing when text is under a line with variables, and names it", () => {
    const { wrap, replaceRows, applyRows } = setup([
      "{{news.headline}} AND A LOT MORE TEXT HERE",
      "LUNCH",
      "",
      "",
      "",
      "",
    ]);
    wrap([1]);
    expect(replaceRows).not.toHaveBeenCalled();
    expect(applyRows).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Line 2 is in the way · wraps only into blank rows under it");
  });

  it("says nothing when the line already fits", () => {
    const { wrap, applyRows } = setup(["SHORT", "", "", "", "", ""]);
    wrap([1]);
    expect(applyRows).toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("names the line where it is now after a pull up", () => {
    const { wrap } = setup(["", "", "", "HELLO WORLD", "LUNCH AT NOON TODAY FOR EVERYONE IN THE OFFICE", ""]);
    wrap([5]);
    expect(toast).toHaveBeenCalledWith("Line 4 wrapped", expect.anything());
  });

  it("can take back its toast when wrap is turned off again", () => {
    const { wrap } = setup(KITCHEN);
    wrap([1]);
    wrap.dismiss();
    expect(toast.dismiss).toHaveBeenCalledWith("toast-1");
  });
});

describe("useWrapLines ahead of growth (Z-1)", () => {
  const LAUNCH = ["NOW {{countdown.event_name}} {{date_time.year}}", "", "", "", "", ""];

  it("sets wrap without moving a row and says the line will wrap when it grows", () => {
    const { wrap, replaceRows, applyRows } = setup(LAUNCH);
    const today = Object.assign((text: string) => (text === LAUNCH[0] ? 15 : undefined), { ahead: true });
    wrap([1], today);
    expect(replaceRows).not.toHaveBeenCalled();
    expect(applyRows).toHaveBeenLastCalledWith(
      expect.objectContaining({ lines: LAUNCH, wraps: [true, ...Array(5).fill(false)] }),
    );
    expect(toast).toHaveBeenCalledWith(
      "Line 1 will wrap when it grows",
      expect.objectContaining({ action: expect.anything() }),
    );
  });
});

describe("useWrapLines · Wrap line N again (Z-5)", () => {
  const FULL = [
    "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE AND THE WAREHOUSE",
    "",
    "",
    "LUNCH AT NOON",
    "CALL GRANDMA",
    "BACK BY 2",
  ];

  it("takes the rows the wrap needs, pushing a line past the board, as one replace step", () => {
    const { wrap, replaceRows } = setup(FULL, { wraps: [true, false, false, false, false, false] });
    wrap(
      [1],
      Object.assign(() => undefined, { again: true }),
    );
    expect(replaceRows).toHaveBeenCalledWith(
      expect.objectContaining({ lines: [FULL[0], "", "", "", "LUNCH AT NOON", "CALL GRANDMA", "BACK BY 2"] }),
    );
    expect(toast).toHaveBeenCalledWith("Line 1 wrapped again", expect.objectContaining({ action: expect.anything() }));
  });
});
