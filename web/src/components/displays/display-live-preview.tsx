"use client";

import type { BoardCellGrid, ScaledBoardLayout } from "@fiestaboard/ui";
import { memo } from "react";

import { DevicePreview } from "@/components/device-preview";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { resolveCode62Glyph, useBoardCurrentMessage } from "@/hooks/use-board";
import { useBoardAnimationsEnabled } from "@/hooks/use-board-animations";
import { useTranslations } from "@/i18n/translations";
import type { BoardInstance } from "@/lib/api";
import { boardTileColors, resolveBoardModel } from "@/lib/device-preview";

/**
 * What a display shows right now (plan D21): its last frame from the board
 * state poll, drawn as its device — an LED board as its LED matrix, a
 * split-flap board as the app's own board, at the display's true size.
 *
 * A board wider than its card scrolls inside its bezel (WEB-07). On the
 * Displays list each board's scroll region is named after its display, so a
 * screen reader can tell a wall of them apart.
 */
export const DisplayLivePreview = memo(function DisplayLivePreview({
  board,
  size = "sm",
  layout,
}: {
  board: BoardInstance;
  size?: "sm" | "md";
  /** A kit hero placement (`phone-hero` on a phone's display page, BB-A-19). */
  layout?: ScaledBoardLayout;
}) {
  // A paused board is hands-off and may be unplugged: read it once, never poll.
  const t = useTranslations("boardDisplay");
  const paused = board.paused === true;
  const { data: state, isLoading, errorUpdateCount } = useBoardCurrentMessage(board.id, { poll: !paused });
  // The loading animation is for the first read only. A query that never
  // succeeded goes back to "pending" on every refetch, so an unreachable
  // board would replay the animation on each poll; once a read has failed,
  // it stays a still (empty) board. A paused board never animates.
  const loading = isLoading && !paused && errorUpdateCount === 0;
  // An LED display plays its transition on its own page only; the list's
  // thumbnails snap, as its split-flap thumbnails are static, and a paused
  // display never animates.
  const animationsOn = useBoardAnimationsEnabled();
  const message = state?.message ?? null;
  // A rich board's frame as its cells (colour, case, icons), when it was sent with them.
  const cells = message !== null ? (state?.cells as BoardCellGrid | undefined) : undefined;
  return (
    <DevicePreview
      model={resolveBoardModel(board)}
      ledLayout={board.led_layout}
      message={message}
      cells={cells}
      size={size}
      animate={size !== "sm" && animationsOn && !paused}
      transition={board.transition}
    >
      <ScaledBoardDisplay
        // The /displays list ("sm") is a wall of thumbnails: static tiles, no
        // per-tile effects, no loading drum. Animating every tile of every
        // thumbnail was ~2/3 of that page's load-time main-thread work. The
        // detail page's single preview ("md") keeps the animated board.
        isStatic={size === "sm"}
        message={message}
        isLoading={loading}
        size={layout ? undefined : size}
        layout={layout}
        boardType={board.board_color}
        tileColors={boardTileColors(board)}
        deviceType={board.device_type}
        notesWide={board.notes_wide ?? undefined}
        notesTall={board.notes_tall ?? undefined}
        gridRows={board.grid_rows ?? undefined}
        gridCols={board.grid_cols ?? undefined}
        code62Glyph={resolveCode62Glyph(board.device_type, board.code62_glyph)}
        regionLabel={board.name ? t("displayPreview", { name: board.name }) : undefined}
      />
    </DevicePreview>
  );
});
