"use client";

import { type BoardCellGrid, type DeviceModel, DisplayPreview, type LedTransitionId } from "@fiestaboard/ui";
import { memo, type ReactNode, useCallback } from "react";

import { useTranslations } from "@/i18n/translations";
import type { BoardLedLayout, CanvasLayerJson } from "@/lib/api";
import { isLedModel, ledLayerProps, ledLayoutProps, ledLetterCase } from "@/lib/device-preview";

export interface DevicePreviewProps {
  /** The board's device model (`resolveBoardModel`); `null` when unknown. */
  model: DeviceModel | null;
  /** Board markup. Ignored when `cells` is given. */
  message?: string | null;
  /** Parsed cells (`BoardToken[][]`) where the API provides them; win over `message`. */
  cells?: BoardCellGrid;
  /** A pixel board's canvas layers (`layers` from the API), drawn over the cells. Ignored for a split-flap board. */
  layers?: CanvasLayerJson[] | null;
  /**
   * The renderer's size; a number is screen pixels per panel pixel (the canvas
   * stage's whole-number zoom). Kit ask: `DisplayPreview`'s `size` typed as
   * `LedMatrixDisplay`'s (it passes a number through at runtime).
   */
  size?: "sm" | "md" | "lg" | number;
  /** Draw the board's housing (default). The canvas stage draws the bare matrix, so a panel pixel maps 1:1 to its zoom. */
  bezel?: boolean;
  /** A fixed accessible name (thumbnails), instead of one built from the message. */
  previewLabel?: string;
  /**
   * The board's LED layout choices (`led_layout`): tile gaps filled, block
   * padding. They change what the device is sent, so the preview draws them
   * too. Ignored for a split-flap board.
   */
  ledLayout?: BoardLedLayout | null;
  /**
   * The split-flap board this surface has always drawn — its own wrapper, so
   * the user's animation and flap-speed settings, the Fit / Actual toggle and
   * draw mode's tile hit-testing stay exactly as they were.
   */
  /** Announce changes through a polite live region (the live board only). */
  announceUpdates?: boolean;
  /**
   * An LED board: let a message change play `transition` (never the first
   * picture, which lands at once). Off by default, so the change snaps — a preview that is being edited, or a thumbnail, never
   * scrambles through a flip (D7). Ignored for a split-flap board, whose
   * `children` keep their own animation setting.
   */
  animate?: boolean;
  /**
   * The board's transition choice (`transition` from the API, Displays ›
   * Transition); `null` or unset plays the device's default. Only with `animate`.
   */
  transition?: string | null;
  children: ReactNode;
}

/**
 * One preview entry point for a board of any technology.
 *
 * A board whose model is an LED matrix is drawn by FiestaUI's
 * `DisplayPreview` (which dispatches it to `LedMatrixDisplay`): a split-flap
 * renderer cannot draw pixels. Every other board — split-flap, or a model
 * the app cannot resolve — renders `children`, the surface's existing
 * split-flap board, untouched: `DisplayPreview` has no slot for the app's
 * animation gate, flap cadence or fit toggle, and a split-flap board must
 * look exactly as it did.
 */
export const DevicePreview = memo(function DevicePreview({
  model,
  message,
  cells,
  layers,
  size,
  bezel,
  previewLabel,
  ledLayout,
  announceUpdates,
  animate = false,
  transition,
  children,
}: DevicePreviewProps) {
  const t = useTranslations("boardDisplay");
  const messageLabel = useCallback((m: string) => t("withMessage", { message: m }), [t]);
  if (!isLedModel(model)) return <>{children}</>;
  return (
    <DisplayPreview
      // The first picture lands at once, as a split-flap board's first paint
      // does (BB-A-2): a page load or a board's first read is not a change on
      // the wall. A fresh display has no picture to play from, so the first
      // read mounts one; only later changes play.
      key={message != null || cells != null ? "picture" : "empty"}
      {...ledLayoutProps(ledLayout)}
      {...ledLayerProps(layers)}
      model={model}
      message={message ?? null}
      cells={cells}
      size={size as "sm" | "md" | "lg" | undefined}
      bezel={bezel}
      letterCase={ledLetterCase(model)}
      previewLabel={previewLabel}
      messageLabel={messageLabel}
      emptyLabel={t("empty")}
      announceUpdates={announceUpdates}
      // Unset lets the kit play the device's default; a stale id falls back there too.
      transition={animate ? ((transition || undefined) as LedTransitionId | undefined) : "none"}
    />
  );
});
