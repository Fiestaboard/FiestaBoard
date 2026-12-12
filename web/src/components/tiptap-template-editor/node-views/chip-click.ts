/**
 * A click on a chip puts the caret before it (FABLE-WALK-6 F6-1, 07c
 * 470:78167): the chip is something you read and step past, like a letter.
 * Opening it is a double-click, or Ctrl/⌘+Enter with the caret touching it.
 */
import type { ReactNodeViewProps } from "@tiptap/react";

/** The attribute a chip's opener carries, so Ctrl/⌘+Enter can find and open it. */
export const CHIP_OPENER = "data-chip-opener";

export function caretBeforeChip(
  editor: ReactNodeViewProps["editor"],
  getPos: ReactNodeViewProps["getPos"],
  event?: { detail: number },
): void {
  // The second click of a double-click is the opening's, not a caret move.
  if ((event?.detail ?? 1) > 1) return;
  if (!editor || editor.isDestroyed || typeof getPos !== "function") return;
  let at: number | undefined;
  try {
    at = getPos();
  } catch {
    return;
  }
  if (typeof at !== "number") return;
  // Synchronously: TipTap's focus() waits a frame and would then take focus
  // back from whatever a double-click opened, or undo a key pressed meanwhile.
  editor.commands.setTextSelection(at);
  editor.view.focus();
}
