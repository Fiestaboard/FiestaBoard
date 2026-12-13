import type { EditState, PreviewDisplayState } from "@fiestaboard/ui";

export interface EditStateInput {
  /** The editor holds edits that neither the page nor its hub draft has. */
  unsaved: boolean;
  /** The page has a hub draft (H9a) that no board shows. */
  hasDraft: boolean;
  /** Mirror to board is on, so a board shows the edits being made. */
  mirroring: boolean;
}

/**
 * The status-row chip (C29), derived per the IDE rulings: Testing while the
 * edits are mirrored to a board, Unsaved for edits nowhere else, Draft when
 * the hub holds a draft the board does not show, else Saved.
 */
export function deriveEditState({ unsaved, hasDraft, mirroring }: EditStateInput): EditState {
  if (mirroring) return "testing";
  if (unsaved) return "unsaved";
  if (hasDraft) return "draft";
  return "saved";
}

/** Live when a board shows the page now; Scheduled when a schedule or collection will; else Not scheduled. */
export function derivePreviewDisplay(showingNow: boolean, scheduled: boolean): PreviewDisplayState {
  if (showingNow) return "live";
  return scheduled ? "scheduled" : "not-scheduled";
}

/**
 * Header actions while a display shows the page (04d decision 4): Save draft
 * keeps the board on the published version; Save & update board publishes.
 */
export function offersDraft(display: PreviewDisplayState): boolean {
  return display !== "not-scheduled";
}

/** What a new page keeps in this browser: everything its kept draft stores. */
export interface KeptText {
  name: string;
  templateLines: string[];
  lineAlignments: string[];
  lineWrapEnabled: boolean[];
  /** The page's canvases, compared as stored (JSON). */
  canvases: unknown[];
}

/** Equal up to trailing padding: a row the board adds holds its default. */
function samePadded<T>(a: readonly T[], b: readonly T[], blank: T): boolean {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) if ((a[i] ?? blank) !== (b[i] ?? blank)) return false;
  return true;
}

/**
 * F7-2: whether the editor still holds exactly what the browser restored.
 * Trailing blank rows (left, unwrapped) are the board's padding, not an edit:
 * the editor pads a restored template to the board's height. Anything else
 * the kept draft stores (alignment, wrap, canvases; FABLE-2698 M2) is an edit.
 */
export function holdsRestoredText(restored: KeptText, current: KeptText): boolean {
  return (
    restored.name === current.name &&
    samePadded(restored.templateLines, current.templateLines, "") &&
    samePadded(restored.lineAlignments, current.lineAlignments, "left") &&
    samePadded(restored.lineWrapEnabled, current.lineWrapEnabled, false) &&
    JSON.stringify(restored.canvases) === JSON.stringify(current.canvases)
  );
}
