"use client";

import { Box, Text } from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";

import { useCurrentBoard } from "@/components/current-board-context";
import { DevicePreview } from "@/components/device-preview";
import { DIALOG_FIT } from "@/components/home/home-board";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { useBoardSettings } from "@/hooks/use-board";
import { useTranslations } from "@/i18n/translations";
import type { CurrentPageSnapshot } from "@/lib/ai-chat-types";
import { api, type DeviceType, type GridSize } from "@/lib/api";
import { pagesCompatibleWithBoard } from "@/lib/board-dimensions";
import { resolveBoardModel } from "@/lib/device-preview";

export interface InlineBoardPreviewProps {
  snapshot: CurrentPageSnapshot;
  deviceType: DeviceType;
  /** A panel page's character grid (only used when deviceType === "panel"). */
  grid?: GridSize | null;
  /** Default `"sm"` keeps the tile grid small + fixed-size (no responsive
   *  scaling) so it sits comfortably inside a chat tool-call card. */
  size?: "sm" | "md";
  className?: string;
  /**
   * The preview's scroll-region name. A transcript holds many previews, so
   * each gets its own ("Board preview, reply 2, step 1") instead of a row of
   * identical "Board preview" landmarks (WEB-07, slice 2.4).
   */
  regionLabel?: string;
  /** A dialog's preview: the whole board at Fit, no pills, no caption (X-11). */
  fit?: boolean;
}

/**
 * Static board preview rendered inline with an AI tool-call card.
 *
 * Goals:
 * - Show the user *what the board would look like* after the AI's edit,
 *   not just a JSON dump of template lines.
 * - Reuse the existing {@link BoardDisplay} component so styling and
 *   character-set behavior stay in lock-step with the editor preview.
 * - **Never animate.** A chat thread can have many tool calls; flipping
 *   tiles on every render in long sessions burns CPU. We pass
 *   `isLoading={false}` and a stable `message` so tiles initialize
 *   directly to their target character (BoardDisplay's flip animation
 *   only fires on `message` *changes*, not on first paint).
 *
 * Rendering pipeline:
 * 1. Hit `/templates/render` to expand variables (`{{date_time.day_of_week}}`
 *    → `MONDAY`) and apply alignment / wrap logic.
 * 2. Pass the rendered string to BoardDisplay.
 * 3. While the render call is in flight, show a skeleton-sized placeholder
 *    so the card height doesn't jump.
 *
 * TanStack Query caches the complete draft and effective board context,
 * including artwork and geometry, so only equivalent previews dedupe.
 */
export function InlineBoardPreview({
  snapshot,
  deviceType,
  grid,
  size = "sm",
  className,
  regionLabel,
  fit = false,
}: InlineBoardPreviewProps) {
  const t = useTranslations("aiChatPanel");
  const effectiveDeviceType = snapshot.device_type ?? deviceType;
  const panelGrid =
    effectiveDeviceType === "panel"
      ? snapshot.grid_rows && snapshot.grid_cols
        ? { rows: snapshot.grid_rows, cols: snapshot.grid_cols }
        : (grid ?? null)
      : null;
  // The board in context draws the preview when the page fits it (an LED
  // board as its LED matrix); a page of another size never borrows a model.
  const { currentBoard } = useCurrentBoard();
  const fitsCurrentBoard =
    !!currentBoard &&
    pagesCompatibleWithBoard(
      {
        device_type: effectiveDeviceType,
        grid_rows: panelGrid?.rows ?? null,
        grid_cols: panelGrid?.cols ?? null,
        notes_wide: snapshot.notes_wide,
        notes_tall: snapshot.notes_tall,
      },
      currentBoard,
    );
  const boardId = snapshot.board_id ?? (fitsCurrentBoard ? currentBoard?.id : undefined);
  const { data: settings } = useBoardSettings({ enabled: !!boardId });
  const board =
    settings?.boards.find((candidate) => candidate.id === boardId) ?? (fitsCurrentBoard ? currentBoard : null);
  const model = board ? resolveBoardModel(board) : null;
  const { data, isLoading, isError } = useQuery({
    queryKey: [
      "inline-preview-render",
      effectiveDeviceType,
      panelGrid?.rows,
      panelGrid?.cols,
      snapshot.template,
      snapshot.line_metadata,
      snapshot.notes_wide,
      snapshot.notes_tall,
      snapshot.canvases,
      boardId,
      board,
    ],
    queryFn: () =>
      api.renderTemplate(
        snapshot.template,
        snapshot.line_metadata,
        effectiveDeviceType,
        snapshot.notes_wide,
        snapshot.notes_tall,
        panelGrid,
        boardId,
        snapshot.canvases,
      ),
    // Renders are deterministic for a given input — keep them
    // around so quickly switching tool-call cards is instant.
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  });

  if (isError) {
    // Don't crash the chat panel if the render API hiccups — fall
    // back to a quiet hint. The card still has a useful summary.
    return (
      <Text tone="muted" className="text-[10px] italic">
        {t("previewUnavailable")}
      </Text>
    );
  }

  // Pass `null` while loading so BoardDisplay shows its empty grid
  // sized to the device. Once the render lands we hand it the final
  // string — BoardDisplay's tile components init to that target on
  // mount, so no flip animation runs.
  return (
    <Box className={className}>
      <DevicePreview
        model={model}
        ledLayout={board?.led_layout}
        layers={isLoading ? undefined : data?.layers}
        message={isLoading ? null : (data?.rendered ?? "")}
        size={size}
      >
        <ScaledBoardDisplay
          message={isLoading ? null : (data?.rendered ?? "")}
          deviceType={effectiveDeviceType}
          notesWide={snapshot.notes_wide}
          notesTall={snapshot.notes_tall}
          gridRows={panelGrid?.rows}
          gridCols={panelGrid?.cols}
          size={size}
          boardType="black"
          isStatic
          regionLabel={regionLabel}
          {...(fit && DIALOG_FIT)}
        />
      </DevicePreview>
    </Box>
  );
}
