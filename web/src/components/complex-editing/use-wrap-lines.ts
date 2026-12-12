"use client";

import { useRef } from "react";
import { toast } from "sonner";

import { useTranslations } from "@/i18n/translations";
import {
  applyWrapPlans,
  type MeasuredWidth,
  type TemplateRowsState,
  wrapAgain,
  wrapPlan,
  wrapRowCount,
} from "@/lib/complex-editing";

export interface WrapLinesOptions<A> {
  /** The board's rows and columns. */
  rows: number;
  cols: number;
  boardName?: string | null;
  /** The template as it stands now (read at the click, not at render). */
  read: () => TemplateRowsState<A>;
  /** The alignment an inserted blank row gets. */
  blankAlignment: A;
  /**
   * Swap the rows and their alignment/wrap in as ONE undo step (the editor's
   * history plus the host's row metadata). False when the editor has none.
   */
  replaceRows: (next: TemplateRowsState<A>) => boolean;
  /** Set the rows directly: a change that moves no text, or an editor without a one-step replace. */
  applyRows: (next: TemplateRowsState<A>) => void;
  /** Step the editor back once (the toast's Undo after a replace). */
  undo: () => void;
}

/**
 * `Wrap line N` and `Wrap all that fit` (X-1), and the toolbar's wrap toggle
 * turning wrap on: one plan (wrapPlan) and one gate for all of them. The wrap
 * pushes the lines below down by inserting blank rows under the line and
 * dropping as many blank rows lower down, so no text is covered; on a full
 * board nothing changes and a toast says why. The change is one undo step,
 * and the toast says what wrapped, with Undo.
 */
export type WrapLines = ((lines: number[], measure?: MeasuredWidth) => void) & {
  /** Take back the last "Line N wrapped" toast (wrap turned off again). */
  dismiss: () => void;
};

export function useWrapLines<A>({
  rows,
  cols,
  boardName,
  read,
  blankAlignment,
  replaceRows,
  applyRows,
  undo,
}: WrapLinesOptions<A>): WrapLines {
  const t = useTranslations("complexEditing");
  const toastRef = useRef<string | number | null>(null);
  const wrap = (lineNumbers: number[], measure?: MeasuredWidth) => {
    if (lineNumbers.length === 0) return;
    const before = read();
    if (measure?.again) {
      // Z-5: a full board; the wrap takes its rows and pushes lines past the last row.
      const pushed = wrapAgain(before, lineNumbers[0], rows, cols, blankAlignment, measure.report);
      if (!pushed) return;
      const revertAgain = replaceRows(pushed.state) ? undo : () => applyRows(before);
      if (revertAgain !== undo) applyRows(pushed.state);
      toastRef.current = toast(t("wrappedAgain", { line: pushed.at }), {
        action: { label: t("undo"), onClick: revertAgain },
      });
      return;
    }
    const { state: after, wrapped, at } = applyWrapPlans(before, lineNumbers, rows, cols, blankAlignment, measure);
    if (wrapped.length === 0) {
      const plan = wrapPlan(before.lines, before.wraps, lineNumbers[0], rows, cols, measure);
      toast.error(
        plan.blockedBy !== null
          ? t("overflowWrapBlocked", { line: plan.blockedBy })
          : boardName
            ? t("overflowWrapFull", { board: boardName, rows, count: plan.needsRows })
            : t("overflowWrapFullNoBoard", { rows, count: plan.needsRows }),
      );
      return;
    }
    const textMoved = after.lines.join("\n") !== before.lines.join("\n");
    let revert: () => void;
    if (textMoved && replaceRows(after)) {
      revert = undo;
    } else {
      // Only wrap flags changed (no editor step to record), or no one-step replace.
      applyRows(after);
      revert = () => applyRows(before);
    }
    // A plain line that already fits: the board does not change, so nothing to say.
    const changesBoard = wrapped.some((line) => {
      const text = before.lines[line - 1] ?? "";
      return text.includes("{{") || wrapRowCount(text, cols) > 1;
    });
    if (!changesBoard) return;
    toastRef.current = toast(
      measure?.ahead && at.length === 1
        ? t("overflowWrapAhead", { line: at[0] })
        : at.length === 1
          ? t("overflowWrapped", { line: at[0] })
          : t("overflowWrappedMany", { count: at.length }),
      { action: { label: t("undo"), onClick: revert } },
    );
  };
  return Object.assign(wrap, {
    dismiss: () => {
      if (toastRef.current !== null) toast.dismiss(toastRef.current);
      toastRef.current = null;
    },
  });
}
