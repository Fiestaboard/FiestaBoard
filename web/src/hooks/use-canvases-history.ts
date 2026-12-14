"use client";

// One history for the page's canvases (canvas stage spec "History", R1). It
// replaced the old pixel pad's own history and the host's Flow-around step: every
// canvases change, whatever control made it, is recorded at the host's single
// entry point (page-builder `commitCanvases`). A step snapshots the whole
// canvases list plus the stage selection, and Undo restores both. Zoom, pan,
// tool and selection changes are not steps.

import { useCallback, useMemo, useRef, useState } from "react";

import type { Canvas } from "@/lib/api";

/** Steps kept. */
export const HISTORY_LIMIT = 100;
/** A burst of typing in one field is one step until it pauses this long. */
export const TYPING_BURST_MS = 600;

/** Which canvas the stage has active, whether it is selected (handles shown), and the selected shape (A2). */
export interface StageSelection {
  activeId: string | null;
  selected: boolean;
  /** The active canvas's selected shape (its `content.shapes` index); exclusive with a selected canvas. */
  shapeIndex?: number | null;
}

export interface HistoryEntry {
  /** What Undo (or Redo) puts back. */
  canvases: Canvas[];
  selection: StageSelection;
  /** The canvases right after the step: unchanged since means the step is still the last thing that happened. */
  after: Canvas[];
  /** Changes with the same key merge into this step (a stroke, a drag, a typing burst). */
  key?: string;
  /** When the step last merged a change. */
  at: number;
  /** How long a keyed step stays open between changes (default: for as long as the key repeats). */
  burstMs?: number;
  /** `flow`: Text-surface Flow around, which the template's Ctrl+Z hands to this history right after. */
  kind?: "flow";
  /** The template lines when the step was made. */
  lines?: readonly string[];
}

export interface CanvasesHistory {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const emptyHistory: CanvasesHistory = { past: [], future: [] };

export interface RecordInput {
  before: Canvas[];
  selection: StageSelection;
  after: Canvas[];
  key?: string;
  burstMs?: number;
  kind?: "flow";
  lines?: readonly string[];
  now: number;
}

/** *history* with the change `before → after` recorded (merged into the last step when its key continues). */
export function recordStep(history: CanvasesHistory, input: RecordInput): CanvasesHistory {
  const last = history.past.at(-1);
  const continues =
    !!input.key &&
    last?.key === input.key &&
    last.after === input.before &&
    (last.burstMs === undefined || input.now - last.at <= last.burstMs);
  if (continues) {
    return { past: [...history.past.slice(0, -1), { ...last, after: input.after, at: input.now }], future: [] };
  }
  const entry: HistoryEntry = {
    canvases: input.before,
    selection: input.selection,
    after: input.after,
    at: input.now,
    ...(input.key !== undefined && { key: input.key }),
    ...(input.burstMs !== undefined && { burstMs: input.burstMs }),
    ...(input.kind !== undefined && { kind: input.kind }),
    ...(input.lines !== undefined && { lines: input.lines }),
  };
  return { past: [...history.past, entry].slice(-HISTORY_LIMIT), future: [] };
}

interface Step {
  history: CanvasesHistory;
  restore: { canvases: Canvas[]; selection: StageSelection };
}

/** Undo the last step from *current*; `null` with nothing to undo. */
export function undoStep(history: CanvasesHistory, current: Canvas[], selection: StageSelection): Step | null {
  const last = history.past.at(-1);
  if (!last) return null;
  const redo: HistoryEntry = { ...last, canvases: current, selection, after: last.canvases, key: undefined };
  return {
    history: { past: history.past.slice(0, -1), future: [redo, ...history.future] },
    restore: { canvases: last.canvases, selection: last.selection },
  };
}

/** Redo the last undone step from *current*; `null` with nothing to redo. */
export function redoStep(history: CanvasesHistory, current: Canvas[], selection: StageSelection): Step | null {
  const [next, ...rest] = history.future;
  if (!next) return null;
  const undo: HistoryEntry = { ...next, canvases: current, selection, after: next.canvases, key: undefined };
  return {
    history: { past: [...history.past, undo].slice(-HISTORY_LIMIT), future: rest },
    restore: { canvases: next.canvases, selection: next.selection },
  };
}

/**
 * Drop the last step when its key is *key*: what it started from comes back,
 * and no step is left (canvas stage B: a text placed and committed empty).
 * `null` when the last step is another's.
 */
export function discardStep(history: CanvasesHistory, key: string): Step | null {
  const last = history.past.at(-1);
  if (!last || last.key !== key) return null;
  return {
    history: { past: history.past.slice(0, -1), future: history.future },
    restore: { canvases: last.canvases, selection: last.selection },
  };
}

/** The history as a hook: synchronous reads (a ref) and a re-render when it changes. */
export function useCanvasesHistory() {
  const ref = useRef<CanvasesHistory>(emptyHistory);
  const [depth, setDepth] = useState({ past: 0, future: 0 });
  const set = useCallback((next: CanvasesHistory) => {
    ref.current = next;
    setDepth({ past: next.past.length, future: next.future.length });
  }, []);
  const record = useCallback(
    (input: Omit<RecordInput, "now">) => set(recordStep(ref.current, { ...input, now: Date.now() })),
    [set],
  );
  const undo = useCallback(
    (current: Canvas[], selection: StageSelection) => {
      const step = undoStep(ref.current, current, selection);
      if (!step) return null;
      set(step.history);
      return step.restore;
    },
    [set],
  );
  const redo = useCallback(
    (current: Canvas[], selection: StageSelection) => {
      const step = redoStep(ref.current, current, selection);
      if (!step) return null;
      set(step.history);
      return step.restore;
    },
    [set],
  );
  const discard = useCallback(
    (key: string) => {
      const step = discardStep(ref.current, key);
      if (!step) return null;
      set(step.history);
      return step.restore;
    },
    [set],
  );
  const clear = useCallback(() => {
    if (ref.current.past.length || ref.current.future.length) set(emptyHistory);
  }, [set]);
  const peek = useCallback(() => ({ undo: ref.current.past.at(-1), redo: ref.current.future[0] }), []);
  return useMemo(
    () => ({ record, undo, redo, discard, clear, peek, canUndo: depth.past > 0, canRedo: depth.future > 0 }),
    [record, undo, redo, discard, clear, peek, depth.past, depth.future],
  );
}

export type CanvasesHistoryApi = ReturnType<typeof useCanvasesHistory>;
