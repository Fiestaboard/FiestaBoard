// Pixel canvases (mirrors src/canvas/models.py and src/canvas/schemas.py).
// A page can hold up to 8; core validates, rasterises and sends them as
// layers. Design: docs/internal/reference/PIXEL_CANVAS.md.

/** 1-based character cells of the page grid. May run past the grid's edge (clamped when drawn). */
export interface CanvasArea {
  row: number;
  col: number;
  rows: number;
  cols: number;
}

export type CanvasBleedSide = "top" | "left" | "right" | "bottom" | "all";

/** A number, or a `{{…}}` expression yielding one. */
export type CanvasNum = number | string;

/** The longest shape `name` the hub keeps (`MAX_SHAPE_NAME`). */
export const MAX_SHAPE_NAME = 40;

interface CanvasShapeBase {
  /** `true`/`false` or a `{{…}}` expression; falsy skips the shape. */
  if?: boolean | string;
  /** A `{{…}}` expression yielding a list: the shape repeats per item. */
  foreach?: string;
  /** The item's name inside the shape (default `item`). */
  as?: string;
  /**
   * The shape's label in the editor's Layers list: one line, at most
   * `MAX_SHAPE_NAME` characters, never a `{{…}}` value. Written only when the
   * user renames; absent otherwise (a blank name is stored as absent).
   */
  name?: string;
  /** Not drawn on any board. Checked before `if` and `foreach`; absent when false. */
  hidden?: boolean;
}

/** Where each line of a text shape sits against its `x` (absent = `left`). */
export type CanvasTextAlign = "left" | "center" | "right";

export type CanvasShape = CanvasShapeBase &
  (
    | { type: "rect"; x: CanvasNum; y: CanvasNum; w: CanvasNum; h: CanvasNum; fill?: string; stroke?: string }
    | { type: "circle"; cx: CanvasNum; cy: CanvasNum; r: CanvasNum; fill?: string; stroke?: string }
    | { type: "ellipse"; cx: CanvasNum; cy: CanvasNum; rx: CanvasNum; ry: CanvasNum; fill?: string; stroke?: string }
    | { type: "line"; x1: CanvasNum; y1: CanvasNum; x2: CanvasNum; y2: CanvasNum; stroke: string; width?: CanvasNum }
    | { type: "polygon"; points: CanvasNum[][] | string; fill?: string; stroke?: string }
    | {
        type: "text";
        x: CanvasNum;
        y: CanvasNum;
        text: string;
        color: string;
        font?: "3x5" | "5x7";
        /**
         * Per line, with width = chars × (glyph width + spacing) − spacing:
         * `left` starts at round(x), `right` at round(x) − width (it ends just
         * before x), `center` at round(x) − floor(width / 2).
         */
        align?: CanvasTextAlign;
      }
    | {
        type: "gradient";
        x?: CanvasNum;
        y?: CanvasNum;
        w?: CanvasNum;
        h?: CanvasNum;
        from: string;
        to: string;
        angle?: CanvasNum;
      }
  );

/** What a canvas draws, in its own coordinate space (`size`). */
export interface CanvasContent {
  size?: [number, number] | null;
  background?: string | null;
  palette?: Record<string, string>;
  shapes?: CanvasShape[];
  pixels?: string[];
}

/** One pixel canvas on a page. */
export interface Canvas {
  id: string;
  area: CanvasArea;
  bleed?: CanvasBleedSide[];
  scale?: number;
  /** `hide` (default): text under the canvas is blanked. `flow`: text flows around it. */
  text?: "hide" | "flow";
  content?: CanvasContent | null;
  /** A `{{…}}` expression yielding a content object (a plugin's `format: canvas` variable). */
  source?: string | null;
}

/**
 * A canvas rasterised in panel pixels: FiestaUI's `LedBitmapLayer` JSON
 * (`rgba` is base64 of `width × height × 4` RGBA bytes, row-major).
 */
export interface CanvasLayerJson {
  x: number;
  y: number;
  width: number;
  height: number;
  rgba: string;
}

/** A problem met drawing a canvas; the canvas still draws. */
export interface CanvasIssue {
  canvas_id: string;
  path: string;
  message: string;
}

// --- Canvas stage geometry (the editor's preview with `include_geometry`) ----------------------
// Mirrors src/canvas/schemas.py (`CanvasGeometryModel`) and src/canvas/stage.py.

/** A half-open pixel rect. */
export interface StageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Why a shape (or one `foreach` instance) drew nothing. */
export interface StageSkip {
  /** `empty`: a `foreach` over an empty list (one entry, `instance` null). */
  reason: "hidden" | "if" | "error" | "limit" | "empty";
  /** With `error`: the field that failed. */
  field: string | null;
  /** With `error`: what went wrong. */
  message: string | null;
}

/** One stored shape, or one `foreach` instance of it, as the raster resolved it. */
export interface StageShape {
  /** Position in the canvas's stored `content.shapes`. */
  index: number;
  /** The `foreach` item's position; null without `foreach`. */
  instance: number | null;
  type: CanvasShape["type"];
  /**
   * Every resolved field: numbers, colours as `#rrggbb` or null, `text`,
   * `font`, `align`, `points` as [x, y] pairs. Null when skipped.
   */
  values: Record<string, number | string | null | number[][]> | null;
  /**
   * Bounds of the pixels it paints, in content pixels, half-open, before
   * clipping; null when it paints nothing. Text that lights no pixel gets its
   * lines' nominal extent (one glyph cell at x when every line is empty); a
   * gradient with one transparent end gets its whole rect.
   */
  box: StageRect | null;
  /** Part or all of `box` is outside the content. */
  clipped: boolean;
  /** Its interior paints: a fill, a text colour or a gradient (hit it anywhere in the box). */
  filled: boolean;
  /** It has an outline, or is a line (hit it on the stroke). */
  stroked: boolean;
  skipped: StageSkip | null;
}

/**
 * One canvas on the stage. Canvas pixel (i, j) is the panel block at
 * (placement.x + i·scale, placement.y + j·scale). Content is fitted into the
 * canvas pixels: canvas column `fit.x + c` (0 ≤ c < fit.width) shows content
 * column floor(c · content_size[0] / fit.width); rows likewise.
 */
export interface CanvasGeometry {
  canvas_id: string;
  bleed: CanvasBleedSide[];
  /** Null when the area is off this board's grid (then everything else is null and `shapes` empty). */
  placement: { x: number; y: number; width: number; height: number; scale: number } | null;
  /** `source`: what the canvas's source yielded drew, and `shapes` is empty. */
  content_from: "content" | "source" | null;
  content_size: [number, number] | null;
  fit: { x: number; y: number; width: number; height: number } | null;
  /** Canvas pixels per content pixel on each axis. */
  factor: { x: number; y: number } | null;
  /** At least one entry per stored shape, in drawing order (one per drawn `foreach` instance). */
  shapes: StageShape[];
}
