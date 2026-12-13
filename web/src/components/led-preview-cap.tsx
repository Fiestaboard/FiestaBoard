"use client";

import { Box } from "@fiestaboard/ui";
import type { KeyboardEvent, ReactNode } from "react";

/** The LED bezel's padding and border, top and bottom, outside the matrix. */
const BEZEL = "1.5rem";

/**
 * A pinned LED board fitted into the room its preview has (on a phone 38% of
 * the viewport's height, beside the form the screen under the header; see
 * `useLedPreviewCap`) (LED walk 1 · L1-4, Figma 497:81282): its width is what
 * keeps the matrix's own aspect inside that height, centred. A tap on the
 * board enlarges it to the full width; a tap again, or Escape, fits it back.
 *
 * `board` null: nothing is capped and the board renders as it always has.
 */
export function LedPreviewCap({
  board,
  height,
  interactive = true,
  enlarged,
  onEnlargedChange,
  label,
  children,
}: {
  /** The pixel board's size in LEDs, when its preview is capped. */
  board: { width: number; height: number } | null;
  /** The height the board (bezel included) is fitted to: `38svh` on a phone, px beside the form. */
  height: string;
  /** A phone taps the board to enlarge it; side by side it is only fitted. */
  interactive?: boolean;
  enlarged: boolean;
  onEnlargedChange: (enlarged: boolean) => void;
  /** The control's name ("Enlarge the board"); pressed while enlarged. */
  label: string;
  children: ReactNode;
}) {
  if (!board) return <>{children}</>;
  const fitted = `min(100%, calc((${height} - ${BEZEL}) * ${board.width / board.height}))`;
  if (!interactive)
    return (
      <Box data-slot="led-preview-cap" className="mx-auto min-w-0" style={{ width: fitted }}>
        {children}
      </Box>
    );
  return (
    <button
      type="button"
      data-slot="led-preview-cap"
      aria-label={label}
      aria-pressed={enlarged}
      onClick={() => onEnlargedChange(!enlarged)}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key === "Escape" && enlarged) {
          event.stopPropagation();
          onEnlargedChange(false);
        }
      }}
      className="mx-auto block min-h-11 min-w-11 cursor-zoom-in rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:cursor-zoom-out"
      style={{ width: enlarged ? "100%" : fitted }}
    >
      {children}
    </button>
  );
}
