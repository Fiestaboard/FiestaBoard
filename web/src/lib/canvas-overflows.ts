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
 * (`widest`, `cut`); every line it reports cut that the hub's check missed is
 * added, with `shown` the tiles of the line that land before the edge.
 * Without a flow canvas the hub's verdicts stand as they are.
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
  const listed = new Set(hub.map((overflow) => overflow.line));
  const added: LineOverflow[] = [];
  for (const report of reports) {
    if (!report.cut || report.widest <= cols || report.line > rows || listed.has(report.line)) continue;
    const cut = report.widest - cols;
    added.push({
      line: report.line,
      columns: report.widest,
      maxColumns: cols,
      cut,
      shown: Math.max(0, lineTiles(lines[report.line - 1] ?? "").length - cut),
    });
  }
  if (added.length === 0) return hub;
  return [...hub, ...added].sort((a, b) => a.line - b.line);
}
