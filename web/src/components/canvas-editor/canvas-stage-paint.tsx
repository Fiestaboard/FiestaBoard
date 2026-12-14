"use client";

// Painting on the canvas stage (canvas stage spec rev 3, C; Figma 07c 3.13,
// 4.15, 5.11): Brush, Eraser, Fill and Pick colour write the active canvas's
// `content.pixels` from the live board itself. A stroke is drawn at pointer
// rate in an overlay on the board and committed as one step of the page's
// canvases history when it ends; the overlay gives way to the hub's render
// once that render answers the canvases as they now are (M7).

import { Box, Text } from "@fiestaboard/ui";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";

import type { Canvas, StageShape } from "@/lib/api";
import type { Point } from "@/lib/canvas-draw";
import { decodePixels, MAX_PIXELS, type PixelColor, type PixelGrid } from "@/lib/canvas-editing";
import {
  brushPixels,
  type BrushSize,
  commitPaint,
  isPaintTool,
  paintGrid,
  paintSegment,
  type PaintTool,
  pickColor,
  type PickShape,
  strokeFill,
} from "@/lib/canvas-paint";
import { contentRectToPanel, type StageMap } from "@/lib/canvas-stage-shapes";

export interface PaintSettings {
  /** The brush's colour, `#rrggbb`. */
  color: string;
  size: BrushSize;
}

export type PaintChange = Partial<PaintSettings>;

/** The board's dark between LEDs, where an erased pixel shows until the hub's render. */
const OFF = "#161616";

interface Stroke {
  pointerId: number;
  /** The grid as this stroke has painted it so far. */
  grid: PixelGrid;
  last: Point;
  /** The colour it paints (`null`: the eraser). */
  color: PixelColor;
}

interface PaintMessage {
  kind: "tooManyColors" | "nothingToPick";
  n: number;
}

/** A shape's colour where Pick colour finds it: its fill, else its stroke, else a text's colour. */
function pickShapes(shapes: readonly StageShape[]): PickShape[] {
  const out: PickShape[] = [];
  for (const entry of shapes) {
    if (!entry.box || entry.skipped) continue;
    const v = entry.values as Record<string, unknown>;
    const color = [v.fill, v.stroke, v.color, v.from].find(
      (value): value is string => typeof value === "string" && value.startsWith("#"),
    );
    if (color) out.push({ box: entry.box, color: color.slice(0, 7).toLowerCase() });
  }
  return out;
}

const sameCell = (a: Point | null, b: Point | null) => !!a && !!b && a.x === b.x && a.y === b.y;

export interface StagePaintOptions {
  active: Canvas | null;
  canvases: Canvas[];
  map: StageMap | null;
  /** Painting is allowed here: not a source canvas or a mismatched size (M11), and the canvas is activated. */
  canPaint: boolean;
  tool: string;
  paint: PaintSettings;
  onPaintChange?: (change: PaintChange) => void;
  onToolChange: (tool: PaintTool) => void;
  onCanvasesChange: (next: Canvas[], options?: { key?: string; burstMs?: number }) => void;
  /** The hub's render answers the canvases as they are now: the overlay gives way to it. */
  geometryFresh: boolean;
  /** The active canvas's shapes with their boxes and values now (for Pick colour). */
  shapes: readonly StageShape[];
}

/** Stroke keys: each stroke, fill or keyboard run is one step of the canvases history. */
let paintSteps = 0;

export function useStagePaint({
  active,
  canvases,
  map,
  canPaint,
  tool,
  paint,
  onPaintChange,
  onToolChange,
  onCanvasesChange,
  geometryFresh,
  shapes,
}: StagePaintOptions) {
  const armed = isPaintTool(tool) && canPaint && !!active && !!map;
  const width = map ? Math.min(MAX_PIXELS, map.content[0]) : 0;
  const height = map ? Math.min(MAX_PIXELS, map.content[1]) : 0;
  const content = active?.content;
  const contentGrid = useMemo(
    () => (active && map ? decodePixels(content, width, height) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the content and its size, not the canvas's other fields
    [content, width, height, !!active, !!map],
  );

  // What the board's raster shows for the active canvas: the grid when the hub last
  // answered the canvases as they were (or as first seen). Painted pixels that differ
  // from it are drawn in the overlay until the hub's next answer takes their place.
  const [rendered, setRendered] = useState<{ id: string; grid: PixelGrid } | null>(null);
  if (active && contentGrid && (rendered?.id !== active.id || (geometryFresh && rendered.grid !== contentGrid))) {
    setRendered({ id: active.id, grid: contentGrid });
  }

  const [stroke, setStrokeState] = useState<Stroke | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const setStroke = (next: Stroke | null) => {
    strokeRef.current = next;
    setStrokeState(next);
  };
  // The last pixel painted (Shift+click draws from it; the keyboard cursor starts there).
  const lastPainted = useRef<Point | null>(null);
  // The last paint tool other than Pick colour: Pick goes back to it.
  const lastPaintTool = useRef<PaintTool>("brush");
  useEffect(() => {
    if (isPaintTool(tool) && tool !== "picker") lastPaintTool.current = tool;
  }, [tool]);
  const [message, setMessage] = useState<PaintMessage | null>(null);
  const [hover, setHover] = useState<Point | null>(null);
  const [loupe, setLoupe] = useState<{ at: Point; clientX: number; clientY: number } | null>(null);
  // The keyboard pixel cursor (5.11): shown by an arrow key; Space paints only once it shows.
  const [cursor, setCursor] = useState<Point | null>(null);
  const runRef = useRef<{ key: string; grid: PixelGrid; count: number } | null>(null);
  const [runDone, setRunDone] = useState<{ count: number; n: number } | null>(null);

  // A different canvas, or the tool put down: nothing of this one carries over.
  const activeId = active?.id ?? null;
  useEffect(() => {
    setCursor(null);
    setHover(null);
    lastPainted.current = null;
  }, [activeId]);
  useEffect(() => {
    if (!armed) {
      setCursor(null);
      setHover(null);
      setLoupe(null);
    }
  }, [armed]);

  const toolColor = (which: PaintTool): PixelColor => (which === "eraser" ? null : paint.color);

  /** Commit *grid* as the active canvas's pixels (one step per *key*); false when refused. */
  const commit = (grid: PixelGrid, key: string): boolean => {
    if (!active || !map || !contentGrid || grid === contentGrid) return true;
    const result = commitPaint(active, grid, [width, height]);
    if (!result.ok) {
      setMessage((m) => ({ kind: "tooManyColors", n: (m?.n ?? 0) + 1 }));
      return false;
    }
    setMessage(null);
    onCanvasesChange(
      canvases.map((c) => (c.id === active.id ? { ...c, content: result.content } : c)),
      { key },
    );
    return true;
  };

  /** Pick colour at *at*; true when it found one. */
  const pick = (at: Point, grid: PixelGrid): boolean => {
    const color = pickColor(grid, at, pickShapes(shapes));
    if (!color) {
      setMessage((m) => ({ kind: "nothingToPick", n: (m?.n ?? 0) + 1 }));
      return false;
    }
    setMessage(null);
    onPaintChange?.({ color });
    return true;
  };

  const inCanvas = (at: Point) => at.x >= 0 && at.y >= 0 && at.x < width && at.y < height;

  /**
   * A pointer went down at content pixel *at* with a paint tool armed. Returns
   * true when painting took it (the stage does nothing else with it).
   */
  const press = (
    pointerId: number,
    at: Point,
    {
      shift,
      alt,
      touch,
      clientX,
      clientY,
    }: { shift: boolean; alt: boolean; touch: boolean; clientX: number; clientY: number },
  ): boolean => {
    if (!armed || !contentGrid || !isPaintTool(tool) || !inCanvas(at)) return false;
    setHover(null);
    if (touch) setLoupe({ at, clientX, clientY });
    // Alt+click picks without changing tool; Pick colour picks, then goes back.
    if (alt || tool === "picker") {
      if (pick(at, contentGrid) && !alt) onToolChange(lastPaintTool.current);
      return true;
    }
    if (tool === "fill") {
      const grid = strokeFill(contentGrid, at, paint.color);
      // A fill is one step, committed on the press; the pointer that made it paints nothing more.
      setStroke({ pointerId, grid, last: at, color: paint.color });
      lastPainted.current = at;
      return true;
    }
    const color = toolColor(tool);
    const from = shift && lastPainted.current ? lastPainted.current : at;
    const grid = paintSegment(contentGrid, from, at, paint.size, color);
    setStroke({ pointerId, grid, last: at, color });
    return true;
  };

  const move = (pointerId: number, at: Point, client?: { clientX: number; clientY: number }): boolean => {
    const current = strokeRef.current;
    if (current && current.pointerId === pointerId) {
      if (client && loupe) setLoupe({ at, ...client });
      if (tool === "fill" || sameCell(at, current.last)) return true;
      setStroke({
        ...current,
        grid: paintSegment(current.grid, current.last, at, paint.size, current.color),
        last: at,
      });
      return true;
    }
    if (armed && !current) setHover(inCanvas(at) ? at : null);
    return false;
  };

  const end = (pointerId: number, cancelled: boolean): boolean => {
    const current = strokeRef.current;
    if (!current || current.pointerId !== pointerId) {
      if (loupe) setLoupe(null);
      return !!loupe;
    }
    setStroke(null);
    setLoupe(null);
    if (cancelled) return true;
    if (commit(current.grid, `stage-paint:${++paintSteps}`)) lastPainted.current = current.last;
    return true;
  };

  /** A second finger: the stroke becomes a pinch and leaves nothing (no pixels, no step). */
  const cancel = () => {
    if (strokeRef.current) setStroke(null);
    setLoupe(null);
  };

  const leave = () => setHover(null);

  // ── Keyboard (5.11) ──────────────────────────────────────────────────────
  const centre = (): Point =>
    lastPainted.current ?? { x: Math.floor((width - 1) / 2), y: Math.floor((height - 1) / 2) };
  /** Paint (or erase, fill, pick) at *at* from the keyboard; a held Space joins a run. */
  const keyApply = (at: Point, which: PaintTool, runKey?: string) => {
    if (!contentGrid) return;
    if (which === "picker") {
      if (pick(at, contentGrid)) onToolChange(lastPaintTool.current);
      return;
    }
    const run = runRef.current;
    const base = run && runKey && run.key === runKey ? run.grid : contentGrid;
    const grid =
      which === "fill"
        ? strokeFill(base, at, paint.color)
        : paintGrid(base, brushPixels(at, paint.size), toolColor(which));
    const key = runKey ?? `stage-paint:${++paintSteps}`;
    if (commit(grid, key)) {
      lastPainted.current = at;
      if (runKey) runRef.current = { key: runKey, grid, count: (run?.key === runKey ? run.count : 0) + 1 };
    }
  };

  /** A key on the stage with a paint tool armed; true when painting took it. */
  const keyDown = (e: { key: string; repeat?: boolean; preventDefault: () => void; stopPropagation: () => void }) => {
    if (!armed || !isPaintTool(tool)) return false;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
      return true;
    };
    if (e.key === "[" || e.key === "]") {
      const size = Math.max(1, Math.min(3, paint.size + (e.key === "]" ? 1 : -1))) as BrushSize;
      if (size !== paint.size) onPaintChange?.({ size });
      return handled();
    }
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const arrow = arrows[e.key];
    if (arrow) {
      const from = cursor ?? centre();
      const at = {
        x: Math.max(0, Math.min(width - 1, from.x + arrow[0])),
        y: Math.max(0, Math.min(height - 1, from.y + arrow[1])),
      };
      setCursor(at);
      // Space held: the run paints each pixel the cursor reaches (one step).
      if (runRef.current) keyApply(at, tool, runRef.current.key);
      return handled();
    }
    if (e.key === " " && cursor) {
      if (e.repeat) return handled();
      const runKey = tool === "picker" || tool === "fill" ? undefined : `stage-paint-run:${++paintSteps}`;
      if (runKey) runRef.current = { key: runKey, grid: contentGrid ?? [], count: 0 };
      keyApply(cursor, tool, runKey);
      return handled();
    }
    if ((e.key === "x" || e.key === "X") && cursor) {
      keyApply(cursor, "eraser");
      return handled();
    }
    if (e.key === "Escape" && cursor) {
      setCursor(null);
      return handled();
    }
    return false;
  };

  const keyUp = (e: { key: string }) => {
    if (e.key !== " " || !runRef.current) return;
    const count = runRef.current.count;
    runRef.current = null;
    if (count > 1) setRunDone((r) => ({ count, n: (r?.n ?? 0) + 1 }));
  };

  // ── What the stage shows ─────────────────────────────────────────────────
  const shown = stroke?.grid ?? contentGrid;
  const pending = useMemo(() => {
    const base = rendered && rendered.id === active?.id ? rendered.grid : null;
    if (!shown || !base) return [] as { x: number; y: number; color: PixelColor }[];
    const out: { x: number; y: number; color: PixelColor }[] = [];
    for (let y = 0; y < shown.length; y++)
      for (let x = 0; x < shown[y].length; x++)
        if (shown[y][x] !== base[y]?.[x]) out.push({ x, y, color: shown[y][x] });
    return out;
  }, [shown, rendered, active?.id]);

  const colorAtPixel = (at: Point | null) => (at && shown ? (shown[at.y]?.[at.x] ?? null) : null);
  const readoutAt = loupe?.at ?? hover ?? cursor;

  return {
    armed,
    press,
    move,
    end,
    cancel,
    leave,
    keyDown,
    keyUp,
    stroking: !!stroke,
    pending,
    grid: shown,
    hover,
    cursor,
    loupe,
    message,
    runDone,
    /** The pixel under the pointer, finger or keyboard cursor, and its colour. */
    readoutAt,
    readoutColor: colorAtPixel(readoutAt),
  };
}

export type StagePaint = ReturnType<typeof useStagePaint>;

/** One content pixel's place on the stage, in screen pixels relative to the board. */
export function pixelRect(map: StageMap, at: Point, zoom: number) {
  const r = contentRectToPanel(map, { x: at.x, y: at.y, w: 1, h: 1 });
  return { x: r.x * zoom, y: r.y * zoom, w: r.w * zoom, h: r.h * zoom };
}

/**
 * The stroke drawn locally (M7): each painted panel pixel as an LED dot, over
 * the board's raster, until the hub's render takes its place. An erased pixel
 * is drawn dark.
 */
export function PaintOverlay({
  map,
  zoom,
  pending,
  board,
}: {
  map: StageMap;
  zoom: number;
  pending: readonly { x: number; y: number; color: PixelColor }[];
  board: { width: number; height: number };
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx) return;
    canvas.width = board.width * zoom;
    canvas.height = board.height * zoom;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const dot = Math.max(1, zoom * 0.42);
    for (const p of pending) {
      const r = contentRectToPanel(map, { x: p.x, y: p.y, w: 1, h: 1 });
      for (let py = r.y; py < r.y + r.h; py++)
        for (let px = r.x; px < r.x + r.w; px++) {
          ctx.fillStyle = OFF;
          ctx.fillRect(px * zoom, py * zoom, zoom, zoom);
          if (!p.color) continue;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc((px + 0.5) * zoom, (py + 0.5) * zoom, dot, 0, Math.PI * 2);
          ctx.fill();
        }
    }
  }, [map, zoom, pending, board.width, board.height]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-slot="canvas-stage-paint-overlay"
      data-pending={pending.length}
      className="pointer-events-none absolute inset-0"
      style={{ width: board.width * zoom, height: board.height * zoom }}
    />
  );
}

/** The loupe's size (4.15) and how many content pixels it shows across. */
const LOUPE = 84;
const LOUPE_PIXELS = 7;
/** It keeps this far from the stage's edges. */
const LOUPE_MARGIN = 24;

/**
 * The loupe (4.15): an 84 px circle above the finger showing the touched pixel
 * and its neighbours, the touched one outlined, with its place beside it. It
 * flips below the finger near the top, and keeps 24 px from the edges.
 */
export function PaintLoupe({
  grid,
  at,
  x,
  y,
  bounds,
  label,
}: {
  grid: PixelGrid;
  at: Point;
  /** The finger, relative to the stage. */
  x: number;
  y: number;
  /** The stage's size. */
  bounds: { width: number; height: number };
  label: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cell = LOUPE / LOUPE_PIXELS;
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx) return;
    canvas.width = LOUPE;
    canvas.height = LOUPE;
    const half = Math.floor(LOUPE_PIXELS / 2);
    for (let dy = -half; dy <= half; dy++)
      for (let dx = -half; dx <= half; dx++) {
        const c = grid[at.y + dy]?.[at.x + dx];
        ctx.fillStyle = c === undefined ? "#000" : (c ?? ((at.x + dx + at.y + dy) % 2 ? "#2a2a2a" : "#3a3a3a"));
        ctx.fillRect((dx + half) * cell, (dy + half) * cell, cell, cell);
      }
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.strokeRect(half * cell + 1, half * cell + 1, cell - 2, cell - 2);
  }, [grid, at, cell]);
  const gap = 24;
  const flip = y - gap - LOUPE < LOUPE_MARGIN;
  const top = flip ? Math.min(bounds.height - LOUPE - LOUPE_MARGIN, y + gap) : y - gap - LOUPE;
  const left = Math.max(LOUPE_MARGIN, Math.min(bounds.width - LOUPE - LOUPE_MARGIN, x - LOUPE / 2));
  const style: CSSProperties = { left, top: Math.max(LOUPE_MARGIN, top), width: LOUPE, height: LOUPE };
  return (
    <Box
      data-slot="canvas-stage-loupe"
      data-pixel={`${at.x},${at.y}`}
      aria-hidden="true"
      className="pointer-events-none absolute z-30"
      style={style}
    >
      <canvas ref={ref} className="size-full rounded-full border-2 border-white shadow-lg" />
      <Text
        size="xs"
        className="absolute top-1/2 left-full ml-2 -translate-y-1/2 rounded-md bg-background/90 px-1.5 py-0.5 font-mono whitespace-nowrap shadow-sm"
      >
        {label}
      </Text>
    </Box>
  );
}
