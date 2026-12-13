"use client";

import { useEffect, useState } from "react";

import { isBoardScale } from "@/hooks/use-board-viewport-scroll";

export interface VisibleRows {
  /** One-based rows whose tiles are whole inside the box. */
  first: number;
  last: number;
}

/**
 * The rows of the board under `stage` whose tiles are whole inside `box`.
 * Exported for tests: JSDOM has no layout. Every row when nothing is measured.
 */
export function measureVisibleRows(box: Element, stage: Element, rows: number): VisibleRows {
  const all = { first: 1, last: rows };
  const view = box.getBoundingClientRect();
  let first = 0;
  let last = 0;
  for (let row = 0; row < rows; row += 1) {
    const tile = stage.querySelector(`[data-row="${row}"][data-col="0"]`);
    if (!tile) return all;
    const rect = tile.getBoundingClientRect();
    if (rect.height <= 0) return all;
    if (rect.top >= view.top - 0.5 && rect.bottom <= view.bottom + 0.5) {
      if (!first) first = row + 1;
      last = row + 1;
    }
  }
  return first ? { first, last } : all;
}

/**
 * F8-4 (07c 505:81849): Actual size under 1280 cuts the board at the bottom
 * too (its box keeps the Fit height and scrolls). The caption names the rows
 * it shows, "rows 1–9 of 14", as it names the columns. `box` is the element
 * that clips the board vertically; `stage` holds its tiles (`data-row`).
 */
export function useBoardVisibleRows(
  box: HTMLElement | null,
  stage: HTMLElement | null,
  rows: number,
  enabled: boolean,
): VisibleRows {
  const [visible, setVisible] = useState<VisibleRows>({ first: 1, last: rows });
  useEffect(() => {
    if (!enabled || !box || !stage) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = measureVisibleRows(box, stage, rows);
        setVisible((previous) => (previous.first === next.first && previous.last === next.last ? previous : next));
      });
    };
    update();
    box.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(box);
    resize?.observe(stage);
    // Fit | Actual size eases the board's scale (a transform): measured once it settles.
    const settled = (event: TransitionEvent) => {
      if (isBoardScale(event.target)) update();
    };
    stage.addEventListener("transitionend", settled, { capture: true, passive: true });
    // The viewport remounts its tiles when the mode or the size changes.
    const mutations = new MutationObserver(update);
    mutations.observe(stage, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      box.removeEventListener("scroll", update);
      resize?.disconnect();
      mutations.disconnect();
      stage.removeEventListener("transitionend", settled, { capture: true });
    };
  }, [box, stage, rows, enabled]);
  // Off (Fit, or a box that does not clip), every row shows; a stale measure never leaks.
  return enabled && box && stage
    ? { first: visible.first, last: Math.min(visible.last, rows) }
    : { first: 1, last: rows };
}
