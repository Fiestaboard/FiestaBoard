"use client";

import { Badge, Box, EditorWarning, EditorWarningAction, Stack, Text } from "@fiestaboard/ui";
import { useId } from "react";

import { useWrapLines } from "@/components/complex-editing/use-wrap-lines";
import type { LineAlignment } from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import { useTranslations } from "@/i18n/translations";
import {
  applyWrapPlans,
  type LineOverflow,
  type MeasuredWidth,
  overflowCutText,
  type RowsPastBoard,
  usedLineCount,
  type WrapPlan,
  wrapPlan,
} from "@/lib/complex-editing";
import { jumpToTemplateLine } from "@/lib/ide/jump-to-line";

/** The host's template rows, for applying a wrap plan without the rich editor. */
export interface HostRows {
  lines: readonly string[];
  alignments: readonly LineAlignment[];
  wraps: readonly boolean[];
  apply: (next: { lines: string[]; alignments: LineAlignment[]; wraps: boolean[] }) => void;
}

/**
 * H4 overflow (07c `307:41698` desktop, `307:44268` phone; X-1 redraw
 * `432:54403` / `435:56255`): ONE EditorWarning card for the lines the hub
 * measured past the board's real width, one row per line. Each row's title
 * quotes the text the board cuts and says the numbers once.
 *
 * X-1: `Wrap line N` pushes the lines below down (wrapPlan), so it is enabled
 * whenever the board has the blank rows anywhere, with a caption saying what
 * moves; it is disabled only when the board is full, with the reason. More
 * than one line adds `Wrap all that fit`. The rows the board runs out of
 * (`beyond_board`, W-1) are a card in the same family, titled as the
 * Problems console titles them.
 */
export function LineOverflowWarnings({
  overflows,
  pastBoard = [],
  lines,
  rows,
  boardName,
  checkedAt,
  touch,
  wrapped,
  onWrap,
  onWrapLines,
  hostRows,
}: {
  overflows: readonly LineOverflow[];
  /** Lines the hub says run past the board's last row. */
  pastBoard?: readonly RowsPastBoard[];
  /** The template: the cut text, and the blank rows a Wrap can use. */
  lines: readonly string[];
  /** The board's rows. */
  rows: number;
  boardName?: string | null;
  checkedAt: Date | null;
  touch: boolean;
  /** Lines already wrapping (the hub never reports them, but a stale result might). */
  wrapped: readonly boolean[];
  /**
   * Set wrap on a one-based line: the fallback when no template editor takes
   * the wrap plan (onWrapLines), as on the LED editor.
   */
  onWrap: (line: number) => void;
  /**
   * The template editor's wrap plan, as one undo step (X-1); true when an editor
   * took it. Absent or false: each line falls back to onWrap. `measure` gives a
   * line with variables the width this card prints, so it can push (Y-7).
   */
  onWrapLines?: (lines: number[], measure: MeasuredWidth) => boolean;
  /**
   * The host's rows and a way to set them: when no template editor takes the
   * plan (Plain, LED), the same plan is applied to them as one change, so the
   * card's caption stays true (FABLE-2680 M2).
   */
  hostRows?: HostRows;
}) {
  const t = useTranslations("complexEditing");
  const tIde = useTranslations("creatorIde");
  const reasonId = useId();
  const cols = overflows[0]?.maxColumns ?? 0;
  // Y-7: the width the hub measured each listed line at, by its text, so a line
  // with variables plans its wrap from it ("32 of 22 columns").
  const widths = new Map(overflows.map((overflow) => [lines[overflow.line - 1] ?? "", overflow.columns]));
  const measure: MeasuredWidth = (text) => widths.get(text);
  const wrapHostRows = useWrapLines<LineAlignment>({
    rows,
    cols,
    boardName,
    read: () =>
      hostRows
        ? { lines: [...hostRows.lines], alignments: [...hostRows.alignments], wraps: [...hostRows.wraps] }
        : { lines: [...lines], alignments: lines.map(() => "left"), wraps: [...wrapped] },
    blankAlignment: "left",
    replaceRows: () => false,
    applyRows: (next) => hostRows?.apply(next),
    undo: () => {},
  });
  const [first, ...more] = overflows;
  // Y-8 (452:73710): lines past the board's last row are one card in the
  // template's words; a wrap that runs past it or is stopped keeps the hub's.
  const pastLines = pastBoard.filter((past) => past.kind === "beyond_board" && past.line > rows);
  const [firstPast, ...morePast] = pastBoard.filter((past) => !pastLines.includes(past));
  if (!first && !firstPast && pastLines.length === 0) return null;
  const pageLines = usedLineCount(lines);
  const time = checkedAt?.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  // W-11 (M2): who checked it and when is the card's tooltip, not a caption in it.
  const checked = time
    ? boardName
      ? t("overflowChecked", { board: boardName, time })
      : t("overflowCheckedNoBoard", { time })
    : undefined;
  const title = (overflow: LineOverflow) => {
    const text = overflowCutText(lines[overflow.line - 1] ?? "", overflow.maxColumns);
    return text ? t("overflowCutTitle", { text }) : t("overflowCutColumns", { cut: overflow.cut });
  };
  const numbers = (overflow: LineOverflow) =>
    t("overflowTitle", { columns: overflow.columns, maxColumns: overflow.maxColumns, cut: overflow.cut });
  const wrap = (targets: number[]) => {
    // The template editor wraps with the plan, as one undo step (X-1); without
    // one, the same plan on the host's rows; set wrap only as a last resort.
    if (onWrapLines?.(targets, measure)) {
      // taken
    } else if (hostRows) {
      wrapHostRows(targets, measure);
    } else {
      targets.forEach((line) => onWrap(line));
    }
    // The button goes with the problem it fixed: the caret goes back to the line.
    jumpToTemplateLine(targets[0]);
  };

  const wrappable = overflows.filter((overflow) => !wrapped[overflow.line - 1]);
  const target = wrappable[0];
  const plan = target ? wrapPlan(lines, wrapped, target.line, rows, cols, measure) : null;
  const full = (needed: WrapPlan) =>
    boardName
      ? t("overflowWrapFull", { board: boardName, rows, count: needed.needsRows })
      : t("overflowWrapFullNoBoard", { rows, count: needed.needsRows });
  const moves = ({ from, to, rows: count, direction }: NonNullable<WrapPlan["moved"]>) => {
    const up = direction === "up";
    return from === to
      ? t(up ? "overflowMovesLineUp" : "overflowMovesLine", { line: from, count })
      : t(up ? "overflowMovesLinesUp" : "overflowMovesLines", { from, to, count });
  };
  const all =
    wrappable.length > 1
      ? applyWrapPlans(
          { lines: [...lines], alignments: lines.map(() => null), wraps: [...wrapped] },
          wrappable.map((overflow) => overflow.line),
          rows,
          cols,
          null,
          measure,
        )
      : null;
  const fitText = (fit: number, count: number) =>
    fit === 0
      ? t("overflowFitNone")
      : fit < count
        ? t("overflowFitSome", { fit, count })
        : count === 2
          ? t("overflowFitBoth")
          : t("overflowFitAll", { count });
  const caption = (() => {
    if (!plan) return null;
    if (plan.blockedBy !== null) return t("overflowWrapBlocked", { line: plan.blockedBy });
    if (!plan.fits) return full(plan);
    if (all) {
      const parts = [fitText(all.wrapped.length, wrappable.length)];
      if (all.rowsMoved > 0) parts.push(t("overflowRowsMove", { count: all.rowsMoved }));
      return parts.join(" · ");
    }
    return plan.moved ? moves(plan.moved) : null;
  })();
  const captionId = `${reasonId}-caption`;

  return (
    <Stack gap="2" data-slot="line-overflow-warnings">
      {first && (
        <Box title={checked}>
          <EditorWarning
            kind="line-overflow"
            size={touch ? "touch" : "default"}
            line={first.line}
            columns={first.columns}
            maxColumns={first.maxColumns}
            labels={{
              line: (line) => t("overflowLine", { line }),
              lineOverflow: () => title(first),
            }}
            actions={
              target &&
              plan && (
                <Text as="span" className="inline-flex flex-wrap items-center gap-2">
                  <EditorWarningAction
                    disabled={!plan.fits}
                    aria-describedby={!plan.fits ? captionId : undefined}
                    onClick={() => wrap([target.line])}
                  >
                    {t("overflowWrap", { line: target.line })}
                  </EditorWarningAction>
                  {all && (
                    <EditorWarningAction
                      disabled={all.wrapped.length === 0}
                      aria-describedby={captionId}
                      onClick={() => wrap(all.wrapped)}
                    >
                      {t("overflowWrapAll")}
                    </EditorWarningAction>
                  )}
                  {caption && (
                    <Text as="span" id={captionId} size="xs" tone="muted" data-slot="line-overflow-wrap-reason">
                      {caption}
                    </Text>
                  )}
                </Text>
              )
            }
          >
            <Text as="span" size="xs" tone="muted" className="block">
              {numbers(first)}
            </Text>
            {more.map((overflow) => (
              <Stack key={overflow.line} gap="1" className="mt-2" data-slot="line-overflow-row">
                <Text as="span" className="flex flex-wrap items-center gap-2">
                  <Badge variant="destructive">{t("overflowLine", { line: overflow.line })}</Badge>
                  <Text as="span" size="sm" weight="semibold">
                    {title(overflow)}
                  </Text>
                </Text>
                <Text as="span" size="xs" tone="muted">
                  {numbers(overflow)}
                </Text>
              </Stack>
            ))}
          </EditorWarning>
        </Box>
      )}
      {pastLines.length > 0 && (
        <EditorWarning
          kind="line-overflow"
          size={touch ? "touch" : "default"}
          data-problem="beyond_board"
          line={pastLines[0].line}
          columns={pageLines}
          maxColumns={rows}
          labels={{ line: (line) => t("overflowLine", { line }), lineOverflow: () => t("pastBoardTitle") }}
        >
          {pastLines.slice(1).map((past) => (
            <Text as="span" key={past.line} className="mt-2 flex flex-wrap items-center gap-2">
              <Badge variant="destructive">{t("overflowLine", { line: past.line })}</Badge>
              <Text as="span" size="sm" weight="semibold">
                {t("pastBoardTitle")}
              </Text>
            </Text>
          ))}
          <Text as="span" size="xs" tone="muted" className="mt-2 block">
            {boardName
              ? t("pastBoardDetail", { board: boardName, rows, lines: pageLines })
              : t("pastBoardDetailNoBoard", { rows, lines: pageLines })}
          </Text>
        </EditorWarning>
      )}
      {firstPast && (
        <EditorWarning
          kind="line-overflow"
          size={touch ? "touch" : "default"}
          data-problem={firstPast.kind}
          line={firstPast.line}
          columns={rows}
          maxColumns={rows}
          labels={{ line: () => tIde(`kind.${firstPast.kind}`), lineOverflow: () => firstPast.message }}
        >
          {morePast.length > 0 &&
            morePast.map((past) => (
              <Text as="span" key={past.line} size="xs" weight="medium" className="block">
                {past.message}
              </Text>
            ))}
        </EditorWarning>
      )}
    </Stack>
  );
}
