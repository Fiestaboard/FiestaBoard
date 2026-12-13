"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * The share of the viewport's height a phone's pinned LED preview may take
 * (LED walk 1 · L1-4; Figma 497:81282 draws 278 of 728 px, 38%), so the caret
 * row and the board are on screen together.
 */
export const LED_PREVIEW_CAP = 0.38;

/** The page's side gutters a docked board is drawn between (16 px each side). */
const GUTTERS = 32;

/**
 * Side by side, what the pinned preview card keeps under the board besides
 * it: its header row, the captions, the refusal line and the mirror row.
 */
const SPLIT_RESERVE = 240;

/** Where the pinned board is measured: the phone (a share of the screen), or a column beside the form. */
export type LedPreviewCapMode =
  | { phone: true }
  | {
      phone: false;
      /** The preview's stage: the column width the board is drawn at. */
      stage: HTMLElement | null;
      /** Where the pinned preview sticks: under the editor's header. */
      stickyTop: number;
    };

/**
 * Whether a pixel board of `width × height` LEDs is taller than its pinned
 * preview has room for, and the height it is fitted to.
 *
 * On a phone the room is {@link LED_PREVIEW_CAP} of the screen at the phone's
 * width (LED walk 1 · L1-4): a portrait panel (18 × 24) binds, a landscape one
 * (32 × 13) keeps its full width. Side by side (FABLE-2700 must-fix 3) it is
 * the screen under the sticky header less the card's own rows, at the
 * column's width: a portrait panel at 1440 (1182 px at full width) binds, so
 * the board and the line under it stay on screen beside the pad. Follows
 * resizes, rotation and the column. Unbound without a board or a mode.
 */
export function useLedPreviewCap(
  board: { width: number; height: number } | null,
  mode: LedPreviewCapMode | null,
): { binds: boolean; height: string } {
  const width = board?.width ?? 0;
  const height = board?.height ?? 0;
  const stage = mode && !mode.phone ? mode.stage : null;
  const stickyTop = mode && !mode.phone ? mode.stickyTop : 0;
  const phone = mode?.phone === true;
  const subscribe = useCallback(
    (onChange: () => void) => {
      window.addEventListener("resize", onChange);
      const observer = stage && typeof ResizeObserver !== "undefined" ? new ResizeObserver(onChange) : null;
      if (stage) observer?.observe(stage);
      return () => {
        window.removeEventListener("resize", onChange);
        observer?.disconnect();
      };
    },
    [stage],
  );
  // The room in px when the board binds, else 0: one number, so the store stays stable.
  const room = useSyncExternalStore(
    subscribe,
    () => {
      if (!width || !height || !mode) return 0;
      const space = phone
        ? LED_PREVIEW_CAP * window.innerHeight
        : Math.max(160, window.innerHeight - stickyTop - SPLIT_RESERVE);
      const across = phone ? window.innerWidth - GUTTERS : (stage?.clientWidth ?? 0);
      return (across * height) / width > space ? Math.round(space) : 0;
    },
    () => 0,
  );
  return { binds: room > 0, height: phone ? `${LED_PREVIEW_CAP * 100}svh` : `${room}px` };
}
