import type { Canvas } from "@/lib/api";
import { type LineOverflow, lineTiles, type MeasuredLine } from "@/lib/complex-editing";

/** H5's line report as the canvas render fills it: `cut` when a shown row ran past the board. */
export type CutMeasuredLine = MeasuredLine & { cut?: boolean };

/**
 * The lines the board cuts on a page with flow canvases (LED-A, #2694).
 *
 * The hub's width check (`POST /templates/validate`, H4) measures a line as
 * text, at the board's width: it knows nothing of canvases. A flow canvas
 * takes cells from its rows and the line skips them, so a line that fits as
 * text can still run past the edge ("Line 2 · “0123” won’t show · 36 of 32
 * columns · 4 cut off"). The canvas render's line report counts those cells
 * (`widest`, `cut`). Every line it reports cut takes that measure, with
 * `shown` the tiles of the line that land before the edge, so the card quotes
 * exactly the cells that won't show: a line the hub's check missed is added,
 * and one it listed (cut as text too, `37 of 32`) is re-measured (`43 of 32`,
 * `“…wxyz0123456”`, not the five past column 32 of the bare text). Without a
 * flow canvas the hub's verdicts stand as they are.
 */
export function canvasOverflows(
  hub: readonly LineOverflow[],
  canvases: readonly Canvas[],
  reports: readonly CutMeasuredLine[] | null | undefined,
  lines: readonly string[],
  cols: number,
  rows: number,
): readonly LineOverflow[] {
  if (!reports || !canvases.some((canvas) => canvas.text === "flow")) return hub;
  const measured = new Map<number, LineOverflow>();
  for (const report of reports) {
    if (!report.cut || report.widest <= cols || report.line > rows) continue;
    const cut = report.widest - cols;
    measured.set(report.line, {
      line: report.line,
      columns: report.widest,
      maxColumns: cols,
      cut,
      shown: Math.max(0, lineTiles(lines[report.line - 1] ?? "").length - cut),
    });
  }
  if (measured.size === 0) return hub;
  const listed = new Set(hub.map((overflow) => overflow.line));
  return [
    ...hub.map((overflow) => measured.get(overflow.line) ?? overflow),
    ...[...measured.values()].filter((overflow) => !listed.has(overflow.line)),
  ].sort((a, b) => a.line - b.line);
}
