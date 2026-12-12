import { renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useWrapLines } from "@/components/complex-editing/use-wrap-lines";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const KITCHEN = ["THIS LINE IS MUCH TOO LONG FOR THE KITCHEN", "LUNCH AT NOON", "", "BACK BY 2", "", ""];
const meta = (lines: string[]) => ({ lines, alignments: lines.map(() => "left"), wraps: lines.map(() => false) });

function setup(lines: string[], { replaces = true }: { replaces?: boolean } = {}) {
  const replaceRows = vi.fn(() => replaces);
  const applyRows = vi.fn();
  const undo = vi.fn();
  const { result } = renderHook(() =>
    useWrapLines({
      rows: 6,
      cols: 22,
      boardName: "Kitchen",
      read: () => meta(lines),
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
});
