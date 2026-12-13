// H4 cut marker (07c `307:41698`): a dashed outline on the preview tile where
// a line the hub measured too long is cut, with "+2 cut off" under it. The
// overflow card says the same in words; this shows where (BB-E-10).
// Geometry comes from the board's own tiles (`emitCellMetadata`), as Inspect's
// outline does, so it follows any scale, layout or scroll.
// TODO(FiestaUI): a BoardDisplay `highlightCells` slot would own this (DD-W row).

"use client";

import { Box, Text } from "@fiestaboard/ui";
import { useLayoutEffect, useState } from "react";

import { useTranslations } from "@/i18n/translations";
import {
  type LineOverflow,
  lineTiles,
  type MeasuredLine,
  measuredNowWidth,
  splitOverflows,
  stoppedDataWraps,
} from "@/lib/complex-editing";
import { cn } from "@/lib/utils";

interface Marker {
  line: number;
  cut: number;
  top: number;
  left: number;
  width: number;
  height: number;
  /**
   * The cut tile is past the board's visible edge (Actual size, scrolled): no
   * outline over other tiles; the badge sits at that edge, pointing to the cut.
   */
  clamped?: "left" | "right" | "down";
  /**
   * F8-4: px the badge moves left of where it hangs, so the Actual-size map
   * floating in the board's corner does not cover it.
   */
  badgeShift?: number;
}

/**
 * The last tile of each cut row, as `[row, col]`, 0-based. Wrapped lines are
 * never cut, and a line that fits today is not cut (Z-1): `now` gives what
 * each line measures today, and only a line cut today gets a marker, with
 * today's count.
 */
export function cutCells(
  overflows: readonly LineOverflow[],
  rows: number,
  cols: number,
  wrapped: readonly boolean[],
  now: (line: number) => number | undefined = () => undefined,
): { line: number; cut: number; row: number; col: number }[] {
  return splitOverflows(overflows, now, rows)
    .cut.filter((overflow) => !wrapped[overflow.line - 1])
    .map((overflow) => ({ line: overflow.line, cut: overflow.cut, row: overflow.line - 1, col: cols - 1 }));
}

/**
 * FABLE-2687 B: a wrapped value that grew past its rows is cut too: a marker
 * on the last tile of the last row it has, counting the tiles that don't show.
 */
export function stoppedCells(
  lines: readonly string[],
  wrapped: readonly boolean[],
  rows: number,
  cols: number,
  reports: readonly MeasuredLine[] | null | undefined,
): { line: number; cut: number; row: number; col: number }[] {
  return stoppedDataWraps(lines, wrapped, rows, cols, reports)
    .filter((short) => short.line - 1 + short.has - 1 < rows)
    .map((short) => ({
      line: short.line,
      cut: lineTiles(short.hidden).length,
      row: short.line - 1 + short.has - 1,
      col: cols - 1,
    }));
}

/** Room a clamped marker leaves under it for its badge (the outline's 3 px, mt-1, one line of xs text). */
const BADGE_ROOM = 30;

/** The badge's own height: py-0.5 around one line of xs text. */
const BADGE_HEIGHT = 20;
/** Gap the badge keeps from the map's edge. */
const MAP_GAP = 4;

/** The Actual-size map floating over the board's lower-right corner (Z-4), when it shows. */
function boardMap(stage: HTMLElement): HTMLElement | null {
  return (
    stage
      .closest('[data-slot="preview-board-box"]')
      ?.querySelector<HTMLElement>('[data-slot="preview-minimap-overlay"]') ?? null
  );
}

/**
 * F8-4: where the first marker's badge would lie under the map, the left
 * shift that puts its right edge just left of the map, on the same row.
 */
function shiftFromMap(marker: Marker, map: DOMRect | null, base: DOMRect): number {
  if (!map || map.width === 0 || map.height === 0 || marker.clamped === "left") return 0;
  // As drawn below: the box is 3 px out around the tile (none when clamped), the badge mt-1 under it.
  const right = marker.clamped ? marker.left : marker.left + marker.width + 3;
  const top = marker.top + marker.height + 3 + 4;
  const mapLeft = map.left - base.left;
  const mapTop = map.top - base.top;
  const mapBottom = map.bottom - base.top;
  if (top >= mapBottom || top + BADGE_HEIGHT <= mapTop || right <= mapLeft - MAP_GAP) return 0;
  return right - (mapLeft - MAP_GAP);
}

/** What of the tile's surroundings shows: the board's viewport and any box that clips it. */
function visibleRect(tile: HTMLElement): { left: number; right: number; top: number; bottom: number } {
  const visible = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
  for (let node = tile.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    if (!clipsX && !clipsY) continue;
    const rect = node.getBoundingClientRect();
    if (clipsX) {
      visible.left = Math.max(visible.left, rect.left);
      visible.right = Math.min(visible.right, rect.right);
    }
    if (clipsY) {
      visible.top = Math.max(visible.top, rect.top);
      visible.bottom = Math.min(visible.bottom, rect.bottom);
    }
  }
  return visible;
}

function measure(stage: HTMLElement, cells: ReturnType<typeof cutCells>): Marker[] {
  const base = stage.getBoundingClientRect();
  const markers: Marker[] = [];
  for (const cell of cells) {
    const tile = stage.querySelector<HTMLElement>(`[data-row="${cell.row}"][data-col="${cell.col}"]`);
    if (!tile) continue;
    const rect = tile.getBoundingClientRect();
    // At Actual size the cut tile can be past what shows (sideways, or below a
    // board box that scrolls): no outline over other tiles; the badge sits at
    // the visible edge on the cut's side and points to it.
    const view = visibleRect(tile);
    const sideways = rect.right > view.right + 1 ? "right" : rect.left < view.left - 1 ? "left" : null;
    const below = rect.bottom > view.bottom + 1;
    if (sideways || below) {
      markers.push({
        line: cell.line,
        cut: cell.cut,
        top:
          (Number.isFinite(view.bottom) ? Math.min(rect.top, view.bottom - BADGE_ROOM - rect.height) : rect.top) -
          base.top,
        left: (sideways === "left" ? Math.max(view.left, rect.left) : Math.min(view.right, rect.right)) - base.left,
        width: 0,
        height: rect.height,
        clamped: sideways ?? "down",
      });
      continue;
    }
    markers.push({
      line: cell.line,
      cut: cell.cut,
      top: rect.top - base.top,
      left: rect.left - base.left,
      width: rect.width,
      height: rect.height,
    });
  }
  // One badge, on the first marker: only it can lie under the map.
  if (markers[0]) {
    const map = boardMap(stage)?.getBoundingClientRect() ?? null;
    const shift = shiftFromMap(markers[0], map, base);
    if (shift > 0) markers[0] = { ...markers[0], badgeShift: shift };
  }
  return markers;
}

export function PreviewCutMarkers({
  stage,
  overflows,
  rows,
  cols,
  wrapped,
  lines,
  previewRows,
  lineReports,
  measuring = false,
}: {
  /** The preview's positioned stage, which holds the board's tiles. */
  stage: HTMLElement | null;
  overflows: readonly LineOverflow[];
  rows: number;
  cols: number;
  wrapped: readonly boolean[];
  /** The template, the preview's rows and H5's line report: what each line measures today (Z-1). */
  lines?: readonly string[];
  previewRows?: readonly string[] | null;
  lineReports?: readonly MeasuredLine[] | null;
  /**
   * F8-3: the render that says what each line measures today has not landed
   * (the overflow card says "Checking line N…"). The board makes no cut claim
   * either: a count drawn now is the hub's, and the render changes it. The host
   * caps this with the card's own wait.
   */
  measuring?: boolean;
}) {
  const t = useTranslations("complexEditing");
  const [markers, setMarkers] = useState<Marker[]>([]);
  const now = measuredNowWidth(lines ?? [], previewRows, lineReports, cols);
  const key = JSON.stringify([
    ...cutCells(overflows, rows, cols, wrapped, now),
    ...stoppedCells(lines ?? [], wrapped, rows, cols, lineReports),
  ]);

  useLayoutEffect(() => {
    const cells = JSON.parse(key) as ReturnType<typeof cutCells>;
    if (!stage || cells.length === 0) return;
    const update = () => {
      const next = measure(stage, cells);
      setMarkers((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    update();
    // Tiles land after the board renders, and the viewport scrolls sideways.
    const resize = new ResizeObserver(update);
    resize.observe(stage);
    const box = stage.querySelector<HTMLElement>('[data-slot="board-viewport-scroller"]');
    if (box) resize.observe(box);
    const mutation = new MutationObserver(update);
    mutation.observe(stage, { childList: true, subtree: true });
    // F8-4: the map floats over the board's corner; it mounts lazily and comes
    // and goes with Actual size, outside the stage.
    const map = boardMap(stage);
    if (map) {
      resize.observe(map);
      mutation.observe(map, { childList: true, subtree: true });
    }
    stage.addEventListener("scroll", update, { capture: true, passive: true });
    // Fit and Actual size ease the board's scale (a transform transition): a
    // measure as it starts sees the tiles at the old scale, and nothing else
    // changes once it has settled (#2699: no marker at Fit on a slow runner).
    // Only the board's own scale: every flipping tile ends transitions too, and a
    // 96 × 24 board would measure thousands of times.
    const onTransitionEnd = (event: TransitionEvent) => {
      if ((event.target as HTMLElement | null)?.dataset?.slot === "board-viewport-scaled") update();
    };
    stage.addEventListener("transitionend", onTransitionEnd, { capture: true, passive: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      stage.removeEventListener("scroll", update, { capture: true });
      stage.removeEventListener("transitionend", onTransitionEnd, { capture: true });
    };
  }, [stage, key]);

  // Nothing is cut (any more): the last measurement no longer applies.
  // Nor while the render has not measured (F8-3).
  const shown = stage && key !== "[]" && !measuring ? markers : [];
  return (
    <>
      {shown.map((marker, index) =>
        marker.clamped ? (
          <Box
            key={marker.line}
            aria-hidden
            data-testid="preview-cut-marker"
            data-clamped={marker.clamped}
            className="pointer-events-none absolute z-10"
            style={{ top: marker.top - 3, left: marker.left, width: 0, height: marker.height + 6 }}
          >
            {index === 0 && (
              <Text
                as="span"
                size="xs"
                weight="medium"
                className={cn(
                  "absolute top-full mt-1 whitespace-nowrap rounded-sm bg-destructive px-1.5 py-0.5 text-destructive-foreground",
                  marker.clamped === "left" ? "left-0" : "right-0",
                )}
                style={marker.badgeShift ? { right: marker.badgeShift } : undefined}
              >
                {marker.clamped === "left"
                  ? `← ${t("cutMarker", { count: marker.cut })}`
                  : `${t("cutMarker", { count: marker.cut })} ${marker.clamped === "right" ? "→" : "↓"}`}
              </Text>
            )}
          </Box>
        ) : (
          <Box
            key={marker.line}
            aria-hidden
            data-testid="preview-cut-marker"
            className="pointer-events-none absolute z-10 rounded-sm border-2 border-dashed border-destructive"
            style={{
              top: marker.top - 3,
              left: marker.left - 3,
              width: marker.width + 6,
              height: marker.height + 6,
            }}
          >
            {/* One badge, on the first cut: on consecutive rows more would cover the tiles below. */}
            {index === 0 && (
              <Text
                as="span"
                size="xs"
                weight="medium"
                className="absolute right-0 top-full mt-1 whitespace-nowrap rounded-sm bg-destructive px-1.5 py-0.5 text-destructive-foreground"
                style={marker.badgeShift ? { right: marker.badgeShift } : undefined}
              >
                {t("cutMarker", { count: marker.cut })}
              </Text>
            )}
          </Box>
        ),
      )}
    </>
  );
}
