"use client";

import { type BoardCellGrid, DISPLAY_TYPE_LABELS, displayTypeForModel, type ScaledBoardLayout } from "@fiestaboard/ui";

import { DevicePreview } from "@/components/device-preview";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { resolveCode62Glyph } from "@/hooks/use-board";
import type { BoardInstance, CanvasLayerJson } from "@/lib/api";
import type { BoardGeometry } from "@/lib/board-characters-to-template";
import { resolveDimensions } from "@/lib/board-dimensions";
import { boardTileColors, resolveBoardModel } from "@/lib/device-preview";

/** 02's display-type name for a page or board device type ("Flagship", "Note"), or null. */
export function deviceFamilyLabel(deviceType: string | null | undefined): string | null {
  const type = deviceType === "note_array" ? "note-array" : deviceType;
  return type && type in DISPLAY_TYPE_LABELS
    ? DISPLAY_TYPE_LABELS[type as keyof typeof DISPLAY_TYPE_LABELS].label
    : null;
}

/** A display's geometry from its settings (the preview of something not yet on it). */
export function boardGeometry(board: BoardInstance | undefined): BoardGeometry {
  if (!board) return { deviceType: "flagship", notesWide: 1, notesTall: 1 };
  return {
    deviceType: board.device_type,
    notesWide: board.notes_wide ?? 1,
    notesTall: board.notes_tall ?? 1,
    gridRows: board.grid_rows ?? undefined,
    gridCols: board.grid_cols ?? undefined,
  };
}

/**
 * The Now showing header's mono meta: "Flagship 22 × 6" (CANON writes boards
 * COLUMNS × ROWS). The type name comes from FiestaUI's display types (1.5c);
 * an unknown model falls back to the size alone.
 */
export function boardMeta(board: BoardInstance | undefined, geometry: BoardGeometry): string {
  const dims = resolveDimensions(
    geometry.deviceType,
    geometry.notesWide,
    geometry.notesTall,
    geometry.gridRows,
    geometry.gridCols,
  );
  const size = `${dims.cols} × ${dims.rows}`;
  const model = resolveBoardModel(board);
  const type = model ? displayTypeForModel(model) : undefined;
  const label = type ? DISPLAY_TYPE_LABELS[type].label : deviceFamilyLabel(geometry.deviceType);
  return label ? `${label} ${size}` : size;
}

export interface HomeBoardProps {
  board: BoardInstance | undefined;
  geometry: BoardGeometry;
  message: string | null;
  cells?: BoardCellGrid;
  layers?: CanvasLayerJson[] | null;
  isLoading?: boolean;
  size?: "sm" | "md";
  /** Board colour and code-62 glyph when the display carries none of its own. */
  fallbackColor?: "black" | "white";
  fallbackGlyph?: "degree" | "heart";
  previewLabel?: string;
  /** A hero placement from the kit (`phone-hero` on Home at phone width, BB-A-6). */
  layout?: ScaledBoardLayout;
  /** Announce each change through the kit's polite live region: only for the
   *  live board, when this browser asked to hear board changes (07e). */
  announceUpdates?: boolean;
  /**
   * The whole board at Fit, with no Fit / Actual pills and no caption, and
   * the session's mode left alone: a dialog's preview of the board it asks
   * about (X-11). A scrolling preview there cropped the very board in question.
   */
  fit?: boolean;
  /**
   * An LED board: play the display's transition on a message change. Only the
   * live board asks (with the user's board animations on); a dialog's preview
   * snaps. A split-flap board keeps its own animation setting.
   */
  animate?: boolean;
}

/**
 * A dialog's board preview (X-11): Fit, no pills, and no "Overview · tap
 * Actual to read" caption (`minTile` 1: a dialog has no Actual size to offer).
 */
export const DIALOG_FIT = { mode: "fit", persist: false, showModeToggle: false, minTile: 1 } as const;

/**
 * One display, drawn the way it looks on the wall: an LED board as its LED
 * matrix, a split-flap board through the app's ScaledBoardDisplay wrapper
 * (2.4 swaps that wrapper onto BoardViewport; this file only passes props).
 */
export function HomeBoard({
  board,
  geometry,
  message,
  cells,
  layers,
  isLoading = false,
  size = "md",
  fallbackColor = "black",
  fallbackGlyph,
  previewLabel,
  layout,
  announceUpdates = false,
  fit = false,
  animate = false,
}: HomeBoardProps) {
  return (
    <DevicePreview
      model={resolveBoardModel(board)}
      ledLayout={board?.led_layout}
      message={message}
      cells={cells}
      layers={layers}
      size={size}
      previewLabel={previewLabel}
      announceUpdates={announceUpdates}
      animate={animate}
      transition={board?.transition}
    >
      <ScaledBoardDisplay
        message={message}
        isLoading={isLoading}
        // A hero layout sets its own tile size (Tile sm on a phone).
        size={layout ? undefined : size}
        layout={layout}
        boardType={board?.board_color ?? fallbackColor}
        tileColors={boardTileColors(board)}
        deviceType={geometry.deviceType}
        notesWide={geometry.notesWide}
        notesTall={geometry.notesTall}
        gridRows={geometry.gridRows}
        gridCols={geometry.gridCols}
        // Which code-62 flap this board carries (issue #1657).
        code62Glyph={resolveCode62Glyph(geometry.deviceType, board?.code62_glyph ?? fallbackGlyph)}
        announceUpdates={announceUpdates}
        {...(fit && DIALOG_FIT)}
      />
    </DevicePreview>
  );
}
