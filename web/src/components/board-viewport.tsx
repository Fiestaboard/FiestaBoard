"use client";

import {
  BoardViewport as UIBoardViewport,
  type BoardViewportLabels,
  type BoardViewportProps as UIBoardViewportProps,
  Box,
  type DeviceType,
  Text,
} from "@fiestaboard/ui";
import { memo, useEffect, useMemo, useState } from "react";

import { useBoardChrome } from "@/components/board-display";
import { useTranslations } from "@/i18n/translations";

/**
 * A board that keeps its real tiles and scrolls inside its bezel instead of
 * shrinking (owner rule 9, WEB-07), from `@fiestaboard/ui`.
 *
 * Figma: 07 `57:27771` (web editor, note array overflow), 02 `36:35275` and
 * `52:122709`–`52:123502` (every board type), 07c `310:68695`.
 *
 * The package does the work: the fixed bezel that clips, the 44 px edge fades,
 * snap per Note / Note column / tile column, the "Note 1 of 3" indicator, the
 * ← → Home End F keys, and the Fit view that is labelled an overview once its
 * tiles drop under the 13 px floor. Actual size is its default. What is left
 * here is the app's wiring: the same chrome as {@link BoardDisplay} (animation
 * gate, flap speed, translated names) and every string translated.
 *
 * The mode follows the kit's session key (`fiestaboard:boardPreviewMode`): a Fit
 * tap lasts the session and carries to boards mounted later.
 */
export type BoardViewportProps = Omit<
  UIBoardViewportProps,
  "animationsEnabled" | "loadingLabel" | "emptyLabel" | "messageLabel" | "labels" | "hint"
> & {
  /**
   * The scroll region's name. A list of boards names each one (for example
   * "Kitchen preview") so a screen reader can tell them apart; the default is
   * the translated "Board preview".
   */
  regionLabel?: string;
  /**
   * `false` snaps every change instead of flapping: the page editor while you
   * type (D7, BB-E-9). It can only turn animation off; `true` (the default)
   * still follows the user's animation and reduced-motion settings.
   */
  animate?: boolean;
  /**
   * `false` drops the keyboard / "swipe" hint after the indicator: one caption
   * line, "Columns 1–28 of 34" (X-16, the editor preview, whose keys the
   * shortcut list already teaches).
   */
  showHint?: boolean;
  /**
   * F7-4 (c): words for the indicator and its live region, in place of the
   * kit's ("Overview · 34 columns · tap Actual size to read"), so a screen
   * reader hears what the host's caption shows ("overview, 34 columns · Actual
   * size to read"). Keep the object stable: the viewport is memoised.
   */
  labelOverrides?: Partial<Pick<BoardViewportLabels, "overview" | "columns">>;
};

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * The hint appended after the indicator while a board scrolls.
 *
 * On a fine pointer it is 07's keyboard hint ("Shift + scroll, trackpad swipe,
 * or ← → when focused. Snaps to each Note."), ending in what the board snaps
 * to: a Note on a note array, a column on anything else. On a coarse pointer it
 * is 02's "swipe": a phone has no Shift key and no focus ring to speak of.
 */
export function boardViewportHint(t: Translate, deviceType: DeviceType | undefined, coarse: boolean): string {
  if (coarse) return t("viewportHintTouch");
  return t(deviceType === "note_array" ? "viewportHintNotes" : "viewportHintColumns");
}

/**
 * The hint as rendered: both wordings, and the `pointer: coarse` media query
 * shows one (BB-A-21). Deciding it in CSS keeps it right on the first paint
 * and on every remount; picking it in JS left a touch phone on the keyboard
 * hint whenever the render ran before the pointer was known.
 */
export function BoardViewportHint({ deviceType }: { deviceType: DeviceType | undefined }) {
  const t = useTranslations("boardDisplay");
  return (
    <>
      <Text as="span" size="xs" tone="muted" data-hint="keyboard" className="pointer-coarse:hidden">
        {boardViewportHint(t, deviceType, false)}
      </Text>
      <Text as="span" size="xs" tone="muted" data-hint="touch" className="hidden pointer-coarse:inline">
        {boardViewportHint(t, deviceType, true)}
      </Text>
    </>
  );
}

/** Every BoardViewport string, translated. Stable while the language is. */
export function useBoardViewportLabels(regionLabel?: string): Required<BoardViewportLabels> {
  const t = useTranslations("boardDisplay");
  return useMemo(
    () => ({
      region: regionLabel ?? t("preview"),
      previewSize: t("previewSizeLabel"),
      fit: t("fitMode"),
      actual: t("actualMode"),
      note: (current: number, total: number) => t("viewportNote", { current, total }),
      arrayColumn: (current: number, total: number, notes: number) =>
        t("viewportArrayColumn", { current, total, notes }),
      columns: (first: number, last: number, total: number) => t("viewportColumns", { first, last, total }),
      overview: (notes: number | null, columns: number) =>
        notes === null ? t("viewportOverviewColumns", { columns }) : t("viewportOverviewNotes", { notes }),
    }),
    [t, regionLabel],
  );
}

/**
 * FP-5 (UX-9-2): the kit makes its scroller a `tabindex=0` region whenever the
 * board is wider than its bezel, also at Fit, where nothing scrolls and its
 * keys do nothing the app's F doesn't. A stop that does nothing is noise in
 * the Tab order, so while it can't scroll it leaves the order (`-1`) and it
 * comes back the moment it can (Actual size). Kit ask (KIT-ASKS.md W2-A):
 * `tabIndex` only while the scroller scrolls; drop this once it ships.
 */
export function useScrollOnlyTabStop(root: HTMLElement | null) {
  useEffect(() => {
    const scroller = root?.querySelector<HTMLElement>("[data-slot=board-viewport-scroller]");
    if (!scroller) return;
    const sync = () => {
      // The kit's region role is its "may scroll" state; a group never has a tab stop.
      if (scroller.getAttribute("role") !== "region") return;
      // Fit clips the board (`overflow-x-hidden`); Actual size scrolls it (`overflow-x-auto`).
      const next = scroller.classList.contains("overflow-x-hidden") ? "-1" : "0";
      if (scroller.getAttribute("tabindex") !== next) scroller.setAttribute("tabindex", next);
    };
    sync();
    const attributes = new MutationObserver(sync);
    attributes.observe(scroller, { attributes: true, attributeFilter: ["role", "tabindex", "class"] });
    return () => attributes.disconnect();
  }, [root]);
}

/**
 * F7-5 (07c 482:79136): whether Fit is smaller than actual size for the board
 * under `root`, i.e. whether Fit | Actual size changes anything. It reads the
 * kit's own answer (`data-overflow` on `board-viewport`: the board is wider
 * than its bezel and not settled into it), which it also uses to draw its own
 * pills. False for a board that fits (Kitchen, a Note) and where there is no
 * BoardViewport at all (an LED matrix).
 */
export function useFitShrinks(root: HTMLElement | null): boolean {
  const [shrinks, setShrinks] = useState(false);
  useEffect(() => {
    if (!root) {
      setShrinks(false);
      return;
    }
    // The stage re-renders its tiles on every edit: set only on a change.
    let last: boolean | null = null;
    const read = () => {
      const next = root.querySelector("[data-slot=board-viewport]")?.getAttribute("data-overflow") === "true";
      if (next === last) return;
      last = next;
      setShrinks(next);
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-overflow"] });
    return () => observer.disconnect();
  }, [root]);
  return shrinks;
}

export const BoardViewport = memo(function BoardViewport({
  flapSpeed,
  regionLabel,
  animate = true,
  showHint = true,
  labelOverrides,
  ...props
}: BoardViewportProps) {
  const chrome = useBoardChrome(flapSpeed);
  const translated = useBoardViewportLabels(regionLabel);
  const labels = useMemo(() => ({ ...translated, ...labelOverrides }), [translated, labelOverrides]);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useScrollOnlyTabStop(root);
  return (
    // `display: contents`: a handle on the kit's subtree that draws no box.
    <Box ref={setRoot} className="contents">
      <UIBoardViewport
        {...props}
        {...chrome}
        animationsEnabled={chrome.animationsEnabled && animate}
        labels={labels}
        hint={showHint ? <BoardViewportHint deviceType={props.deviceType} /> : undefined}
      />
    </Box>
  );
});
