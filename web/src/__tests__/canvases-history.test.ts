// Canvas stage A1 (spec "History", R1): one history for the page's canvases.
// Each step snapshots the whole canvases list plus the stage selection; Undo
// restores both. Changes sharing a key merge into one step (a stroke, a drag,
// a 600 ms burst of typing).
import { describe, expect, it } from "vitest";

import {
  discardStep,
  emptyHistory,
  recordStep,
  redoStep,
  type StageSelection,
  undoStep,
} from "@/hooks/use-canvases-history";
import type { Canvas } from "@/lib/api";

const canvas = (id: string, row = 1): Canvas => ({ id, area: { row, col: 1, rows: 2, cols: 2 }, content: {} });
const A = [canvas("canvas1")];
const B = [canvas("canvas1", 2)];
const C = [canvas("canvas1", 3)];
const selected: StageSelection = { activeId: "canvas1", selected: true };
const idle: StageSelection = { activeId: "canvas1", selected: false };

describe("the canvases history", () => {
  it("undoes and redoes whole-list steps and restores the selection that went with each", () => {
    let h = recordStep(emptyHistory, { before: A, selection: idle, after: B, now: 0 });
    h = recordStep(h, { before: B, selection: selected, after: C, now: 1000 });
    const first = undoStep(h, C, idle)!;
    expect(first.restore).toEqual({ canvases: B, selection: selected });
    const second = undoStep(first.history, B, selected)!;
    expect(second.restore).toEqual({ canvases: A, selection: idle });
    expect(undoStep(second.history, A, idle)).toBeNull();
    const again = redoStep(second.history, A, idle)!;
    expect(again.restore.canvases).toBe(B);
  });

  it("merges changes that share a key into one step", () => {
    let h = recordStep(emptyHistory, { before: A, selection: idle, after: B, key: "stroke:1", now: 0 });
    h = recordStep(h, { before: B, selection: idle, after: C, key: "stroke:1", now: 5000 });
    expect(h.past).toHaveLength(1);
    expect(undoStep(h, C, idle)!.restore.canvases).toBe(A);
  });

  it("ends a typing burst after 600 ms of quiet", () => {
    let h = recordStep(emptyHistory, { before: A, selection: idle, after: B, key: "type:x", burstMs: 600, now: 0 });
    h = recordStep(h, { before: B, selection: idle, after: C, key: "type:x", burstMs: 600, now: 400 });
    expect(h.past).toHaveLength(1);
    h = recordStep(h, { before: C, selection: idle, after: A, key: "type:x", burstMs: 600, now: 1100 });
    expect(h.past).toHaveLength(2);
  });

  it("a new step clears the redo future", () => {
    let h = recordStep(emptyHistory, { before: A, selection: idle, after: B, now: 0 });
    h = undoStep(h, B, idle)!.history;
    expect(h.future).toHaveLength(1);
    h = recordStep(h, { before: A, selection: idle, after: C, now: 10 });
    expect(h.future).toHaveLength(0);
  });

  it("keeps a step's kind and lines so the Text surface can tell Flow around was last", () => {
    const lines = ["HELLO"];
    const h = recordStep(emptyHistory, { before: A, selection: idle, after: B, kind: "flow", lines, now: 0 });
    expect(h.past.at(-1)).toMatchObject({ kind: "flow", lines, after: B });
    const undone = undoStep(h, B, idle)!;
    expect(undone.history.future[0]).toMatchObject({ kind: "flow", lines, after: A });
  });

  it("discards a last step with a matching key (B: an empty text leaves no step)", () => {
    let h = recordStep(emptyHistory, { before: A, selection: idle, after: B, now: 0 });
    h = recordStep(h, { before: B, selection: selected, after: C, key: "text:1", now: 1000 });
    const dropped = discardStep(h, "text:1")!;
    expect(dropped.restore).toEqual({ canvases: B, selection: selected });
    expect(dropped.history.past).toHaveLength(1);
  });

  it("discards nothing when the last step has another key", () => {
    const h = recordStep(emptyHistory, { before: A, selection: idle, after: B, key: "stroke:1", now: 0 });
    expect(discardStep(h, "text:1")).toBeNull();
  });
});
