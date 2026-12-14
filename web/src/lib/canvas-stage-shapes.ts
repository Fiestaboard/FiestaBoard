// Shapes on the canvas stage (canvas stage spec rev 3, A2): where a canvas's
// shapes sit on the board, which one a click or tap means, and what a drag of
// a shape or one of its handles writes. Pure: the stage component and the
// page editor call these.
//
// Units. Shape coordinates are *content pixels*; the hub fits content into the
// canvas's pixels (`fit`, nearest-neighbour, letterboxed) and places canvas
// pixels on the panel (`placement`, × `scale`). The stage draws the panel at
// `zoom` screen pixels per panel pixel.
//
// Boxes. The hub's answer (`canvas_geometry`, A0) is the truth: the bounds of
// the pixels each shape paints, half-open, before clipping. While a gesture
// runs the stage works a literal shape's box out itself (`shapeBox`, a port of
// `paint_bounds` for the kinds a handle resizes and, since B, text, pinned to
// the raster by tests/fixtures/canvas_shape_boxes.json) and adopts the hub's
// box when the answer for that edit arrives. A whole-pixel move shifts any box
// by the same amount, so polygons, which only move, need no port.

import { LED_FONTS, type LedFontId } from "@fiestaboard/ui";

import type { Canvas, CanvasGeometry, CanvasNum, CanvasShape, StageRect, StageShape } from "@/lib/api";
import { shiftShape } from "@/lib/canvas-area-edit";
import { canvasPlacement, type PixelBoard } from "@/lib/canvas-editing";

const rhu = (value: number) => Math.floor(value + 0.5);

/** A `{{…}}` value: bound to a variable or a formula. */
export const isExpression = (value: unknown): value is string => typeof value === "string" && value.includes("{{");

// ── The client box port (src/canvas/raster.py `paint_bounds`) ─────────────────

/** Literal resolved values: numbers, and colours as strings (`null` / absent / "none" = transparent). */
export type ShapeValues = Record<string, number | string | null | undefined>;

const paints = (color: unknown) =>
  typeof color === "string" && color.trim() !== "" && !/^(none|transparent)$/i.test(color.trim());

function rectBounds(v: ShapeValues, painted: boolean): StageRect | null {
  if (!painted) return null;
  let x = Number(v.x);
  let y = Number(v.y);
  let w = Number(v.w);
  let h = Number(v.h);
  if (w < 0) [x, w] = [x + w, -w];
  if (h < 0) [y, h] = [y + h, -h];
  const x0 = rhu(x);
  const x1 = rhu(x + w);
  const y0 = rhu(y);
  const y1 = rhu(y + h);
  return x1 <= x0 || y1 <= y0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Inclusive columns of *row* whose centres are inside the ellipse (raster `_ellipse_span`). */
function ellipseSpan(cx: number, cy: number, rx: number, ry: number, row: number): [number, number] | null {
  if (rx <= 0 || ry <= 0) return null;
  const dy = row + 0.5 - cy;
  const lim = rx * rx * ry * ry;
  const dyTerm = dy * dy * rx * rx;
  if (dyTerm > lim) return null;
  const inside = (i: number) => {
    const dx = i + 0.5 - cx;
    return dx * dx * ry * ry + dyTerm <= lim;
  };
  const half = rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry)));
  let i0 = Math.ceil(cx - half - 0.5);
  let i1 = Math.floor(cx + half - 0.5);
  while (inside(i0 - 1)) i0 -= 1;
  while (i0 <= i1 && !inside(i0)) i0 += 1;
  while (inside(i1 + 1)) i1 += 1;
  while (i1 >= i0 && !inside(i1)) i1 -= 1;
  return i0 <= i1 ? [i0, i1] : null;
}

function ellipseBounds(cx: number, cy: number, rx: number, ry: number, painted: boolean): StageRect | null {
  if (!painted) return null;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const top = Math.floor(cy - ry) - 1;
  const bottom = Math.ceil(cy + ry) + 1;
  let first: number | null = null;
  for (let r = top; r < bottom; r++)
    if (ellipseSpan(cx, cy, rx, ry, r)) {
      first = r;
      break;
    }
  if (first === null) return null;
  let last = first;
  for (let r = bottom - 1; r >= top; r--)
    if (ellipseSpan(cx, cy, rx, ry, r)) {
      last = r;
      break;
    }
  const middle = Math.min(Math.max(Math.floor(cy - 0.5), first), last);
  const spans = [...new Set([middle, Math.min(middle + 1, last)])]
    .map((r) => ellipseSpan(cx, cy, rx, ry, r))
    .filter((s): s is [number, number] => s !== null);
  const x0 = Math.min(...spans.map((s) => s[0]));
  const x1 = Math.max(...spans.map((s) => s[1])) + 1;
  return { x: x0, y: first, w: x1 - x0, h: last + 1 - first };
}

function lineBounds(v: ShapeValues): StageRect | null {
  if (!paints(v.stroke)) return null;
  const n = Math.max(1, rhu(Number(v.width ?? 1)));
  const back = Math.floor((n - 1) / 2);
  const [ax, bx] = [Math.floor(Number(v.x1)), Math.floor(Number(v.x2))].sort((a, b) => a - b);
  const [ay, by] = [Math.floor(Number(v.y1)), Math.floor(Number(v.y2))].sort((a, b) => a - b);
  return { x: ax - back, y: ay - back, w: bx - ax + n, h: by - ay + n };
}

function gradientBounds(v: ShapeValues, size: readonly [number, number]): StageRect | null {
  if (!paints(v.from) && !paints(v.to)) return null;
  let gx = v.x == null ? 0 : Number(v.x);
  let gy = v.y == null ? 0 : Number(v.y);
  let gw = v.w == null ? size[0] - gx : Number(v.w);
  let gh = v.h == null ? size[1] - gy : Number(v.h);
  if (gw < 0) [gx, gw] = [gx + gw, -gw];
  if (gh < 0) [gy, gh] = [gy + gh, -gh];
  const x0 = rhu(gx);
  const x1 = rhu(gx + gw);
  const y0 = rhu(gy);
  const y1 = rhu(gy + gh);
  return x1 <= x0 || y1 <= y0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A text shape's face: the hub draws 5×7 unless the shape asks for 3×5. */
const face = (font: unknown) => LED_FONTS[(font === "3x5" ? "3x5" : "5x7") as LedFontId];

/** One line of a text shape: where it starts (content pixels), its top, the line, and its nominal width. */
export interface TextLine {
  left: number;
  top: number;
  line: string;
  width: number;
}

/**
 * Each line of a resolved text shape (raster `text_lines`): a line is
 * `chars · (glyph + spacing) − spacing` wide (0 when empty); `align` places it
 * against `round(x)`: left starts there, right ends just before it, centre
 * starts `floor(width / 2)` before it. Lines are `glyph + spacing` apart.
 */
export function textLines(v: ShapeValues): TextLine[] {
  const f = face(v.font);
  const advance = f.glyphWidth + f.spacingX;
  const x = rhu(Number(v.x));
  const y = rhu(Number(v.y));
  const align = v.align || "left";
  return String(v.text ?? "")
    .split("\n")
    .map((line, k) => {
      const width = line ? [...line].length * advance - f.spacingX : 0;
      const left = align === "right" ? x - width : align === "center" ? x - Math.floor(width / 2) : x;
      return { left, top: y + k * (f.glyphHeight + f.spacingY), line, width };
    });
}

function textBounds(v: ShapeValues): StageRect | null {
  if (!paints(v.color)) return null;
  const f = face(v.font);
  const advance = f.glyphWidth + f.spacingX;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { left, top, line } of textLines(v)) {
    [...line].forEach((ch, i) => {
      const rows = f.glyphs[ch];
      if (!rows) return;
      rows.forEach((bits, dy) => {
        for (let dx = 0; dx < bits.length; dx++) {
          if (bits[dx] !== "#") continue;
          const px = left + i * advance + dx;
          const py = top + dy;
          x0 = Math.min(x0, px);
          y0 = Math.min(y0, py);
          x1 = Math.max(x1, px + 1);
          y1 = Math.max(y1, py + 1);
        }
      });
    });
  }
  if (x0 !== Infinity) return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  // Nothing lights (empty, spaces, a variable empty now): the lines' nominal
  // extent, so there is still something to select; all empty, one glyph cell at x.
  let box: StageRect | null = null;
  for (const { left, top, line, width } of textLines(v)) {
    if (!line) continue;
    const cell = { x: left, y: top, w: width, h: f.glyphHeight };
    box = box
      ? (() => {
          const x = Math.min(box!.x, cell.x);
          const y = Math.min(box!.y, cell.y);
          return {
            x,
            y,
            w: Math.max(box!.x + box!.w, cell.x + cell.w) - x,
            h: Math.max(box!.y + box!.h, cell.y + cell.h) - y,
          };
        })()
      : cell;
  }
  if (box) return box;
  const [{ left, top }] = textLines({ ...v, text: " " });
  return { x: left, y: top, w: f.glyphWidth, h: f.glyphHeight };
}

/**
 * Where the caret sits after a text shape's last line (content pixels): the
 * column after its last glyph (its left edge when empty), over the line's
 * glyph height. Single line in v1; a `\n` from Source puts it on the last line.
 */
export function textCaret(v: ShapeValues): StageRect {
  const f = face(v.font);
  const lines = textLines(v);
  const last = lines[lines.length - 1];
  return { x: last.left + last.width, y: last.top, w: 1, h: f.glyphHeight };
}

/**
 * How many characters of text fit from the shape's anchor to the content's
 * edge, the way *align* grows it: right of x for left, left of x for right,
 * the narrower side twice for centre.
 */
export function charsThatFit(v: ShapeValues, contentWidth: number): number {
  const f = face(v.font);
  const advance = f.glyphWidth + f.spacingX;
  const x = rhu(Number(v.x));
  const room = (px: number) => Math.max(0, Math.floor((px + f.spacingX) / advance));
  const align = v.align || "left";
  if (align === "right") return room(x);
  if (align === "center") return Math.max(0, Math.min(room(2 * x), room(2 * (contentWidth - x))));
  return room(contentWidth - x);
}

/** The kinds whose box the stage works out while a gesture runs (a handle resizes them, or text is typed). */
export const BOX_PORT_KINDS = ["rect", "circle", "ellipse", "line", "gradient", "text"] as const;

/**
 * The bounds of the pixels a literal *type* shape paints on content of *size*,
 * before clipping (raster `paint_bounds`); `null` when it paints nothing, or
 * for a kind the port doesn't cover (a polygon).
 */
export function shapeBox(type: CanvasShape["type"], v: ShapeValues, size: readonly [number, number]): StageRect | null {
  switch (type) {
    case "rect":
      return rectBounds(v, paints(v.fill) || paints(v.stroke));
    case "circle":
      return ellipseBounds(Number(v.cx), Number(v.cy), Number(v.r), Number(v.r), paints(v.fill) || paints(v.stroke));
    case "ellipse":
      return ellipseBounds(Number(v.cx), Number(v.cy), Number(v.rx), Number(v.ry), paints(v.fill) || paints(v.stroke));
    case "line":
      return lineBounds(v);
    case "gradient":
      return gradientBounds(v, size);
    case "text":
      return textBounds(v);
    default:
      return null;
  }
}

/** The fields each kind draws from (`if`, `foreach` and the rest aside). */
const GEOMETRY_FIELDS: Record<CanvasShape["type"], readonly string[]> = {
  rect: ["x", "y", "w", "h"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2", "width"],
  polygon: ["points"],
  text: ["x", "y"],
  gradient: ["x", "y", "w", "h"],
};

/** *shape*'s values when every one it is drawn from is literal (no `{{…}}`, no `foreach`); else null. */
export function literalValues(shape: CanvasShape): ShapeValues | null {
  if (shape.foreach || typeof shape.if === "string") return null;
  const record = shape as unknown as Record<string, unknown>;
  for (const field of GEOMETRY_FIELDS[shape.type]) {
    const value = record[field];
    if (value === undefined) continue;
    if (typeof value !== "number") return null;
  }
  for (const field of ["fill", "stroke", "from", "to", "color"]) if (isExpression(record[field])) return null;
  // Text shows its variables' values: only the hub knows how wide that is.
  if (shape.type === "text" && isExpression(shape.text)) return null;
  return record as ShapeValues;
}

// ── Content pixels → panel pixels ──────────────────────────────────────────────

export interface FitRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest *src* aspect that fits *dst* (floored), centred (raster `fit_rect`). */
export function fitRect(srcW: number, srcH: number, dstW: number, dstH: number): FitRect {
  if (srcW === dstW && srcH === dstH) return { x: 0, y: 0, width: dstW, height: dstH };
  let width: number;
  let height: number;
  if (dstW * srcH <= dstH * srcW) {
    width = dstW;
    height = Math.max(1, Math.floor((srcH * dstW) / srcW));
  } else {
    width = Math.max(1, Math.floor((srcW * dstH) / srcH));
    height = dstH;
  }
  return { x: Math.floor((dstW - width) / 2), y: Math.floor((dstH - height) / 2), width, height };
}

/** How one canvas's content pixels land on the panel. */
export interface StageMap {
  /** The canvas's first pixel on the panel, and panel pixels per canvas pixel. */
  x0: number;
  y0: number;
  scale: number;
  fit: FitRect;
  content: readonly [number, number];
}

/** The map for *canvas*: from the hub's geometry when there is one, else worked out the same way. */
export function stageMap(canvas: Canvas, board: PixelBoard, geometry?: CanvasGeometry | null): StageMap | null {
  if (geometry?.placement && geometry.fit && geometry.content_size) {
    const { placement, fit, content_size } = geometry;
    return { x0: placement.x, y0: placement.y, scale: placement.scale, fit, content: content_size };
  }
  const placed = canvasPlacement(canvas, board);
  if (!placed) return null;
  const size = canvas.content?.size;
  const content: [number, number] = size ? [size[0], size[1]] : [placed.width, placed.height];
  return {
    x0: placed.x,
    y0: placed.y,
    scale: placed.scale,
    fit: fitRect(content[0], content[1], placed.width, placed.height),
    content,
  };
}

/** The canvas column where content column *x* starts (the fit shows content column floor(k·w/fit) at fit column k). */
const edge = (at: number, contentSize: number, fitSize: number) =>
  contentSize === fitSize ? at : Math.ceil((at * fitSize) / contentSize);

/** A content-pixel rect on the panel. */
export function contentRectToPanel(map: StageMap, box: StageRect): StageRect {
  const x0 = edge(box.x, map.content[0], map.fit.width);
  const x1 = edge(box.x + box.w, map.content[0], map.fit.width);
  const y0 = edge(box.y, map.content[1], map.fit.height);
  const y1 = edge(box.y + box.h, map.content[1], map.fit.height);
  return {
    x: map.x0 + (map.fit.x + x0) * map.scale,
    y: map.y0 + (map.fit.y + y0) * map.scale,
    w: Math.max(x1 - x0, 1) * map.scale,
    h: Math.max(y1 - y0, 1) * map.scale,
  };
}

/** A panel point in content pixels (fractional). */
export function panelToContent(map: StageMap, px: number, py: number): { x: number; y: number } {
  return {
    x: ((px - map.x0) / map.scale - map.fit.x) * (map.content[0] / map.fit.width),
    y: ((py - map.y0) / map.scale - map.fit.y) * (map.content[1] / map.fit.height),
  };
}

/** Panel pixels per content pixel on each axis. */
export const contentPitch = (map: StageMap) => ({
  x: (map.scale * map.fit.width) / map.content[0],
  y: (map.scale * map.fit.height) / map.content[1],
});

/** Whether the stage can select shapes on *canvas* (spec M11): not a source canvas, not a mismatched size. */
export function shapesEditable(canvas: Canvas, board: PixelBoard): boolean {
  if (canvas.source?.trim()) return false;
  const size = canvas.content?.size;
  const placed = canvasPlacement(canvas, board);
  return !size || !placed || (size[0] === placed.width && size[1] === placed.height);
}

/**
 * The stage's shapes for *canvas*: the hub's geometry when it has answered for
 * this canvas, else the literal shapes' boxes worked out here (text and
 * polygons wait for the hub).
 */
export function stageShapes(canvas: Canvas, geometry: CanvasGeometry | null | undefined): StageShape[] {
  if (geometry && geometry.content_from !== null) return geometry.content_from === "source" ? [] : geometry.shapes;
  const shapes = canvas.content?.shapes ?? [];
  const size = canvas.content?.size ?? null;
  return shapes.map((shape, index) => {
    const values = literalValues(shape);
    const box = values && !shape.hidden ? shapeBox(shape.type, values, size ?? [0, 0]) : null;
    const record = shape as unknown as Record<string, unknown>;
    return {
      index,
      instance: null,
      type: shape.type,
      values: values as StageShape["values"],
      box,
      clipped: false,
      filled: paints(record.fill) || paints(record.color) || shape.type === "gradient",
      stroked: paints(record.stroke),
      skipped: shape.hidden ? { reason: "hidden", field: null, message: null } : null,
    };
  });
}

// ── Hit-testing (spec "Hit-testing", M8) ───────────────────────────────────────

/** Screen pixels of slop around a stroke: a mouse needs less than a finger. */
export const SLOP_MOUSE = 4;
export const SLOP_TOUCH = 12;
/** On touch a shape smaller than this (screen pixels) gets a target this size. */
export const TOUCH_TARGET = 44;
/** A second click on the same spot after this long cycles to the shape below; sooner on text, it edits. */
export const CYCLE_MS = 300;

export interface Hit {
  /** The stored shape (`content.shapes` index). */
  index: number;
  /** On the shape's pixels (not only in its slop or its touch target). */
  exact: boolean;
  /** Screen pixels from the point to the shape (0 for an exact hit). */
  distance: number;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const distanceToRect = (px: number, py: number, r: StageRect) =>
  Math.hypot(Math.max(r.x - px, 0, px - (r.x + r.w)), Math.max(r.y - py, 0, py - (r.y + r.h)));

/**
 * How far (screen px) the point is from *shape*'s painted pixels, and whether
 * it is on them. *r* is the shape's box on screen; *pitch* screen pixels per
 * content pixel.
 */
function measure(
  shape: StageShape,
  map: StageMap,
  r: StageRect,
  sx: number,
  sy: number,
  zoom: number,
): { exact: boolean; distance: number } {
  const pitch = contentPitch(map);
  const px = pitch.x * zoom;
  const py = pitch.y * zoom;
  const inside = sx >= r.x && sx < r.x + r.w && sy >= r.y && sy < r.y + r.h;
  const v = shape.values ?? {};
  // A line, and a polygon's outline: distance to the segments through the pixel centres.
  const toScreen = (x: number, y: number) => ({
    x: (map.x0 + (map.fit.x + (x + 0.5) * (map.fit.width / map.content[0])) * map.scale) * zoom,
    y: (map.y0 + (map.fit.y + (y + 0.5) * (map.fit.height / map.content[1])) * map.scale) * zoom,
  });
  if (shape.type === "line") {
    const a = toScreen(Math.floor(Number(v.x1)), Math.floor(Number(v.y1)));
    const b = toScreen(Math.floor(Number(v.x2)), Math.floor(Number(v.y2)));
    const half = (Math.max(1, rhu(Number(v.width ?? 1))) * Math.max(px, py)) / 2;
    const d = Math.max(0, distanceToSegment(sx, sy, a.x, a.y, b.x, b.y) - half);
    return { exact: d === 0, distance: d };
  }
  if (shape.filled || shape.type === "text") return { exact: inside, distance: distanceToRect(sx, sy, r) };
  // Outline only: the stroke, one content pixel wide, at the box's edge.
  if (shape.type === "rect" || shape.type === "gradient") {
    const outer = distanceToRect(sx, sy, r);
    if (!inside) return { exact: false, distance: outer };
    const inner = Math.min(sx - r.x, r.x + r.w - sx, sy - r.y, r.y + r.h - sy);
    const band = Math.min(px, py);
    return inner < band ? { exact: true, distance: 0 } : { exact: false, distance: inner - band };
  }
  if (shape.type === "polygon" && Array.isArray(v.points)) {
    const points = (v.points as number[][]).map(([x, y]) => toScreen(Math.floor(x), Math.floor(y)));
    let d = Infinity;
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      d = Math.min(d, distanceToSegment(sx, sy, a.x, a.y, b.x, b.y));
    });
    const half = Math.max(px, py) / 2;
    const near = Math.max(0, d - half);
    return { exact: near === 0, distance: near };
  }
  // A circle or ellipse outline: the ellipse inscribed in its box, one content pixel wide.
  const rx = r.w / 2;
  const ry = r.h / 2;
  const cx = r.x + rx;
  const cy = r.y + ry;
  const k = Math.hypot((sx - cx) / Math.max(rx, 1e-6), (sy - cy) / Math.max(ry, 1e-6));
  const fromRim = Math.abs(1 - k) * Math.min(rx, ry);
  const band = Math.min(px, py);
  return fromRim <= band ? { exact: true, distance: 0 } : { exact: false, distance: fromRim - band };
}

export interface HitOptions {
  /** Screen pixels per panel pixel. */
  zoom: number;
  touch: boolean;
}

/**
 * The shapes under screen point *(sx, sy)* (in the board's own screen
 * coordinates: panel pixel × zoom), best first: an exact hit beats a slop hit,
 * then the nearest, then the top-most. One entry per stored shape; skipped
 * shapes and shapes without a box are never hit.
 */
export function hitShapes(
  shapes: readonly StageShape[],
  map: StageMap,
  sx: number,
  sy: number,
  { zoom, touch }: HitOptions,
): Hit[] {
  const slop = touch ? SLOP_TOUCH : SLOP_MOUSE;
  const seen = new Map<number, Hit & { order: number }>();
  shapes.forEach((shape, order) => {
    if (shape.skipped || !shape.box) return;
    const panel = contentRectToPanel(map, shape.box);
    const r = { x: panel.x * zoom, y: panel.y * zoom, w: panel.w * zoom, h: panel.h * zoom };
    const measured = measure(shape, map, r, sx, sy, zoom);
    const { exact } = measured;
    let { distance } = measured;
    // A finger's target around a small shape: anywhere in it counts, measured from its centre.
    if (!exact && touch && (r.w < TOUCH_TARGET || r.h < TOUCH_TARGET)) {
      const tw = Math.max(r.w, TOUCH_TARGET);
      const th = Math.max(r.h, TOUCH_TARGET);
      const target = { x: r.x + r.w / 2 - tw / 2, y: r.y + r.h / 2 - th / 2, w: tw, h: th };
      if (distanceToRect(sx, sy, target) === 0) distance = Math.min(distance, slop);
    }
    if (!exact && distance > slop) return;
    const hit = { index: shape.index, exact, distance: exact ? 0 : distance, order };
    const previous = seen.get(shape.index);
    if (
      !previous ||
      (hit.exact && !previous.exact) ||
      (hit.exact === previous.exact && hit.distance < previous.distance)
    )
      seen.set(shape.index, hit);
  });
  return [...seen.values()]
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.distance - b.distance || b.order - a.order)
    .map(({ index, exact, distance }) => ({ index, exact, distance }));
}

/**
 * Which shape a click means: the best hit, or, when the same spot is clicked
 * again (*cycle*) with *current* among the hits, the next one down.
 */
export function pickShape(hits: readonly Hit[], current: number | null, cycle: boolean): number | null {
  if (hits.length === 0) return null;
  if (cycle && current !== null) {
    const at = hits.findIndex((hit) => hit.index === current);
    if (at !== -1) return hits[(at + 1) % hits.length].index;
  }
  return hits[0].index;
}

// ── Handles and what a drag writes ─────────────────────────────────────────────

/** A shape handle: a box edge or corner, or a line's endpoint. */
export type ShapeHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw" | "p1" | "p2";

const BOX_HANDLES: ShapeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** The fields each handle of *shape* edits; a kind that doesn't resize has none. */
export function handleFields(shape: CanvasShape): Partial<Record<ShapeHandle, readonly string[]>> {
  const out: Partial<Record<ShapeHandle, readonly string[]>> = {};
  switch (shape.type) {
    case "rect":
    case "gradient": {
      if (shape.type === "gradient" && [shape.x, shape.y, shape.w, shape.h].some((v) => v === undefined)) return out;
      for (const handle of BOX_HANDLES) {
        const fields: string[] = [];
        if (handle.includes("w")) fields.push("x", "w");
        if (handle.includes("e")) fields.push("w");
        if (handle.includes("n")) fields.push("y", "h");
        if (handle.includes("s")) fields.push("h");
        out[handle] = [...new Set(fields)];
      }
      return out;
    }
    case "ellipse":
      for (const handle of BOX_HANDLES) {
        const fields: string[] = [];
        if (handle.includes("w") || handle.includes("e")) fields.push("cx", "rx");
        if (handle.includes("n") || handle.includes("s")) fields.push("cy", "ry");
        out[handle] = fields;
      }
      return out;
    case "circle":
      for (const handle of ["n", "e", "s", "w"] as const) out[handle] = ["r"];
      return out;
    case "line":
      return { p1: ["x1", "y1"], p2: ["x2", "y2"] };
    default:
      return out;
  }
}

/** The fields a body move of *shape* writes, per axis. */
export function moveFields(shape: CanvasShape): { x: string[]; y: string[] } {
  switch (shape.type) {
    case "rect":
    case "text":
      return { x: ["x"], y: ["y"] };
    case "gradient":
      return { x: shape.x === undefined ? [] : ["x"], y: shape.y === undefined ? [] : ["y"] };
    case "circle":
    case "ellipse":
      return { x: ["cx"], y: ["cy"] };
    case "line":
      return { x: ["x1", "x2"], y: ["y1", "y2"] };
    case "polygon":
      return { x: ["points"], y: ["points"] };
  }
}

/** Which of *fields* are bound to a `{{…}}` (or, for points, given as one). */
export function boundFields(shape: CanvasShape, fields: readonly string[]): string[] {
  const record = shape as unknown as Record<string, unknown>;
  return fields.filter((field) => {
    const value = record[field];
    if (field === "points")
      return typeof value === "string" || (Array.isArray(value) && value.flat().some(isExpression));
    return isExpression(value);
  });
}

/** Whether a body move of *shape* can happen at all (a gradient without x/y, a polygon given as one formula, can't). */
export function canMove(shape: CanvasShape): boolean {
  const fields = moveFields(shape);
  if (shape.type === "polygon") return Array.isArray(shape.points);
  return fields.x.length > 0 || fields.y.length > 0;
}

const num = (value: CanvasNum | undefined) => (typeof value === "number" ? value : 0);

export interface ResizeOptions {
  /** Shift: keep the shape's ratio (box kinds). */
  keepRatio?: boolean;
  /** Alt: resize from the centre. */
  fromCenter?: boolean;
}

/**
 * *shape* with *handle* dragged by *(dx, dy)* content pixels. Only literal
 * fields change; a size never goes below one pixel.
 */
export function resizeShape(
  shape: CanvasShape,
  handle: ShapeHandle,
  dx: number,
  dy: number,
  { keepRatio = false, fromCenter = false }: ResizeOptions = {},
): CanvasShape {
  if (shape.type === "line") {
    if (handle === "p1") return { ...shape, x1: num(shape.x1) + dx, y1: num(shape.y1) + dy };
    if (handle === "p2") return { ...shape, x2: num(shape.x2) + dx, y2: num(shape.y2) + dy };
    return shape;
  }
  if (shape.type === "circle") {
    const by = handle === "e" ? dx : handle === "w" ? -dx : handle === "s" ? dy : handle === "n" ? -dy : 0;
    return { ...shape, r: Math.max(1, num(shape.r) + by) };
  }
  // Box kinds: work on the edges, then write them back as the kind's fields.
  let left: number;
  let top: number;
  let right: number;
  let bottom: number;
  if (shape.type === "ellipse") {
    left = num(shape.cx) - num(shape.rx);
    right = num(shape.cx) + num(shape.rx);
    top = num(shape.cy) - num(shape.ry);
    bottom = num(shape.cy) + num(shape.ry);
  } else if (shape.type === "rect" || shape.type === "gradient") {
    left = num(shape.x);
    top = num(shape.y);
    right = left + num(shape.w);
    bottom = top + num(shape.h);
  } else return shape;
  const width0 = right - left;
  const height0 = bottom - top;
  const sx = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const sy = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  let gx = sx * dx;
  let gy = sy * dy;
  if (keepRatio && width0 > 0 && height0 > 0) {
    if (sx !== 0 && sy !== 0) {
      const g = Math.abs(gx) / width0 >= Math.abs(gy) / height0 ? gx / width0 : gy / height0;
      gx = Math.round(g * width0);
      gy = Math.round(g * height0);
    } else if (sx !== 0) gy = Math.round((gx / width0) * height0);
    else if (sy !== 0) gx = Math.round((gy / height0) * width0);
  }
  const grow = (lo: number, hi: number, side: number, g: number, ratioAxis: boolean) => {
    const both = fromCenter || (ratioAxis && side === 0);
    if (side === 0 && !both) return [lo, hi];
    if (both) {
      const half = side === 0 ? g / 2 : g;
      return [lo - half, hi + half];
    }
    return side < 0 ? [lo - g, hi] : [lo, hi + g];
  };
  [left, right] = grow(left, right, sx, gx, keepRatio);
  [top, bottom] = grow(top, bottom, sy, gy, keepRatio);
  // Never under one pixel, and never turned inside out.
  if (right - left < 1) {
    if (sx < 0 && !fromCenter) left = right - 1;
    else right = left + 1;
  }
  if (bottom - top < 1) {
    if (sy < 0 && !fromCenter) top = bottom - 1;
    else bottom = top + 1;
  }
  const record = shape as unknown as Record<string, unknown>;
  const keep = (field: string, value: number) => (isExpression(record[field]) ? record[field] : value);
  if (shape.type === "ellipse") {
    return {
      ...shape,
      cx: keep("cx", (left + right) / 2),
      cy: keep("cy", (top + bottom) / 2),
      rx: keep("rx", (right - left) / 2),
      ry: keep("ry", (bottom - top) / 2),
    } as CanvasShape;
  }
  return {
    ...shape,
    x: keep("x", left),
    y: keep("y", top),
    w: keep("w", right - left),
    h: keep("h", bottom - top),
  } as CanvasShape;
}

/** *shape* moved by *(dx, dy)* content pixels (literal coordinates only). */
export const moveShape = (shape: CanvasShape, dx: number, dy: number) => shiftShape(shape, dx, dy);

/**
 * *shape* with *fields* set to *value* each (Unbind and set): a bound field
 * becomes the number it shows today.
 */
export function setFields(shape: CanvasShape, values: Readonly<Record<string, number | string>>): CanvasShape {
  return { ...shape, ...values } as CanvasShape;
}

// ── Layers ─────────────────────────────────────────────────────────────────────

/** *shapes* with the one at *from* moved to *to*; the moved shape's new index. */
export function moveLayer(shapes: readonly CanvasShape[], from: number, to: number) {
  const next = [...shapes];
  const clamped = Math.max(0, Math.min(next.length - 1, to));
  const [shape] = next.splice(from, 1);
  next.splice(clamped, 0, shape);
  return { shapes: next, index: clamped };
}

/** *shapes* with a copy of the one at *index* right above it (drawn after it); the copy's index. */
export function duplicateLayer(shapes: readonly CanvasShape[], index: number) {
  const next = [...shapes];
  const { name: _name, ...copy } = structuredClone(next[index]) as CanvasShape & { name?: string };
  next.splice(index + 1, 0, copy as CanvasShape);
  return { shapes: next, index: index + 1 };
}

/** *shapes* without the one at *index*; the shape that takes its place in the list (the next one down, or up), or null. */
export function deleteLayer(shapes: readonly CanvasShape[], index: number) {
  const next = shapes.filter((_, i) => i !== index);
  // The Layers list is top-first: the row after the deleted one is the shape drawn before it.
  const after = next.length === 0 ? null : index > 0 ? index - 1 : 0;
  return { shapes: next, index: after };
}

/** The longest shape name the hub keeps (`MAX_SHAPE_NAME`). */
export const MAX_NAME = 40;

/**
 * A typed name as the hub stores it: trimmed; empty means no name (null);
 * line breaks and control characters are refused (undefined).
 */
export function cleanName(raw: string): string | null | undefined {
  const text = raw.replace(/\t/g, " ").trim();
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text)) return undefined;
  if (text === "") return null;
  return text.slice(0, MAX_NAME);
}

/**
 * *shape* moved so its middle sits at the middle of content of *size* (a shape
 * added from "+ Add" lands in the canvas's centre). Text is measured as the
 * 5×7 face draws it (6 pixels a character); a kind with no position (a
 * gradient filling the content) stays as it is.
 */
export function centredShape(shape: CanvasShape, size: readonly [number, number]): CanvasShape {
  const values = literalValues(shape);
  let box = values ? shapeBox(shape.type, values, size) : null;
  if (!box && shape.type === "text" && typeof shape.x === "number" && typeof shape.y === "number") {
    const small = shape.font === "3x5";
    box = { x: shape.x, y: shape.y, w: Math.max(1, shape.text.length * (small ? 4 : 6) - 1), h: small ? 5 : 7 };
  }
  if (!box && shape.type === "polygon" && Array.isArray(shape.points)) {
    const xs = shape.points.map(([x]) => Number(x));
    const ys = shape.points.map(([, y]) => Number(y));
    box = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs) + 1,
      h: Math.max(...ys) - Math.min(...ys) + 1,
    };
  }
  if (!box || (shape.type === "gradient" && shape.x === undefined)) return shape;
  return shiftShape(
    shape,
    Math.round(size[0] / 2 - (box.x + box.w / 2)),
    Math.round(size[1] / 2 - (box.y + box.h / 2)),
  );
}
