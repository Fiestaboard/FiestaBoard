// The canvas stage's zoom rule (spec "Zoom rule"; FABLE-CANVAS-STAGE-DESIGN M9):
// one rule for desktop and phone, settling on whole numbers (screen pixels per
// panel pixel), so every LED is the same size on screen.

/** The stage's whole-number zoom range. */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
/** Room kept around the board at Fit, each side. */
export const FIT_MARGIN = 24;
/** Below this, Fit is too small to work at: desktop 4×, touch 3×. */
export const workingMinimum = (touch: boolean) => (touch ? 3 : 4);

interface Size {
  width: number;
  height: number;
}

/** The largest whole zoom (at least 1×) that shows the whole board with a 24 px margin. */
export function fitZoom(stage: Size, board: Size): number {
  const across = Math.floor((stage.width - 2 * FIT_MARGIN) / board.width);
  const down = Math.floor((stage.height - 2 * FIT_MARGIN) / board.height);
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, across, down));
}

/**
 * The zoom a stage opens at: Fit when Fit reaches the working minimum; else
 * the canvas, at the largest zoom up to 8× that fits it plus one cell each
 * side, or the minimum (and the person pans) when even that doesn't fit.
 */
export function openingZoom({
  stage,
  board,
  canvas,
  pitch,
  touch,
}: {
  stage: Size;
  board: Size;
  /** The active canvas's panel rect, or null with none. */
  canvas: { x: number; y: number; w: number; h: number } | null;
  pitch: { pitchX: number; pitchY: number };
  touch: boolean;
}): { zoom: number; on: "board" | "canvas" } {
  const fit = fitZoom(stage, board);
  const minimum = workingMinimum(touch);
  if (fit >= minimum) return { zoom: fit, on: "board" };
  // No canvas yet: the board at the working minimum, readable, from its start (4.20).
  if (!canvas) return { zoom: minimum, on: "board" };
  const w = canvas.w + 2 * pitch.pitchX;
  const h = canvas.h + 2 * pitch.pitchY;
  for (let zoom = MAX_ZOOM; zoom >= minimum; zoom--) {
    if (w * zoom <= stage.width && h * zoom <= stage.height) return { zoom, on: "canvas" };
  }
  return { zoom: minimum, on: "canvas" };
}

/** Selecting the canvas returns to Fit only when Fit is at least 2×; otherwise the stage stays put. */
export function zoomOnSelect(current: number, fit: number): number {
  return fit >= 2 ? fit : current;
}

/** *current* moved by *by* whole steps (0 settles it), within 1×–8×. */
export function stepZoom(current: number, by: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(current) + by));
}
