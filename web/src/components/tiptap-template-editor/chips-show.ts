/**
 * Names | Values (FABLE-WALK-5 Z-2, 07c 461:75950): whether the template's
 * chips draw their value at the board's tile width (default) or their name.
 * One preference for every template editor, remembered per browser; the page
 * editor's header switch and its phone More row set it, every chip reads it.
 */
import { useSyncExternalStore } from "react";

export type ChipsShow = "values" | "names";

const STORAGE_KEY = "fiestaboard.templateEditor.chipsShow";
const listeners = new Set<() => void>();
let current: ChipsShow | null = null;

function read(): ChipsShow {
  if (current) return current;
  try {
    current = window.localStorage.getItem(STORAGE_KEY) === "names" ? "names" : "values";
  } catch {
    current = "values";
  }
  return current;
}

/** Set the preference (remembered when the browser allows it). */
export function setChipsShow(next: ChipsShow): void {
  if (read() === next) return;
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private mode: the choice lasts this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The chips' preference, re-rendering only when it changes. */
export function useChipsShow(): ChipsShow {
  return useSyncExternalStore(subscribe, read, () => "values");
}

/** Tests: forget the cached choice so the next read sees storage again. */
export function resetChipsShowForTests(): void {
  current = null;
}
