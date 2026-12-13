"use client";

import { Alert, Badge, Box, Button, EditorWarning, EditorWarningAction, Stack, Text } from "@fiestaboard/ui";
import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";

import { useWrapLines } from "@/components/complex-editing/use-wrap-lines";
import type { LineAlignment } from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import { useTranslations } from "@/i18n/translations";
import type { TemplateVariables } from "@/lib/api/templates";
import {
  applyWrapPlans,
  type GrowingLine,
  type LineOverflow,
  longestVariable,
  type MeasuredLine,
  measuredNowWidth,
  type MeasuredWidth,
  overflowCutText,
  type RowsPastBoard,
  splitOverflows,
  stoppedDataWraps,
  usedLineCount,
  wrapAgain,
  type WrapCutShort as WrapCutShortModel,
  wrapCutShort,
  type WrapPlan,
  wrapPlan,
} from "@/lib/complex-editing";
import { jumpToTemplateLine } from "@/lib/ide/jump-to-line";

/**
 * A line still being measured holds its card's slot at the taller final card's
 * height (the amber "Fits now · can grow" row, 156 px at 1024 and 1440), so the
 * swap to the final card moves nothing below it.
 */
const CHECKING_CARD_MIN_PX = 156;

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
  overflows: allOverflows,
  pastBoard = [],
  lines,
  rows,
  boardName,
  checkedAt,
  touch,
  wrapped,
  onWrap,
  onWrapLines,
  onDeletePastLines,
  hostRows,
  previewRows,
  lineReports,
  maxLengths,
  cols: boardCols,
  measuring = false,
}: {
  /** The hub's `line_too_long` verdicts: measured with variables at their longest. */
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
   * The template editor deletes every line past the board as one undo step
   * (FABLE-2689 Must-fix 2); true when an editor took it. Else hostRows.
   */
  onDeletePastLines?: () => boolean;
  /**
   * The host's rows and a way to set them: when no template editor takes the
   * plan (Plain, LED), the same plan is applied to them as one change, so the
   * card's caption stays true (FABLE-2680 M2).
   */
  hostRows?: HostRows;
  /**
   * The rows the preview shows (Z-1): a line the hub measured past the width
   * only at its longest, while its row today ends short, gets the amber "Fits
   * now · can grow" row instead of the red card.
   */
  previewRows?: readonly string[] | null;
  /** H5's line report (`widest`), when the render sent one: today's width, measured. */
  lineReports?: readonly MeasuredLine[] | null;
  /** Variables' longest values by `plugin.field`; else the variable catalog already fetched. */
  maxLengths?: Readonly<Record<string, number>> | null;
  /** The board's columns; else the width the hub measured the lines at (a stopped wrap needs it). */
  cols?: number;
  /**
   * The render that measures each line today has not landed for these lines
   * yet: a line it has not measured is "Checking line N…", not a cut (the
   * Console's flicker: a red card that turned amber a beat later).
   */
  measuring?: boolean;
}) {
  const t = useTranslations("complexEditing");
  const tIde = useTranslations("creatorIde");
  const reasonId = useId();
  const queryClient = useContext(QueryClientContext);
  const longestValues =
    maxLengths ?? queryClient?.getQueryData<TemplateVariables>(["template-variables"])?.max_lengths ?? null;
  const cols = boardCols ?? allOverflows[0]?.maxColumns ?? 0;
  // Z-1 (459:75918): the red card speaks only about what the line measures
  // today; a line that fits now and can grow gets one quiet amber row.
  const nowWidth = measuredNowWidth(lines, previewRows, lineReports, cols);
  const checking = measuring
    ? allOverflows.filter((overflow) => overflow.line <= rows && nowWidth(overflow.line) === undefined)
    : [];
  const { cut: overflowsNow, grow } = splitOverflows(
    allOverflows.filter((overflow) => !checking.includes(overflow)),
    nowWidth,
    rows,
  );
  // While the page is open the cards never pull what is below them up: the
  // tallest they have been holds until the next edit (a smaller final card, or
  // the checking card swapping for one, moves nothing).
  const stackRef = useRef<HTMLDivElement>(null);
  const editKey = `${rows}x${cols}:${lines.join("\n")}`;
  const [floor, setFloor] = useState({ key: editKey, height: 0 });
  const floorHeight = floor.key === editKey ? floor.height : 0;
  useLayoutEffect(() => {
    const height = stackRef.current?.getBoundingClientRect().height ?? 0;
    if (floor.key !== editKey) setFloor({ key: editKey, height });
    else if (height > floor.height) setFloor({ key: editKey, height });
  });
  const overflows = overflowsNow;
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
  // Z-5 (464:75980): a plain-text wrap a full board stops short says what it
  // cannot show, and offers to take its rows anyway ("Wrap line 1 again").
  const cutShort: { past: RowsPastBoard | null; short: WrapCutShortModel; report?: MeasuredLine }[] = pastBoard.flatMap(
    (past) => {
      if (past.kind !== "wrap_stopped") return [];
      const short = cols > 0 ? wrapCutShort(lines, wrapped, past.line, rows, cols) : null;
      return short ? [{ past, short }] : [];
    },
  );
  // FABLE-2687 B: a wrapped value that grew past its rows, as the shown render measured it.
  if (cols > 0)
    for (const short of stoppedDataWraps(lines, wrapped, rows, cols, lineReports)) {
      if (cutShort.some((entry) => entry.short.line === short.line)) continue;
      cutShort.push({ past: null, short, report: lineReports?.find((report) => report.line === short.line) });
    }
  const [firstPast, ...morePast] = pastBoard.filter(
    (past) => !pastLines.includes(past) && !cutShort.some((entry) => entry.past === past),
  );
  if (
    !first &&
    !firstPast &&
    pastLines.length === 0 &&
    grow.length === 0 &&
    cutShort.length === 0 &&
    checking.length === 0 &&
    floorHeight === 0
  )
    return null;
  const pageLines = usedLineCount(lines);
  const pastFirst = pastLines[0]?.line ?? 0;
  const pastLast = pastLines.reduce((last, past) => Math.max(last, past.line), pastFirst);
  // Everything after the board's last row goes, as one change; the board keeps its rows.
  const deletePastLines = () => {
    if (onDeletePastLines?.()) {
      jumpToTemplateLine(rows);
      return;
    }
    if (!hostRows) return;
    hostRows.apply({
      lines: hostRows.lines.slice(0, rows),
      alignments: hostRows.alignments.slice(0, rows),
      wraps: hostRows.wraps.slice(0, rows),
    });
    jumpToTemplateLine(rows);
  };
  const time = checkedAt?.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  // W-11 (M2): who checked it and when is the card's tooltip, not a caption in it.
  const checked = time
    ? boardName
      ? t("overflowChecked", { board: boardName, time })
      : t("overflowCheckedNoBoard", { time })
    : undefined;
  const title = (overflow: LineOverflow) => {
    const text = overflowCutText(lines[overflow.line - 1] ?? "", overflow.shown ?? overflow.maxColumns);
    return text ? t("overflowCutTitle", { text }) : t("overflowCutColumns", { cut: overflow.cut });
  };
  const numbers = (overflow: LineOverflow) =>
    t("overflowTitle", { columns: overflow.columns, maxColumns: overflow.maxColumns, cut: overflow.cut });
  const wrap = (targets: number[], plan: MeasuredWidth = measure) => {
    // The template editor wraps with the plan, as one undo step (X-1); without
    // one, the same plan on the host's rows; set wrap only as a last resort.
    if (onWrapLines?.(targets, plan)) {
      // taken
    } else if (hostRows) {
      wrapHostRows(targets, plan);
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

  // Z-1: "Wrap in case it grows" sets wrap at today's width, so nothing moves
  // until the value does; it is off when the board has no row to grow into.
  const growRows = grow
    .filter((line) => !wrapped[line.line - 1])
    .map((line) => {
      const text = lines[line.line - 1] ?? "";
      const longest: MeasuredWidth = (candidate) => (candidate === text ? line.longest : undefined);
      return { line, text, plan: wrapPlan(lines, wrapped, line.line, rows, cols, longest) };
    });
  const growMeta = ({ line, text }: { line: GrowingLine; text: string }) => {
    const variable = longestVariable(text, longestValues);
    const counts = { now: line.now, maxColumns: line.maxColumns, cut: line.cut };
    return variable
      ? t("overflowGrowMeta", { ...counts, name: variable.name, maxLength: variable.maxLength })
      : t("overflowGrowMetaNoName", { ...counts, longest: line.longest });
  };
  const growFull = (line: number, plan: WrapPlan) =>
    boardName
      ? t("overflowGrowFull", { board: boardName, rows, line, count: plan.needsRows })
      : t("overflowGrowFullNoBoard", { rows, line, count: plan.needsRows });
  const wrapAhead = (line: GrowingLine, text: string) => {
    const today: MeasuredWidth = Object.assign((candidate: string) => (candidate === text ? line.now : undefined), {
      ahead: true,
    });
    wrap([line.line], today);
  };

  return (
    <Stack
      ref={stackRef}
      gap="2"
      data-slot="line-overflow-warnings"
      style={floorHeight > 0 ? { minHeight: floorHeight } : undefined}
    >
      {checking.map((overflow) => (
        <Box
          key={`checking-${overflow.line}`}
          data-slot="line-overflow-checking"
          aria-busy="true"
          role="status"
          className="rounded-lg border bg-muted/30 px-3 py-2"
          style={{ minHeight: CHECKING_CARD_MIN_PX }}
        >
          <Text size="sm" tone="muted">
            {t("overflowChecking", { line: overflow.line })}
          </Text>
        </Box>
      ))}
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
                  {/* F7-6: when the full board leaves Wrap as the only control, and off,
                      the card says the other fix (`or shorten it by 27`). */}
                  {!plan.fits && plan.blockedBy === null && !all && (
                    <Text as="span" size="xs" tone="muted" data-slot="line-overflow-other-fix">
                      {t("overflowShortenBy", { cut: target.cut })}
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
      {growRows.map(({ line, text, plan: growPlan }) => {
        const growCaptionId = `${reasonId}-grow-${line.line}`;
        return (
          <Alert
            key={line.line}
            variant="warning"
            data-slot="line-overflow-grow"
            className={touch ? "flex flex-col gap-1.5 rounded-lg p-3" : "flex flex-col gap-2 rounded-lg p-3.5"}
          >
            <Text as="span" className="flex flex-wrap items-center gap-2">
              {/* Amber, as 459:75918 draws it (FABLE-2687 S7). */}
              <Badge className="border-transparent bg-warning text-foreground">
                {t("overflowLine", { line: line.line })}
              </Badge>
              <Text as="span" size="sm" weight="semibold">
                {t("overflowGrowTitle")}
              </Text>
            </Text>
            <Text as="span" size="xs" tone="muted" className="block">
              {growMeta({ line, text })}
            </Text>
            <Text
              as="span"
              className={touch ? "flex flex-col items-stretch gap-2" : "inline-flex flex-wrap items-center gap-2"}
            >
              <Button
                type="button"
                variant="outline"
                size={touch ? "touch" : "sm"}
                disabled={!growPlan.fits}
                aria-describedby={growCaptionId}
                onClick={() => wrapAhead(line, text)}
              >
                {t("overflowGrowWrap")}
              </Button>
              <Text as="span" id={growCaptionId} size="xs" tone="muted" data-slot="line-overflow-wrap-reason">
                {!growPlan.fits
                  ? growFull(line.line, growPlan)
                  : line.line < rows && (lines[line.line] ?? "").trim()
                    ? // FABLE-2687 B: a used row under it stays put; say what that costs.
                      t("overflowGrowInTheWay", { line: line.line + 1 })
                    : t("overflowGrowCaption")}
              </Text>
            </Text>
          </Alert>
        );
      })}
      {cutShort.map(({ short, report }) => {
        const again = wrapAgain(
          { lines: [...lines], alignments: lines.map(() => null), wraps: [...wrapped] },
          short.line,
          rows,
          cols,
          null,
          report,
        );
        const gone = again?.pastBoard ?? [];
        const pushed = again?.movedDown ?? { lines: [], rows: 0 };
        const againCaption =
          gone.length > 0
            ? gone.length === 1
              ? t("wrapAgainMovesLine", { line: gone[0] })
              : t("wrapAgainMovesLines", { from: gone[0], to: gone[gone.length - 1] })
            : pushed.lines.length > 0
              ? moves({
                  from: pushed.lines[0],
                  to: pushed.lines[pushed.lines.length - 1],
                  rows: pushed.rows,
                  direction: "down",
                })
              : null;
        const againCaptionId = `${reasonId}-again-${short.line}`;
        const counts = { line: short.line, needs: short.needs, has: short.has, rows, count: short.pageNeeds };
        return (
          <EditorWarning
            key={`short-${short.line}`}
            kind="line-overflow"
            size={touch ? "touch" : "default"}
            data-problem="wrap_stopped"
            line={short.line}
            columns={short.needs}
            maxColumns={short.has}
            labels={{
              line: (line) => t("overflowLine", { line }),
              lineOverflow: () => t("wrapCutShortTitle", { text: short.hidden }),
            }}
            actions={
              <Text as="span" className="inline-flex flex-wrap items-center gap-2">
                <EditorWarningAction
                  aria-describedby={againCaption ? againCaptionId : undefined}
                  onClick={() =>
                    wrap(
                      [short.line],
                      Object.assign(() => undefined, { again: true, report }),
                    )
                  }
                >
                  {t("wrapAgain", { line: short.line })}
                </EditorWarningAction>
                {againCaption && (
                  <Text as="span" id={againCaptionId} size="xs" tone="muted" data-slot="line-overflow-wrap-reason">
                    {againCaption}
                  </Text>
                )}
              </Text>
            }
          >
            <Text as="span" size="xs" tone="muted" className="block">
              {boardName
                ? t("wrapCutShortDetail", { ...counts, board: boardName })
                : t("wrapCutShortDetailNoBoard", counts)}
            </Text>
          </EditorWarning>
        );
      })}
      {pastLines.length > 0 && (
        // F6-3 (471:78182): one row for every line past the last row, the
        // board's rows, and a way to take them off.
        <EditorWarning
          kind="line-overflow"
          size={touch ? "touch" : "default"}
          data-problem="beyond_board"
          line={pastFirst}
          columns={pageLines}
          maxColumns={rows}
          labels={{
            line: () =>
              pastFirst === pastLast
                ? t("overflowLine", { line: pastFirst })
                : t("pastBoardLines", { start: pastFirst, end: pastLast }),
            lineOverflow: () => (pastFirst === pastLast ? t("pastBoardTitle") : t("pastBoardTitleMany")),
          }}
          actions={
            hostRows || onDeletePastLines ? (
              <EditorWarningAction onClick={deletePastLines}>
                {pastFirst === pastLast
                  ? t("pastBoardDeleteOne", { line: pastFirst })
                  : t("pastBoardDelete", { start: pastFirst, end: pastLast })}
              </EditorWarningAction>
            ) : undefined
          }
        >
          <Text as="span" size="xs" tone="muted" className="block">
            {boardName ? t("pastBoardRows", { board: boardName, rows }) : t("pastBoardRowsNoBoard", { rows })}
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
