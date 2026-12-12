import { toast } from "sonner";

/**
 * Z-6 (FABLE-WALK-5): a toast that says a state ("On Kitchen now · Stop",
 * "Edits to Den TV kept as a draft · Open") has an id, so whatever ends that
 * state takes the toast down with it instead of leaving it up, offering a
 * Stop already done or an Open for the page already open.
 */

/** The editor's Show now toast for a display ("On Kitchen now · until 4:00 PM · Stop"). */
export function showNowToastId(boardId: string | null | undefined): string {
  return `show-now-${boardId ?? "primary"}`;
}

/** The toast raised on leaving a page whose edits the hub draft keeps ("… kept as a draft · Open"). */
export function draftKeptToastId(pageId: string): string {
  return `draft-kept-${pageId}`;
}

/** The page stopped showing on this display, by any route: its Show now toast goes. */
export function endShowNowToast(boardId: string | null | undefined): void {
  toast.dismiss(showNowToastId(boardId));
}

/** The page is open again: the toast offering to open it goes. */
export function endDraftKeptToast(pageId: string): void {
  toast.dismiss(draftKeptToastId(pageId));
}

/** States a save does not end: a page showing on a display, a Stop the hub refused, another page's kept draft. */
const OUTLIVES_A_SAVE = ["show-now-", "stop-", "draft-kept-"];

/**
 * A save ends what the editing toasts said ("Line 1 wrapped · Undo" was still
 * up beside "Saved to Pages"), so they go as it lands; the toasts whose state
 * the save leaves true stay.
 */
export function endEditToasts(): void {
  for (const { id } of toast.getToasts()) {
    if (!OUTLIVES_A_SAVE.some((prefix) => String(id).startsWith(prefix))) toast.dismiss(id);
  }
}
