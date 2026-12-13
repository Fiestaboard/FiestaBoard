"use client";

import type { KeyboardEvent, ReactNode } from "react";

import { LED_PREVIEW_CAP } from "@/hooks/use-led-preview-cap";

/** The LED bezel's padding and border, top and bottom, outside the matrix. */
const BEZEL = "1.5rem";

/**
 * A phone's pinned LED board fitted into {@link LED_PREVIEW_CAP} of the
 * viewport's height (LED walk 1 · L1-4, Figma 497:81282): its width is what
 * keeps the matrix's own aspect inside that height, centred. A tap on the
 * board enlarges it to the full width; a tap again, or Escape, fits it back.
 *
 * `board` null: nothing is capped and the board renders as it always has.
 */
export function LedPreviewCap({
  board,
  enlarged,
  onEnlargedChange,
  label,
  children,
}: {
  /** The pixel board's size in LEDs, when its preview is capped. */
  board: { width: number; height: number } | null;
  enlarged: boolean;
  onEnlargedChange: (enlarged: boolean) => void;
  /** The control's name ("Enlarge the board"); pressed while enlarged. */
  label: string;
  children: ReactNode;
}) {
  if (!board) return <>{children}</>;
  const fitted = `min(100%, calc((${LED_PREVIEW_CAP * 100}svh - ${BEZEL}) * ${board.width / board.height}))`;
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
