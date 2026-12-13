"use client";

import { useSyncExternalStore } from "react";

/**
 * The share of the viewport's height a phone's pinned LED preview may take
 * (LED walk 1 · L1-4; Figma 497:81282 draws 278 of 728 px, 38%), so the caret
 * row and the board are on screen together.
 */
export const LED_PREVIEW_CAP = 0.38;

/** The page's side gutters a docked board is drawn between (16 px each side). */
const GUTTERS = 32;

/**
 * Whether a pixel board of `width × height` LEDs, drawn at the phone's full
 * width, would be taller than {@link LED_PREVIEW_CAP} of the viewport: a
 * portrait panel (18 × 24) is, a landscape one (32 × 13) is not and keeps its
 * full width. Follows resizes and rotation. `false` without a board.
 */
export function useLedPreviewCapBinds(board: { width: number; height: number } | null): boolean {
  const width = board?.width ?? 0;
  const height = board?.height ?? 0;
  return useSyncExternalStore(
    subscribeResize,
    () =>
      !!width && !!height && ((window.innerWidth - GUTTERS) * height) / width > LED_PREVIEW_CAP * window.innerHeight,
    () => false,
  );
}

function subscribeResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}
