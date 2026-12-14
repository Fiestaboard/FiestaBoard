"use client";

// The canvas stage (canvas stage spec rev 3, A1; Figma 07c 3.11, 3.14, 3.16,
// 4.11, 4.17, 4.19, 5.11): on the Canvases surface the live LED board is where
// a canvas is placed. The active canvas is bright with its chip and outline,
// the rest of the board is dimmed, and the page's other canvases show as
// dashed outlines. A canvas moves and resizes here in whole board cells; a
// top or left edge drag keeps its content where it is on the board (R4).
//
// Shapes are selected, moved and resized here (A2); Rectangle, Ellipse and
// Line draw by dragging and Text places words and variables where they will
// show (B). Painting is not on the stage yet (C): the pad stays where it was,
// reached from the panel or the phone's full-height sheet (R2).

import {
  Box,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ledGridLayout,
  Text,
  Toggle,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import {
  Brush,
  Circle,
  Eraser,
  Hand,
  Minus,
  MousePointer2,
  PaintBucket,
  Pipette,
  Plus,
  Redo2,
  Slash,
  Square,
  Type,
  Undo2,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { BoundPrompt } from "@/components/canvas-editor/canvas-bound-prompt";
import { shapeLabel } from "@/components/canvas-editor/canvas-layers-list";
import { type CanvasBoardLine, textCells } from "@/components/canvas-editor/canvas-placement";
import {
  type PaintChange,
  PaintLoupe,
  PaintOverlay,
  type PaintSettings,
  pixelRect,
  useStagePaint,
} from "@/components/canvas-editor/canvas-stage-paint";
import { useTranslations } from "@/i18n/translations";
import type { Canvas, CanvasArea, CanvasGeometry, CanvasShape, StageRect, StageShape } from "@/lib/api";
import { areaEdit } from "@/lib/canvas-area-edit";
import {
  DEFAULT_DRAW_COLORS,
  defaultDrawnShape,
  type DrawKind,
  drawnShape,
  pixelAt,
  type Point,
} from "@/lib/canvas-draw";
import {
  canvasPlacement,
  cellPitch,
  clampArea,
  MAX_PALETTE_COLORS,
  MAX_PIXELS,
  type PixelBoard,
} from "@/lib/canvas-editing";
import { isPaintTool, type PaintTool } from "@/lib/canvas-paint";
import {
  areaFromDrag,
  movesOrigin,
  type StageDragKind,
  type StageHandle,
  touchHandles,
} from "@/lib/canvas-stage-geometry";
import {
  boundFields,
  canMove,
  contentRectToPanel,
  CYCLE_MS,
  handleFields,
  hitShapes,
  literalValues,
  moveFields,
  moveShape,
  panelToContent,
  pickShape,
  resizeShape,
  shapeBox,
  type ShapeHandle,
  shapesEditable,
  SLOP_MOUSE,
  SLOP_TOUCH,
  stageMap,
  stageShapes,
  textCaret,
} from "@/lib/canvas-stage-shapes";
import { fitZoom, MAX_ZOOM, MIN_ZOOM, openingZoom, stepZoom } from "@/lib/canvas-stage-zoom";

/** Which canvas is active (bright, its tab marked), whether it is selected (handles), and whether the stage is dimmed for it. */
export interface StageState {
  activeId: string | null;
  selected: boolean;
  /** False after the last Esc: the stage shows the true board; the tab still marks the active canvas. */
  activated: boolean;
  /**
   * The active canvas's selected shape (A2): its `content.shapes` index. A
   * selected shape and a selected canvas are exclusive.
   */
  shapeIndex?: number | null;
}

export type StageTool = "select" | "pan" | DrawKind | "text" | PaintTool;

/** The tools that put something new on the active canvas (B): they need a canvas whose shapes can be edited. */
export const PLACING_TOOLS: readonly StageTool[] = ["rect", "ellipse", "line", "text"];
const isPlacing = (tool: StageTool): tool is DrawKind | "text" => PLACING_TOOLS.includes(tool);
/** A tool's letter (5.11): V, R, O, L, T, B, E, G, I, H. */
const TOOL_KEYS: Record<string, StageTool> = {
  v: "select",
  r: "rect",
  o: "ellipse",
  l: "line",
  t: "text",
  b: "brush",
  e: "eraser",
  g: "fill",
  i: "picker",
  h: "pan",
};
/** Tools that need a canvas whose own content can be edited (not a source or mismatched one, M11). */
const needsEditable = (tool: StageTool) => isPlacing(tool) || isPaintTool(tool);
/** The brush before the host says otherwise (tests; a host without a paint panel). */
const DEFAULT_PAINT: PaintSettings = { color: "#ff0000", size: 1 };

export interface StageChangeOptions {
  /** Changes with the same key are one undo step (a drag, a burst of arrow keys). */
  key?: string;
  burstMs?: number;
}

/** Screen pixels a touch must travel before it drags (spec "Touch rules"); a mouse needs less. */
const TOUCH_THRESHOLD = 8;
const MOUSE_THRESHOLD = 3;
/** Room around the board the stage can pan into, so a handle at the edge is reachable. */
const OVERPAN_TOUCH = 48;
const OVERPAN_DESKTOP = 24;
/** A drag held this close to the stage's edge scrolls it, by a step every tick. */
const EDGE_SCROLL = 24;
const AUTO_SCROLL_STEP = 12;
const AUTO_SCROLL_MS = 40;
/** The phone stage's top overlays (the pills, Undo / Redo): touch handles keep clear of them. */
const TOUCH_OVERLAY_INSET = 52;
/** Readouts are announced once they settle. */
const ANNOUNCE_MS = 400;
/** A burst of arrow keys is one undo step. */
const KEY_BURST_MS = 600;
/** The dim over the rest of the board while a canvas is active. */
const DIM = "rgba(0, 0, 0, 0.55)";
const DESKTOP_HANDLES: StageHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DragState {
  pointerId: number;
  kind: StageDragKind;
  id: string;
  /** Panel pixels where it started. */
  px: number;
  py: number;
  /** Client pixels where it started (the threshold is in screen pixels). */
  cx: number;
  cy: number;
  start: CanvasArea;
  area: CanvasArea;
  started: boolean;
  /** A press on the active canvas before it was selected: selecting and moving are one gesture. */
  selectOnStart?: boolean;
}

/** A tap or click that hasn't become a drag: what it lands on decides what it does on release. */
interface PressState {
  pointerId: number;
  cx: number;
  cy: number;
  px: number;
  py: number;
  /** The canvas under it, if any (the active one first). */
  hit: string | null;
}

/** A shape being moved or resized (A2): pointer, or a burst of keys. */
interface ShapeDragState {
  pointerId: number;
  index: number;
  kind: "move" | ShapeHandle;
  /** The shape as stored when it started. */
  start: CanvasShape;
  /** Its first drawn box when it started (content pixels). */
  startBox: StageRect | null;
  /** The content point where it started. */
  from: { x: number; y: number };
  cx: number;
  cy: number;
  /** Board screen point where it started (for a tap's cycling). */
  sx: number;
  sy: number;
  started: boolean;
  /** The shape as the drag has it now, the bound fields it would write, and its box. */
  next: CanvasShape;
  bound: string[];
  box: StageRect | null;
  selectOnStart: boolean;
  /** The shapes under it when it started, best first (a tap picks or cycles among them). */
  hits: ReturnType<typeof hitShapes>;
  /** Alt was held: a click cycles to the shape below at once (3.11). */
  alt: boolean;
}

/** A press with Rectangle, Ellipse, Line or Text armed, inside the active canvas (B). */
interface PlaceState {
  pointerId: number;
  kind: DrawKind | "text";
  /** Content pixels (fractional) where it was pressed, and where the pointer is now. */
  from: Point;
  to: Point;
  cx: number;
  cy: number;
  started: boolean;
  shift: boolean;
  /** The colour it will be drawn in (the kind's last this session). */
  color: string;
}

interface PanState {
  pointerId: number;
  cx: number;
  cy: number;
  left: number;
  top: number;
}

export interface CanvasStageProps {
  board: PixelBoard;
  canvases: Canvas[];
  state: StageState;
  onStateChange: (next: StageState) => void;
  /** Commit a change to the canvases (an area move or resize). */
  onCanvasesChange: (next: Canvas[], options?: StageChangeOptions) => void;
  /** The board drawn at *zoom* screen pixels per panel pixel, with no housing. */
  renderBoard: (zoom: number) => ReactNode;
  /** The page's lines as the board draws them: a click on their text says where text is edited. */
  templateLines: readonly CanvasBoardLine[];
  /** Switch to the Text surface. */
  onEditText: () => void;
  /** Touch layout: handles outside the box, a drag threshold, no toolbar (the phone's bar has the tools). */
  touch: boolean;
  tool: StageTool;
  onToolChange: (tool: StageTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** A size-mismatched canvas whose Match the canvas size is pending: its 1:1 result shows as a ghost. */
  matchGhostId?: string | null;
  /** Phone overlays on the stage: top-left (the board and canvas pills) and top-right (Undo / Redo). */
  overlayStart?: ReactNode;
  overlayEnd?: ReactNode;
  /** Shown over the stage when the page has no canvas. */
  emptyState?: ReactNode;
  /** Touch: the board's name, shown with the zoom in the stage's zoom pill. */
  boardName?: string;
  /** The stage's size before it is measured (tests; the first frame). */
  initialSize?: { width: number; height: number };
  /** The hub's geometry for each canvas (by id), from the editor's preview (A0). */
  geometry?: Readonly<Record<string, CanvasGeometry>>;
  /** The geometry answers the canvases as they are now (no edit since): shapes' boxes are the hub's. */
  geometryFresh?: boolean;
  /** A second click on a text shape within 300 ms: edit its text (the inspector's Text field). */
  onEditShapeText?: (index: number) => void;
  /** A drag or key that would change a bound value: the host asks (the Unbind prompt). */
  onBoundPrompt?: (prompt: BoundPrompt) => void;
  /** The prompt the host is asking: its result shows as a ghost. */
  boundPrompt?: BoundPrompt | null;
  /** Desktop: the Unbind prompt, shown on the stage beside the selection. */
  overlayPrompt?: ReactNode;
  /** Text armed: a click places an empty text there; the host focuses its Text field (B). */
  onPlaceText?: (canvasId: string, at: Point, color: string) => void;
  /** The text shape being typed (its index on the active canvas): the stage shows its caret and keeps it in view. */
  editingTextIndex?: number | null;
  /** A pointer went down on the stage (the host commits a text being typed first). */
  onStagePress?: () => void;
  /** B (3.16): shown on the active canvas while it is empty (no shapes, no pixels): its quick starts. */
  emptyCanvasStarts?: ReactNode;
  /** C: the brush's colour and size (the paint panel's or palette sheet's), and how to change them. */
  paint?: PaintSettings;
  onPaintChange?: (change: PaintChange) => void;
  className?: string;
  style?: CSSProperties;
}

/** The canvas under panel point *(px, py)*: the active one first, then the rest top-most first. */
function canvasAt(
  canvases: Canvas[],
  board: PixelBoard,
  activeId: string | null,
  px: number,
  py: number,
): string | null {
  const order = [
    ...canvases.filter((c) => c.id === activeId),
    ...[...canvases].reverse().filter((c) => c.id !== activeId),
  ];
  for (const canvas of order) {
    const placed = canvasPlacement(canvas, board);
    if (!placed) continue;
    const w = placed.width * placed.scale;
    const h = placed.height * placed.scale;
    if (px >= placed.x && px < placed.x + w && py >= placed.y && py < placed.y + h) return canvas.id;
  }
  return null;
}

/** The area's rect in panel pixels: the canvas's placed pixels (what the board draws). */
function canvasRect(canvas: Pick<Canvas, "area" | "bleed" | "scale">, board: PixelBoard): Rect | null {
  const placed = canvasPlacement(canvas, board);
  return placed ? { x: placed.x, y: placed.y, w: placed.width * placed.scale, h: placed.height * placed.scale } : null;
}

export function CanvasStage({
  board,
  canvases,
  state,
  onStateChange,
  onCanvasesChange,
  renderBoard,
  templateLines,
  onEditText,
  touch,
  tool,
  onToolChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  matchGhostId = null,
  overlayStart,
  overlayEnd,
  emptyState,
  boardName,
  initialSize,
  geometry,
  geometryFresh = true,
  onEditShapeText,
  onBoundPrompt,
  boundPrompt = null,
  overlayPrompt,
  onPlaceText,
  editingTextIndex = null,
  onStagePress,
  emptyCanvasStarts,
  paint = DEFAULT_PAINT,
  onPaintChange,
  className,
  style,
}: CanvasStageProps) {
  const t = useTranslations("canvasStage");
  const tShapes = useTranslations("canvasShapes");
  const tEditor = useTranslations("canvasEditor");
  const grid = useMemo(
    () => ledGridLayout({ width: board.width, height: board.height, font: board.font }),
    [board.width, board.height, board.font],
  );
  const pitch = cellPitch(board.font);
  const viewportRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const readoutId = useId();
  const [size, setSize] = useState<{ width: number; height: number } | null>(initialSize ?? null);
  // The zoom follows the rule (Fit, or the canvas below the working minimum) as
  // the stage's room changes, until the person zooms: then it stays where they put it.
  const [zoomMode, setZoomMode] = useState<{ kind: "rule" } | { kind: "fit" } | { kind: "fixed"; zoom: number }>({
    kind: "rule",
  });
  const setZoom = (zoom: number) => setZoomMode({ kind: "fixed", zoom });
  const [scroll, setScroll] = useState({ left: 0, top: 0 });
  const [drag, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const setDrag = (next: DragState | null) => {
    dragRef.current = next;
    setDragState(next);
  };
  // Where a drag is held near the stage's edge: the stage scrolls that way (auto-inset).
  const autoScrollRef = useRef<{ dx: number; dy: number; x: number; y: number }>({ dx: 0, dy: 0, x: 0, y: 0 });
  const pressRef = useRef<PressState | null>(null);
  const panRef = useRef<PanState | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; zoom: number; mx: number; my: number } | null>(null);
  const [hint, setHint] = useState<{ x: number; y: number } | null>(null);
  const [announced, setAnnounced] = useState("");
  const dragSeq = useRef(0);
  const [centerOn, setCenterOn] = useState<{ id: string; n: number } | null>(null);

  const active = canvases.find((c) => c.id === state.activeId) ?? null;
  const overpan = touch ? OVERPAN_TOUCH : OVERPAN_DESKTOP;
  const touchTopInset = overlayStart || overlayEnd ? TOUCH_OVERLAY_INSET : 0;
  const fit = size ? fitZoom(size, board) : 4;
  // The rule picks its zoom when the stage's room or the active canvas changes,
  // never while that canvas is moved or resized (FABLE-2706 must-fix 3): a
  // resize mustn't zoom the board out from under the finger.
  const ruleZoom = useMemo(
    () =>
      size
        ? openingZoom({ stage: size, board, canvas: active ? canvasRect(active, board) : null, pitch, touch })
        : { zoom: fit, on: "board" as const },
    // Not on the stage's height either: the phone's sheet going from 172 to 120 must not
    // re-run the rule (FABLE-2706 re-review). Its width changes with the layout settling
    // or a rotation, which is when the opening zoom is still to be found.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the canvas's id and the stage's width only
    [size?.width, !!size, board, pitch.pitchX, pitch.pitchY, touch, active?.id, canvases.length],
  );
  const z = zoomMode.kind === "fixed" ? zoomMode.zoom : zoomMode.kind === "fit" ? fit : ruleZoom.zoom;
  const zRef = useRef(z);
  useEffect(() => {
    zRef.current = z;
  });

  // ── Shapes on the active canvas (A2) ──────────────────────────────────────
  // Not on a source canvas or a mismatched size (spec M11), and only while it's activated.
  const editableShapes = !!active && state.activated && shapesEditable(active, board);
  const activeGeometry = active ? (geometry?.[active.id] ?? null) : null;
  const map = active ? stageMap(active, board, activeGeometry) : null;
  const storedShapes = useMemo(() => active?.content?.shapes ?? [], [active]);
  // A whole-pixel move of text or a polygon shifts the hub's box by as much: until the
  // hub answers for the edit, the stage shifts the old box (no port for those kinds).
  const [pendingMoves, setPendingMoves] = useState<ReadonlyMap<number, { dx: number; dy: number }>>(new Map());
  if (geometryFresh && pendingMoves.size > 0) setPendingMoves(new Map());
  const shapes = useMemo<StageShape[]>(() => {
    if (!active || !editableShapes) return [];
    const live = stageShapes(active, null);
    if (!activeGeometry || activeGeometry.content_from === null) return live;
    const answered = stageShapes(active, activeGeometry);
    if (geometryFresh) return answered;
    // Shapes added, removed or reordered since: what the hub said is about other shapes.
    if (new Set(answered.map((entry) => entry.index)).size !== storedShapes.length) return live;
    return answered.map((entry) => {
      const stored = storedShapes[entry.index];
      if (stored?.hidden) return { ...entry, box: null, skipped: { reason: "hidden", field: null, message: null } };
      const own = live[entry.index];
      if (entry.instance === null && own?.box && literalValues(stored))
        return { ...entry, box: own.box, skipped: null };
      const off = pendingMoves.get(entry.index);
      return off && entry.box
        ? { ...entry, box: { ...entry.box, x: entry.box.x + off.dx, y: entry.box.y + off.dy } }
        : entry;
    });
  }, [active, editableShapes, activeGeometry, geometryFresh, storedShapes, pendingMoves]);
  const shapeIndex =
    editableShapes && state.shapeIndex != null && state.shapeIndex < storedShapes.length ? state.shapeIndex : null;
  const [shapeDrag, setShapeDragState] = useState<ShapeDragState | null>(null);
  const shapeDragRef = useRef<ShapeDragState | null>(null);
  const setShapeDrag = (next: ShapeDragState | null) => {
    shapeDragRef.current = next;
    setShapeDragState(next);
  };
  const lastTapRef = useRef<{ sx: number; sy: number; at: number; index: number } | null>(null);
  // ── Placing (B): Rectangle, Ellipse, Line drag; Text places ──────────────
  // Not on a source canvas or a mismatched size (M11): the tools are disabled with the reason.
  const canPlace = !!active && shapesEditable(active, board);
  const placeBlocked: "none" | "source" | "mismatch" | null = !active
    ? "none"
    : canPlace
      ? null
      : active.source?.trim()
        ? "source"
        : "mismatch";
  const [place, setPlaceState] = useState<PlaceState | null>(null);
  const placeRef = useRef<PlaceState | null>(null);
  const setPlace = (next: PlaceState | null) => {
    placeRef.current = next;
    setPlaceState(next);
  };
  // A tool armed on a canvas that can't take shapes (another one made active) goes back to Select.
  useEffect(() => {
    if (needsEditable(tool) && !canPlace) onToolChange("select");
  }, [tool, canPlace, onToolChange]);
  // The last colour used for each kind this session: what the selected shape of that kind wears.
  const lastColors = useRef<Partial<Record<DrawKind | "text", string>>>({});
  const selectedForColor = state.shapeIndex != null ? storedShapes[state.shapeIndex] : undefined;
  useEffect(() => {
    const shape = selectedForColor as unknown as Record<string, unknown> | undefined;
    if (!shape) return;
    const kind = shape.type === "circle" ? "ellipse" : (shape.type as string);
    const color = kind === "line" ? shape.stroke : kind === "text" ? shape.color : shape.fill;
    if ((kind === "rect" || kind === "ellipse" || kind === "line" || kind === "text") && typeof color === "string")
      if (!color.includes("{{")) lastColors.current[kind] = color;
  }, [selectedForColor]);
  const colorFor = (kind: DrawKind | "text") => lastColors.current[kind] ?? DEFAULT_DRAW_COLORS[kind];
  // Level 1's walk (5.11): null is the canvas itself, a number one of its shapes;
  // undefined before the first arrow (which lands on the canvas).
  const [walk, setWalk] = useState<number | null | undefined>(undefined);
  // ── Painting (C): Brush, Eraser, Fill, Pick colour on the active canvas ───
  const frameRef = useRef<HTMLDivElement>(null);
  const painter = useStagePaint({
    active,
    canvases,
    map,
    canPaint: canPlace,
    tool,
    paint,
    onPaintChange,
    onToolChange,
    onCanvasesChange,
    geometryFresh,
    shapes,
  });
  // A paint tool armed: the canvas's and the shape's handles go, so a touch near an edge
  // paints instead of catching a handle (their 44 px targets reach over the canvas).
  const paintArmed = painter.armed;
  useEffect(() => {
    if (!paintArmed || (!state.selected && state.shapeIndex == null)) return;
    onStateChange({ ...state, selected: false, shapeIndex: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the tool is armed
  }, [paintArmed]);
  // Space held on the stage: a drag pans (never paints), and the key never scrolls the page.
  const spaceRef = useRef(false);
  // The keyboard pixel cursor stays in view: the stage scrolls to it (never zooms).
  const cursorPixel = painter.cursor;
  useEffect(() => {
    const viewport = viewportRef.current;
    const layer = layerRef.current;
    if (!cursorPixel || !map || !viewport || !layer) return;
    const r = pixelRect(map, cursorPixel, zRef.current);
    const v = viewport.getBoundingClientRect();
    const l = layer.getBoundingClientRect();
    const margin = 24;
    const left = l.left + r.x;
    const top = l.top + r.y;
    if (left < v.left + margin) viewport.scrollLeft -= v.left + margin - left;
    else if (left + r.w > v.right - margin) viewport.scrollLeft += left + r.w - (v.right - margin);
    if (top < v.top + margin) viewport.scrollTop -= v.top + margin - top;
    else if (top + r.h > v.bottom - margin) viewport.scrollTop += top + r.h - (v.bottom - margin);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the cursor moves
  }, [cursorPixel?.x, cursorPixel?.y]);
  /** A client point relative to the stage's frame (where the loupe is placed). */
  const framePoint = (clientX: number, clientY: number) => {
    const rect = frameRef.current?.getBoundingClientRect();
    return { clientX: clientX - (rect?.left ?? 0), clientY: clientY - (rect?.top ?? 0) };
  };

  /** The bound fields of *shape* replaced by their values today (the hub's), so a drag can work from them. */
  const withResolved = (index: number, shape: CanvasShape, fields: readonly string[]): CanvasShape => {
    const values = shapes.find((entry) => entry.index === index && entry.values)?.values ?? {};
    const out = { ...(shape as unknown as Record<string, unknown>) };
    for (const field of fields) if (typeof values[field] === "number") out[field] = values[field];
    return out as unknown as CanvasShape;
  };
  /** What a move or resize by *(dx, dy)* content pixels writes, and the bound fields that needs. */
  const shapeCandidate = (
    index: number,
    start: CanvasShape,
    kind: "move" | ShapeHandle,
    dx: number,
    dy: number,
    mods: { keepRatio?: boolean; fromCenter?: boolean } = {},
  ): { next: CanvasShape; bound: string[] } => {
    if (kind === "move") {
      const fields = moveFields(start);
      const bound = [
        ...(dx !== 0 ? boundFields(start, fields.x) : []),
        ...(dy !== 0 ? boundFields(start, fields.y) : []),
      ];
      return { next: moveShape(bound.length ? withResolved(index, start, bound) : start, dx, dy), bound };
    }
    const bound = boundFields(start, handleFields(start)[kind] ?? []);
    return { next: resizeShape(bound.length ? withResolved(index, start, bound) : start, kind, dx, dy, mods), bound };
  };
  /** The box *next* paints: worked out here for a literal shape a handle resizes, else the start box moved. */
  const boxOf = (next: CanvasShape, startBox: StageRect | null, dx: number, dy: number): StageRect | null => {
    const values = literalValues(next);
    if (values && map && next.type !== "text" && next.type !== "polygon")
      return shapeBox(next.type, values, map.content);
    return startBox ? { ...startBox, x: startBox.x + dx, y: startBox.y + dy } : null;
  };
  /** Replace shape *index* of the active canvas. */
  const commitShape = (index: number, next: CanvasShape, options: StageChangeOptions) => {
    if (!active) return;
    const content = active.content ?? {};
    const nextShapes = (content.shapes ?? []).map((shape, i) => (i === index ? next : shape));
    onCanvasesChange(
      canvases.map((c) => (c.id === active.id ? { ...c, content: { ...content, shapes: nextShapes } } : c)),
      options,
    );
  };
  const selectShape = (index: number | null) => {
    if (!active) return;
    setItemAnnouncement(null);
    if (index !== null) setWalk(index);
    onStateChange({ activeId: active.id, selected: false, activated: true, shapeIndex: index });
  };
  const kindLabel = (type: CanvasShape["type"]) => tEditor(`shapeTypes.${type}`);
  /**
   * Put *shape* on top of the active canvas's shapes as one step, select it and
   * go back to Select (spec "Tools and modes"); the stage says where it landed.
   */
  const addPlaced = (shape: CanvasShape) => {
    if (!active) return;
    const content = active.content ?? {};
    const index = (content.shapes ?? []).length;
    dragSeq.current += 1;
    onCanvasesChange(
      canvases.map((c) =>
        c.id === active.id ? { ...c, content: { ...content, shapes: [...(content.shapes ?? []), shape] } } : c,
      ),
      { key: `stage-draw:${dragSeq.current}` },
    );
    selectShape(index);
    onToolChange("select");
    const box = map ? shapeBox(shape.type, shape as unknown as Record<string, number | string>, map.content) : null;
    if (box)
      setItemAnnouncement((p) => ({
        text: t("added", { kind: kindLabel(shape.type), x: box.x, y: box.y, w: box.w, h: box.h }),
        n: (p?.n ?? 0) + 1,
      }));
    viewportRef.current?.focus({ preventScroll: true });
  };
  /** Place what the armed tool places at content pixel *at* (a click, or Enter at the keyboard cursor). */
  const placeAt = (kind: DrawKind | "text", at: Point) => {
    if (!active) return;
    if (kind === "text") {
      onPlaceText?.(active.id, at, colorFor("text"));
      return;
    }
    addPlaced(defaultDrawnShape(kind, at, colorFor(kind)));
  };
  /** The keyboard cursor: the selected shape's top-left, else the canvas's middle (content pixels). */
  const keyboardCursor = (): Point => {
    const box = shapeIndex !== null ? shapes.find((e) => e.index === shapeIndex && e.box)?.box : null;
    if (box) return { x: box.x, y: box.y };
    const content = map?.content ?? [0, 0];
    return { x: Math.floor(content[0] / 2), y: Math.floor(content[1] / 2) };
  };

  /** Finish a shape change: commit it, or ask first when it writes a bound value. */
  const finishShape = (
    index: number,
    start: CanvasShape,
    next: CanvasShape,
    bound: string[],
    options: StageChangeOptions,
  ) => {
    if (!active) return;
    if (bound.length > 0) {
      const values = shapes.find((entry) => entry.index === index && entry.values)?.values ?? {};
      const record = start as unknown as Record<string, unknown>;
      onBoundPrompt?.({
        canvasId: active.id,
        index,
        fields: bound,
        next,
        formulas: Object.fromEntries(
          bound.map((field) => [
            field,
            {
              expression: String(record[field]),
              now: typeof values[field] === "number" ? (values[field] as number) : null,
            },
          ]),
        ),
      });
      return;
    }
    if (next === start) return;
    commitShape(index, next, options);
  };

  // The stage's room: the viewport's box.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry?.contentRect.width ?? 0);
      const height = Math.floor(entry?.contentRect.height ?? 0);
      if (width > 0 && height > 0)
        setSize((s) => (s && s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The opening zoom: the rule, centred on the canvas when the rule zooms to it.
  const openOn = useCallback((canvas: Canvas | null) => {
    setZoomMode({ kind: "rule" });
    if (canvas) setCenterOn((p) => ({ id: canvas.id, n: (p?.n ?? 0) + 1 }));
  }, []);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !size) return;
    opened.current = true;
    if (ruleZoom.on === "canvas") openOn(active);
  }, [size, active, openOn, ruleZoom.on]);
  // A canvas just added opens selected at the zoom rule.
  const count = useRef(canvases.length);
  useEffect(() => {
    if (canvases.length > count.current && active) openOn(active);
    count.current = canvases.length;
  }, [canvases.length, active, openOn]);

  // Centre a canvas in the viewport (after a zoom to it).
  useLayoutEffect(() => {
    if (!centerOn) return;
    const viewport = viewportRef.current;
    const canvas = canvases.find((c) => c.id === centerOn.id);
    const rect = canvas && canvasRect(canvas, board);
    if (!viewport || !rect || !size) return;
    viewport.scrollLeft = Math.max(0, overpan + (rect.x + rect.w / 2) * z - size.width / 2);
    viewport.scrollTop = Math.max(0, overpan + (rect.y + rect.h / 2) * z - size.height / 2);
    // jsdom has no layout; scroll events don't fire there.
    setScroll({ left: viewport.scrollLeft, top: viewport.scrollTop });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a centring request and a zoom change only
  }, [centerOn, z]);

  // Ctrl/⌘+scroll zooms by whole steps (a non-passive listener: React's wheel is passive).
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      setZoom(stepZoom(zRef.current, e.deltaY < 0 ? 1 : -1));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  // Auto-scroll while a drag is held at the stage's edge.
  const dragging = !!drag?.started;
  useEffect(() => {
    if (!dragging) return;
    const timer = setInterval(() => {
      const { dx, dy, x, y } = autoScrollRef.current;
      const viewport = viewportRef.current;
      if (!viewport || (dx === 0 && dy === 0)) return;
      viewport.scrollLeft += dx * AUTO_SCROLL_STEP;
      viewport.scrollTop += dy * AUTO_SCROLL_STEP;
      updateDrag(x, y);
    }, AUTO_SCROLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs while a drag is held
  }, [dragging]);

  const setState = (patch: Partial<StageState>) => onStateChange({ ...state, ...patch });
  const activate = (id: string) => onStateChange({ activeId: id, selected: false, activated: true, shapeIndex: null });
  const select = () => {
    if (!active) return;
    setItemAnnouncement(null);
    onStateChange({ activeId: active.id, selected: true, activated: true, shapeIndex: null });
    // The zoom holds: nothing but the person, Fit or another active canvas moves it
    // (A2; a missed click on a shape selects the canvas and must not jump the board).
    setZoom(z);
  };

  const commitArea = (canvas: Canvas, area: CanvasArea, keepOnBoard: boolean, options: StageChangeOptions) => {
    const same =
      area.row === canvas.area.row &&
      area.col === canvas.area.col &&
      area.rows === canvas.area.rows &&
      area.cols === canvas.area.cols;
    if (same) return;
    const { canvas: next } = areaEdit(canvas, area, board, keepOnBoard ? "keep-on-board" : "move-with-canvas");
    onCanvasesChange(
      canvases.map((c) => (c.id === canvas.id ? next : c)),
      options,
    );
  };

  /** Panel pixel under a client point. */
  const panelPoint = (clientX: number, clientY: number) => {
    const rect = layerRef.current?.getBoundingClientRect();
    return { px: (clientX - (rect?.left ?? 0)) / z, py: (clientY - (rect?.top ?? 0)) / z };
  };

  // ── Readout ───────────────────────────────────────────────────────────────
  // The shape a draw would place, drawn at pointer rate on the client (M7).
  const drawing =
    place?.started && place.kind !== "text"
      ? drawnShape(place.kind, place.from, place.to, { shift: place.shift }, place.color)
      : null;
  const drawingBox =
    drawing && map ? shapeBox(drawing.type, drawing as unknown as Record<string, number | string>, map.content) : null;
  const shown = drag?.started ? drag : null;
  const shapeShown = shapeDrag?.started ? shapeDrag : null;
  const shapeBoxNow = shapeShown
    ? shapeShown.box
    : shapeIndex !== null
      ? (shapes.find((entry) => entry.index === shapeIndex && entry.box)?.box ?? null)
      : null;
  const paintAt = painter.armed ? painter.readoutAt : null;
  const paintColor = painter.readoutColor;
  const readout = useMemo(() => {
    // Painting: "x 105 y 6 · #ef5350" for the pixel under the pointer, finger or cursor (3.13).
    if (paintAt) return t("paintReadout", { x: paintAt.x, y: paintAt.y, color: paintColor ?? t("paintTransparent") });
    // A draw: "Rectangle · x 4 y 2 · 12 × 6".
    if (drawing && drawingBox)
      return `${tEditor(`shapeTypes.${drawing.type}`)} · ${tShapes("readout", { x: drawingBox.x, y: drawingBox.y, w: drawingBox.w, h: drawingBox.h })}`;
    // A shape: "x 2 y 44 · 100 × 8 (was 116 × 8)".
    if (shapeBoxNow) {
      let text = tShapes("readout", { x: shapeBoxNow.x, y: shapeBoxNow.y, w: shapeBoxNow.w, h: shapeBoxNow.h });
      const was = shapeShown?.startBox;
      if (was && (was.w !== shapeBoxNow.w || was.h !== shapeBoxNow.h))
        text += ` ${tShapes("wasSize", { w: was.w, h: was.h })}`;
      else if (was && (was.x !== shapeBoxNow.x || was.y !== shapeBoxNow.y))
        text += ` ${tShapes("wasAt", { x: was.x, y: was.y })}`;
      return text;
    }
    const canvas = shown ? canvases.find((c) => c.id === shown.id) : state.selected ? active : null;
    if (!canvas) return "";
    const area = clampArea(shown?.area ?? canvas.area, grid.rows, grid.cols) ?? canvas.area;
    const parts = [t("readout", { row: area.row, col: area.col, rows: area.rows, cols: area.cols })];
    if (shown) {
      const was: string[] = [];
      if (area.row !== shown.start.row) was.push(t("wasRow", { n: shown.start.row }));
      if (area.col !== shown.start.col) was.push(t("wasCol", { n: shown.start.col }));
      if (area.rows !== shown.start.rows) was.push(t("wasRows", { n: shown.start.rows }));
      if (area.cols !== shown.start.cols) was.push(t("wasCols", { n: shown.start.cols }));
      if (was.length) parts[0] += ` ${t("was", { list: was.join(", ") })}`;
      if (movesOrigin(shown.kind)) {
        const edit = areaEdit(canvas, area, board, "keep-on-board");
        if (edit.cut > 0) parts.push(t("cuts", { count: edit.cut }));
        if (edit.inexact) {
          const before = canvasPlacement(canvas, board);
          const after = canvasPlacement({ ...canvas, area }, board);
          const scale = canvas.scale ?? 1;
          const off =
            before && after
              ? Math.max(
                  Math.abs(edit.shift.dx * scale - (before.x - after.x)),
                  Math.abs(edit.shift.dy * scale - (before.y - after.y)),
                )
              : 1;
          parts.push(t("movedBy", { count: off }));
        }
      }
    }
    if ((canvas.scale ?? 1) > 1) parts.push(t("scaleNote", { scale: canvas.scale ?? 1 }));
    return parts.join(" · ");
  }, [
    shown,
    canvases,
    state.selected,
    active,
    grid.rows,
    grid.cols,
    board,
    t,
    shapeBoxNow,
    shapeShown,
    tShapes,
    tEditor,
    drawing,
    drawingBox,
    paintAt,
    paintColor,
  ]);

  const [itemAnnouncement, setItemAnnouncement] = useState<{ text: string; n: number } | null>(null);
  // The keyboard pixel cursor's place and colour, and a Space run's count, are spoken (5.11).
  const cursorX = painter.cursor?.x;
  const cursorY = painter.cursor?.y;
  useEffect(() => {
    if (cursorX === undefined || cursorY === undefined) return;
    const color = painter.grid?.[cursorY]?.[cursorX] ?? null;
    setItemAnnouncement((p) => ({
      text: t("paintCursor", { x: cursorX, y: cursorY, color: color ?? t("paintTransparent") }),
      n: (p?.n ?? 0) + 1,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- spoken when the cursor moves
  }, [cursorX, cursorY]);
  const runDone = painter.runDone;
  useEffect(() => {
    if (!runDone) return;
    setItemAnnouncement((p) => ({ text: t("paintRun", { count: runDone.count }), n: (p?.n ?? 0) + 1 }));
  }, [runDone, t]);
  // Whichever changed last is spoken: a walk's item, or the readout after it (an item
  // announced once never masks the readouts that follow, A1 nit 19).
  const spoken = useRef<{ readout: string; item: typeof itemAnnouncement }>({ readout: "", item: null });
  useEffect(() => {
    const itemChanged = itemAnnouncement !== spoken.current.item;
    spoken.current = { readout, item: itemAnnouncement };
    const text = itemChanged && itemAnnouncement ? itemAnnouncement.text : readout || itemAnnouncement?.text || "";
    if (!text) return;
    const timer = setTimeout(() => setAnnounced(text), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [readout, itemAnnouncement]);

  const itemLabel = (canvas: Canvas) => {
    const area = clampArea(canvas.area, grid.rows, grid.cols) ?? canvas.area;
    return t("item", { id: canvas.id, row: area.row, col: area.col, rows: area.rows, cols: area.cols });
  };
  /** "Progress track, rectangle, x 2, y 44, 116 by 8, 2 of 5", and hidden / bound / outside / repeats. */
  const shapeItemLabel = (index: number, position: number, count: number) => {
    const shape = storedShapes[index];
    const entries = shapes.filter((entry) => entry.index === index);
    const box = entries.find((entry) => entry.box)?.box;
    const parts = [
      shapeLabel(storedShapes, index, tShapes, tEditor),
      tEditor(`shapeTypes.${shape.type}`).toLowerCase(),
      ...(box ? [tShapes("position", { x: box.x, y: box.y, w: box.w, h: box.h })] : []),
      tShapes("ofCount", { n: position, count }),
    ];
    if (shape.hidden) parts.push(tShapes("itemHidden"));
    const bound = Object.entries(shape).filter(
      ([field, value]) => field !== "foreach" && typeof value === "string" && value.includes("{{"),
    );
    for (const [field] of bound) parts.push(tShapes("itemBound", { field: tEditor(`fields.${field}`).toLowerCase() }));
    if (entries.some((entry) => entry.clipped)) parts.push(tShapes("itemOutside"));
    if (shape.foreach) parts.push(tShapes("itemRepeats", { count: entries.filter((entry) => !entry.skipped).length }));
    return parts.join(", ");
  };

  // ── Pointer ───────────────────────────────────────────────────────────────
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    setHint(null);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Two fingers: pinch to zoom and pan; nothing a single finger began goes on.
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        zoom: z,
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
      };
      pressRef.current = null;
      setDrag(null);
      setShapeDrag(null);
      // A pinch during a draw cancels it (no shape, no step); a stroke too (no pixels, no step).
      setPlace(null);
      painter.cancel();
      return;
    }
    // A text being typed is committed before anything else happens on the stage.
    onStagePress?.();
    // A chip is its own button: its click switches canvas. Its pointer still counts for a pinch.
    const chipHit = (e.target as HTMLElement).closest<HTMLElement>("[data-stage-chip]");
    // With a tool that draws or paints, the active canvas's own chip doesn't take the press:
    // it sits over the canvas's top-left pixels (B; C).
    const throughChip = !!chipHit && needsEditable(tool) && chipHit.dataset.stageChip === active?.id;
    if (!throughChip && (e.target as HTMLElement).closest("[data-stage-chip], [data-stage-hint]")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const viewport = viewportRef.current;
    if ((tool === "pan" || spaceRef.current) && viewport) {
      panRef.current = {
        pointerId: e.pointerId,
        cx: e.clientX,
        cy: e.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
      };
      return;
    }
    const { px, py } = panelPoint(e.clientX, e.clientY);
    const handle = (e.target as HTMLElement).closest<HTMLElement>("[data-stage-handle]")?.dataset.stageHandle as
      StageHandle | undefined;
    const hit = canvasAt(canvases, board, state.activated ? state.activeId : null, px, py);
    // A2: a selected shape's handle; or a shape on the active canvas (unless the canvas
    // itself is selected and this presses its body or a handle: that moves the canvas).
    const shapeHandle = (e.target as HTMLElement).closest<HTMLElement>("[data-shape-handle]")?.dataset.shapeHandle as
      ShapeHandle | undefined;
    const sx = px * z;
    const sy = py * z;
    // C: with a paint tool armed, a press inside the active canvas paints there (a tap paints
    // one pixel: no threshold); a press outside it does what it always did.
    if (painter.armed && map && active && hit === active.id) {
      if (!state.activated) onStateChange({ ...state, activated: true });
      const taken = painter.press(e.pointerId, pixelAt(map, px, py), {
        shift: e.shiftKey,
        alt: e.altKey,
        touch: e.pointerType !== "mouse",
        ...framePoint(e.clientX, e.clientY),
      });
      if (taken) return;
    }
    // B: with a placing tool armed, a press inside the active canvas starts a shape (or
    // places text); a press outside it does what it always did (A1 / A2).
    if (isPlacing(tool) && active && map && canPlace && hit === active.id) {
      if (!state.activated) onStateChange({ ...state, activated: true });
      const at = panelToContent(map, px, py);
      setPlace({
        pointerId: e.pointerId,
        kind: tool,
        from: at,
        to: at,
        cx: e.clientX,
        cy: e.clientY,
        started: false,
        shift: e.shiftKey,
        color: colorFor(tool),
      });
      return;
    }
    if (active && map && editableShapes && !(state.selected && (handle || hit === active.id))) {
      const touchPointer = e.pointerType !== "mouse";
      const hits = shapeHandle ? [] : hitShapes(shapes, map, sx, sy, { zoom: z, touch: touchPointer });
      const index =
        shapeHandle && shapeIndex !== null
          ? shapeIndex
          : hits.some((h) => h.index === shapeIndex)
            ? shapeIndex
            : (hits[0]?.index ?? null);
      if (index !== null) {
        const start = storedShapes[index];
        const kind: "move" | ShapeHandle = shapeHandle ?? "move";
        const startBox = shapes.find((entry) => entry.index === index && entry.box)?.box ?? null;
        setShapeDrag({
          pointerId: e.pointerId,
          index,
          kind,
          start,
          startBox,
          from: map ? panelToContent(map, px, py) : { x: 0, y: 0 },
          cx: e.clientX,
          cy: e.clientY,
          sx,
          sy,
          started: false,
          next: start,
          bound: [],
          box: startBox,
          selectOnStart: index !== shapeIndex,
          hits,
          alt: e.altKey,
        });
        return;
      }
    }
    // A press on the selected canvas (or a handle) drags it; a press on the active canvas
    // before it's selected selects it and, if it moves, drags it in the same gesture.
    const onActive =
      !!active && state.activated && (state.selected ? !!handle || hit === active.id : hit === active.id);
    if (active && onActive) {
      setDrag({
        pointerId: e.pointerId,
        kind: (state.selected && handle) || "move",
        id: active.id,
        px,
        py,
        cx: e.clientX,
        cy: e.clientY,
        start: active.area,
        area: active.area,
        started: false,
        selectOnStart: !state.selected,
      });
      return;
    }
    pressRef.current = { pointerId: e.pointerId, cx: e.clientX, cy: e.clientY, px, py, hit };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pinch = pinchRef.current;
    const viewport = viewportRef.current;
    if (pinch && pointersRef.current.size === 2 && viewport) {
      const [a, b] = [...pointersRef.current.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      viewport.scrollLeft -= mx - pinch.mx;
      viewport.scrollTop -= my - pinch.my;
      pinch.mx = mx;
      pinch.my = my;
      const ratio = Math.hypot(a.x - b.x, a.y - b.y) / (pinch.distance || 1);
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(pinch.zoom * ratio)));
      if (next !== z) setZoom(next);
      return;
    }
    const pan = panRef.current;
    if (pan && pan.pointerId === e.pointerId && viewport) {
      viewport.scrollLeft = pan.left - (e.clientX - pan.cx);
      viewport.scrollTop = pan.top - (e.clientY - pan.cy);
      return;
    }
    if (map && (painter.stroking || painter.armed)) {
      const { px, py } = panelPoint(e.clientX, e.clientY);
      if (painter.move(e.pointerId, pixelAt(map, px, py), framePoint(e.clientX, e.clientY))) return;
    }
    const placing = placeRef.current;
    if (placing && placing.pointerId === e.pointerId && map) {
      if (placing.kind === "text") return;
      const moved = Math.hypot(e.clientX - placing.cx, e.clientY - placing.cy);
      if (!placing.started && moved < (e.pointerType === "mouse" ? MOUSE_THRESHOLD : TOUCH_THRESHOLD)) return;
      const { px, py } = panelPoint(e.clientX, e.clientY);
      setPlace({ ...placing, started: true, to: panelToContent(map, px, py), shift: e.shiftKey });
      return;
    }
    const shapeCurrent = shapeDragRef.current;
    if (shapeCurrent && shapeCurrent.pointerId === e.pointerId && map) {
      const moved = Math.hypot(e.clientX - shapeCurrent.cx, e.clientY - shapeCurrent.cy);
      if (!shapeCurrent.started && moved < (e.pointerType === "mouse" ? MOUSE_THRESHOLD : TOUCH_THRESHOLD)) return;
      if (shapeCurrent.kind === "move" && !canMove(shapeCurrent.start)) return;
      if (!shapeCurrent.started && shapeCurrent.selectOnStart) selectShape(shapeCurrent.index);
      const { px, py } = panelPoint(e.clientX, e.clientY);
      const at = panelToContent(map, px, py);
      const dx = Math.round(at.x - shapeCurrent.from.x);
      const dy = Math.round(at.y - shapeCurrent.from.y);
      const { next, bound } = shapeCandidate(shapeCurrent.index, shapeCurrent.start, shapeCurrent.kind, dx, dy, {
        keepRatio: e.shiftKey,
        fromCenter: e.altKey,
      });
      setShapeDrag({
        ...shapeCurrent,
        started: true,
        next,
        bound,
        box: boxOf(next, shapeCurrent.startBox, dx, dy),
      });
      return;
    }
    const current = dragRef.current;
    if (!current || current.pointerId !== e.pointerId) return;
    const travelled = Math.hypot(e.clientX - current.cx, e.clientY - current.cy);
    const threshold = e.pointerType === "mouse" ? MOUSE_THRESHOLD : TOUCH_THRESHOLD;
    if (!current.started && travelled < threshold) return;
    if (!current.started) {
      setItemAnnouncement(null);
      if (current.selectOnStart && active) onStateChange({ activeId: active.id, selected: true, activated: true });
    }
    updateDrag(e.clientX, e.clientY);
    // Held within 24 px of the stage's edge: the stage scrolls that way.
    const box = viewportRef.current?.getBoundingClientRect();
    if (box && box.width > 0) {
      const edge = (at: number, lo: number, hi: number) => (at < lo + EDGE_SCROLL ? -1 : at > hi - EDGE_SCROLL ? 1 : 0);
      autoScrollRef.current = {
        dx: edge(e.clientX, box.left, box.right),
        dy: edge(e.clientY, box.top, box.bottom),
        x: e.clientX,
        y: e.clientY,
      };
    }
  };
  /** The drag's area for a pointer at a client point. */
  const updateDrag = (clientX: number, clientY: number) => {
    const current = dragRef.current;
    if (!current) return;
    const { px, py } = panelPoint(clientX, clientY);
    const dCols = Math.round((px - current.px) / pitch.pitchX);
    const dRows = Math.round((py - current.py) / pitch.pitchY);
    const area = areaFromDrag(current.start, current.kind, dRows, dCols, grid);
    setDrag({ ...current, area, started: true });
  };

  const endPointer = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    pointersRef.current.delete(e.pointerId);
    if (pinchRef.current) {
      if (pointersRef.current.size < 2) pinchRef.current = null;
      return;
    }
    if (panRef.current?.pointerId === e.pointerId) {
      panRef.current = null;
      return;
    }
    autoScrollRef.current = { dx: 0, dy: 0, x: 0, y: 0 };
    if (painter.end(e.pointerId, cancelled)) return;
    const placing = placeRef.current;
    if (placing && placing.pointerId === e.pointerId) {
      setPlace(null);
      if (cancelled || !active) return;
      if (placing.kind === "text" || !placing.started) {
        placeAt(placing.kind, { x: Math.floor(placing.from.x), y: Math.floor(placing.from.y) });
        return;
      }
      addPlaced(drawnShape(placing.kind, placing.from, placing.to, { shift: placing.shift }, placing.color));
      return;
    }
    const shapeCurrent = shapeDragRef.current;
    if (shapeCurrent && shapeCurrent.pointerId === e.pointerId) {
      setShapeDrag(null);
      if (cancelled) return;
      if (shapeCurrent.started) {
        dragSeq.current += 1;
        const { index, start, next, bound, kind } = shapeCurrent;
        // Text and polygons keep the hub's box, moved, until it answers for the edit.
        if (kind === "move" && bound.length === 0 && (start.type === "text" || start.type === "polygon")) {
          const delta = { dx: 0, dy: 0 };
          const startBox = shapeCurrent.startBox;
          if (startBox && shapeCurrent.box) {
            delta.dx = shapeCurrent.box.x - startBox.x;
            delta.dy = shapeCurrent.box.y - startBox.y;
          }
          setPendingMoves((moves) => {
            const was = moves.get(index) ?? { dx: 0, dy: 0 };
            return new Map(moves).set(index, { dx: was.dx + delta.dx, dy: was.dy + delta.dy });
          });
        }
        finishShape(index, start, next, bound, { key: `stage-shape:${dragSeq.current}` });
        return;
      }
      // A tap: select the best shape; the same spot again after 300 ms, the next one down;
      // a text shape tapped again sooner, edit its text.
      const now = Date.now();
      const last = lastTapRef.current;
      const slop = e.pointerType === "mouse" ? SLOP_MOUSE : SLOP_TOUCH;
      const near = !!last && Math.hypot(shapeCurrent.sx - last.sx, shapeCurrent.sy - last.sy) <= slop;
      const quick = near && now - (last?.at ?? 0) < CYCLE_MS;
      if (quick && last && last.index === shapeIndex && storedShapes[last.index]?.type === "text") {
        onEditShapeText?.(last.index);
        lastTapRef.current = null;
        return;
      }
      const index = shapeCurrent.hits.length
        ? pickShape(shapeCurrent.hits, shapeIndex, (near && !quick) || shapeCurrent.alt)
        : shapeCurrent.index;
      lastTapRef.current = { sx: shapeCurrent.sx, sy: shapeCurrent.sy, at: now, index: index ?? shapeCurrent.index };
      selectShape(index);
      return;
    }
    const current = dragRef.current;
    if (current && current.pointerId === e.pointerId) {
      const canvas = canvases.find((c) => c.id === current.id);
      if (!cancelled && current.started && canvas) {
        dragSeq.current += 1;
        commitArea(canvas, current.area, movesOrigin(current.kind), { key: `stage-drag:${dragSeq.current}` });
      } else if (!cancelled && !current.started && current.selectOnStart) {
        // A tap on the active canvas: select it.
        setDrag(null);
        select();
        return;
      } else if (!cancelled && !current.started && editableShapes && map) {
        // A tap on the selected canvas's body: a shape there is what's meant (A2).
        const { px, py } = panelPoint(e.clientX, e.clientY);
        const hits = hitShapes(shapes, map, px * z, py * z, { zoom: z, touch: e.pointerType !== "mouse" });
        if (hits.length) {
          setDrag(null);
          selectShape(hits[0].index);
          return;
        }
      }
      setDrag(null);
      return;
    }
    const press = pressRef.current;
    pressRef.current = null;
    if (!press || press.pointerId !== e.pointerId || cancelled) return;
    const travelled = Math.hypot(e.clientX - press.cx, e.clientY - press.cy);
    if (travelled >= (e.pointerType === "mouse" ? MOUSE_THRESHOLD : TOUCH_THRESHOLD)) return;
    // Desktop: a click inside another canvas's outline makes it active (touch uses its chip).
    if (press.hit && (!touch || !state.activated)) {
      activate(press.hit);
      return;
    }
    if (state.selected) setState({ selected: false });
    // A click on the page's text: it is edited in Text.
    const col = Math.floor((press.px - grid.originX) / pitch.pitchX);
    const row = Math.floor((press.py - grid.originY) / pitch.pitchY);
    const cells = textCells(templateLines, grid.rows, grid.cols);
    if (!press.hit && cells[row]?.[col]) setHint({ x: press.px * z, y: press.py * z });
  };

  // ── Keyboard (5.11, as far as A1 reaches) ─────────────────────────────────
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey) return; // Ctrl/⌘ + − 0 stay the browser's; Ctrl+Z is the host's.
    if (e.key === " ") spaceRef.current = true;
    // A paint tool armed: [ ] size, arrows move the pixel cursor, Space paints, X erases (5.11).
    if (!e.altKey && painter.keyDown(e)) return;
    const key = e.key;
    // Space is the stage's (Space+drag pans): the focused stage never pages down.
    if (key === " ") {
      e.preventDefault();
      return;
    }
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (key === "Escape") {
      handled();
      setHint(null);
      if (place) setPlace(null);
      else if (needsEditable(tool)) onToolChange("select");
      else if (shapeDrag) setShapeDrag(null);
      else if (drag) setDrag(null);
      else if (shapeIndex !== null) {
        // Back to level 1, the walk on the shape that was selected.
        setWalk(shapeIndex);
        setState({ shapeIndex: null });
      } else if (state.selected) setState({ selected: false });
      else if (state.activated) setState({ activated: false });
      return;
    }
    if (key === "+" || key === "=") return (handled(), setZoom(stepZoom(z, 1)));
    if (key === "-" || key === "_") return (handled(), setZoom(stepZoom(z, -1)));
    if (key === "0") return (handled(), setZoomMode({ kind: "fit" }));
    const letter = !e.altKey && key.length === 1 ? TOOL_KEYS[key.toLowerCase()] : undefined;
    if (letter) {
      handled();
      if (!needsEditable(letter) || canPlace) onToolChange(letter);
      return;
    }
    // A placing tool armed: Enter places at the keyboard cursor, then the shape is selected.
    if (key === "Enter" && isPlacing(tool) && canPlace) {
      handled();
      placeAt(tool, keyboardCursor());
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const arrow = arrows[key];
    if (arrow && shapeIndex !== null && active) {
      // Level 2, a shape: arrows move it a content pixel (Shift: 10), Alt+arrows resize it
      // from its bottom-right; a burst of keys is one step; a bound axis asks first.
      handled();
      setItemAnnouncement(null);
      const [dRows, dCols] = arrow;
      const by = e.shiftKey ? 10 : 1;
      const start = storedShapes[shapeIndex];
      const kind: "move" | ShapeHandle = e.altKey ? (dCols !== 0 ? "e" : "s") : "move";
      if (kind !== "move" && !handleFields(start)[kind]) return;
      if (kind === "move" && !canMove(start)) return;
      const { next, bound } = shapeCandidate(shapeIndex, start, kind, dCols * by, dRows * by);
      finishShape(shapeIndex, start, next, bound, {
        key: `stage-shape-keys:${active.id}:${shapeIndex}`,
        burstMs: KEY_BURST_MS,
      });
      return;
    }
    if (arrow && !state.selected) {
      // Level 1: walk the items: the canvas itself, then its shapes in layer order (top first).
      handled();
      if (key === "ArrowLeft" || key === "ArrowRight") return;
      const canvas = active ?? canvases[0];
      if (!canvas) return;
      if (!state.activated || state.activeId !== canvas.id) activate(canvas.id);
      const items: (number | null)[] = [
        null,
        ...(canvas === active && editableShapes ? storedShapes.map((_, i) => storedShapes.length - 1 - i) : []),
      ];
      const walking = walk !== undefined && state.activated && state.activeId === canvas.id;
      const at = Math.max(0, items.indexOf(walk ?? null));
      const next = walking ? items[Math.max(0, Math.min(items.length - 1, at + arrow[0]))] : null;
      setWalk(next);
      setItemAnnouncement((p) => ({
        text: next === null ? itemLabel(canvas) : shapeItemLabel(next, items.indexOf(next), items.length - 1),
        n: (p?.n ?? 0) + 1,
      }));
      return;
    }
    if (key === "Enter" && !state.selected && active && shapeIndex === null) {
      handled();
      setItemAnnouncement(null);
      if (walk != null && editableShapes && walk < storedShapes.length) selectShape(walk);
      else select();
      return;
    }
    if (arrow && state.selected && active) {
      handled();
      setItemAnnouncement(null);
      const [dRows, dCols] = arrow;
      const area = e.altKey
        ? areaFromDrag(active.area, dRows !== 0 ? "s" : "e", dRows, dCols, grid)
        : areaFromDrag(active.area, "move", dRows, dCols, grid);
      commitArea(active, area, false, { key: `stage-keys:${active.id}`, burstMs: KEY_BURST_MS });
    }
  };

  // ── Drawing ───────────────────────────────────────────────────────────────
  const boardW = board.width * z;
  const boardH = board.height * z;
  const scaled = (r: Rect): Rect => ({ x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z });
  const activeArea = drag?.started && active && drag.id === active.id ? drag.area : active?.area;
  const activeRect =
    active && activeArea
      ? canvasRect({ ...active, area: activeArea }, board)
      : active
        ? canvasRect(active, board)
        : null;
  const dimmed = state.activated && !!activeRect;
  const showGrid = !!active && state.activated && (state.selected || !!drag?.started);
  const ghost = drag?.started && active ? canvasRect(active, board) : null;
  const viewportSize = size ?? { width: boardW, height: boardH };
  // Where the board's top-left sits in the viewport (centred when it is smaller
  // than the stage, over-panned by `overpan` when it is bigger), after scrolling.
  const [boardOffset, setBoardOffset] = useState({ x: overpan, y: overpan });
  useLayoutEffect(() => {
    const viewport = viewportRef.current?.getBoundingClientRect();
    const board = layerRef.current?.getBoundingClientRect();
    if (!viewport || !board || viewport.width === 0) return;
    const next = { x: Math.round(board.left - viewport.left), y: Math.round(board.top - viewport.top) };
    setBoardOffset((current) => (current.x === next.x && current.y === next.y ? current : next));
  }, [z, scroll, size, boardW, boardH]);

  const handles =
    active && state.selected && state.activated && activeRect
      ? touch
        ? touchHandles(
            {
              x: activeRect.x * z + boardOffset.x,
              y: activeRect.y * z + boardOffset.y,
              w: activeRect.w * z,
              h: activeRect.h * z,
            },
            // The stage's top overlays (pills, Undo / Redo) are an edge too.
            {
              left: 0,
              top: touchTopInset,
              width: viewportSize.width,
              height: viewportSize.height - touchTopInset,
            },
          )
        : null
      : null;

  // ── Shapes: the selection's outlines, ghost and handles (A2) ──────────────
  const shapeScreen = (box: StageRect): Rect => scaled(contentRectToPanel(map!, box));
  const contentPitchOnScreen = map ? map.scale * (map.fit.width / map.content[0]) * z : z;
  const pointScreen = (x: number, y: number) => ({
    x: (map!.x0 + (map!.fit.x + (Math.floor(x) + 0.5) * (map!.fit.width / map!.content[0])) * map!.scale) * z,
    y: (map!.y0 + (map!.fit.y + (Math.floor(y) + 0.5) * (map!.fit.height / map!.content[1])) * map!.scale) * z,
  });
  const promptNext =
    boundPrompt && active && boundPrompt.canvasId === active.id && boundPrompt.index === shapeIndex
      ? boundPrompt.next
      : null;
  const selectedEntries = shapeIndex === null || !map ? [] : shapes.filter((e) => e.index === shapeIndex && e.box);
  const primaryBox = selectedEntries[0]?.box ?? null;
  const liveShapeBox = shapeShown?.box ?? (promptNext ? boxOf(promptNext, primaryBox, 0, 0) : null);
  const currentShapeBox = liveShapeBox ?? primaryBox;
  const storedSelected = shapeIndex !== null ? storedShapes[shapeIndex] : null;
  const shapeNow = shapeShown?.next ?? promptNext ?? storedSelected;
  const selectedFields = storedSelected ? handleFields(storedSelected) : {};
  const badge = (fields: readonly string[] | undefined) =>
    !!storedSelected && !!fields && boundFields(storedSelected, fields).length > 0;
  /** Where each of the selected shape's handles sits (board screen pixels), and its kind. */
  const shapeHandles: {
    handle: ShapeHandle;
    x: number;
    y: number;
    bound: boolean;
    placement?: "outside" | "inside";
  }[] = (() => {
    if (!map || !storedSelected || !shapeNow || !currentShapeBox || shapeDrag?.started) return [];
    const names = Object.keys(selectedFields) as ShapeHandle[];
    if (names.length === 0) return [];
    if (storedSelected.type === "line") {
      const values =
        selectedEntries[0] && !literalValues(shapeNow)
          ? (selectedEntries[0].values ?? {})
          : (shapeNow as unknown as Record<string, unknown>);
      const at = (x: unknown, y: unknown) => pointScreen(Number(x), Number(y));
      const a = at(values.x1, values.y1);
      const b = at(values.x2, values.y2);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      // The body wins: on touch a line under 44 px has no handles (4.12), and a longer
      // one has them beyond its ends, so a 44 px target never covers its middle (M3).
      // On desktop a short line's handles also step out past its ends.
      const room = touch ? 44 : 24;
      if (touch && length < room) return [];
      const out = touch ? 22 : length < room ? 8 : 0;
      const ux = length ? (b.x - a.x) / length : 1;
      const uy = length ? (b.y - a.y) / length : 0;
      return [
        { handle: "p1" as const, x: a.x - ux * out, y: a.y - uy * out, bound: badge(selectedFields.p1) },
        { handle: "p2" as const, x: b.x + ux * out, y: b.y + uy * out, bound: badge(selectedFields.p2) },
      ];
    }
    const r = shapeScreen(currentShapeBox);
    if (touch) {
      // 4.12: a shape under 44 px both ways has no handles; it's a 44 px target, moved by its body.
      if (r.w < 44 && r.h < 44) return [];
      return touchHandles(
        { x: r.x + boardOffset.x, y: r.y + boardOffset.y, w: r.w, h: r.h },
        { left: 0, top: touchTopInset, width: viewportSize.width, height: viewportSize.height - touchTopInset },
      )
        .filter((h) => h.placement !== "tab" && names.includes(h.edge))
        .map((h) => ({
          handle: h.edge,
          x: h.x - boardOffset.x,
          y: h.y - boardOffset.y,
          bound: badge(selectedFields[h.edge]),
          placement: h.placement === "inside" ? ("inside" as const) : ("outside" as const),
        }));
    }
    // A small shape's handles step out of its box, so the body stays free to drag and to
    // click again for the shape below (FABLE-2708 must-fix 5).
    const ox = r.w < 24 ? 8 : 0;
    const oy = r.h < 24 ? 8 : 0;
    return names.map((edge) => ({
      handle: edge,
      x: edge.includes("w") ? r.x - ox : edge.includes("e") ? r.x + r.w + ox : r.x + r.w / 2,
      y: edge.includes("n") ? r.y - oy : edge.includes("s") ? r.y + r.h + oy : r.y + r.h / 2,
      bound: badge(selectedFields[edge]),
    }));
  })();
  // B: the caret of the text being typed, after its last glyph (the resolved text when it has
  // variables: until the hub answers a keystroke, the board keeps its last render).
  const caretBox = (() => {
    if (editingTextIndex === null || !map || !active) return null;
    const stored = storedShapes[editingTextIndex];
    if (!stored || stored.type !== "text") return null;
    const values = literalValues(stored);
    if (values) return textCaret(values);
    const resolved = shapes.find((entry) => entry.index === editingTextIndex && entry.values)?.values;
    if (!resolved || typeof stored.x !== "number" || typeof stored.y !== "number") return null;
    return textCaret({
      x: stored.x,
      y: stored.y,
      font: stored.font,
      align: stored.align,
      text: typeof resolved.text === "string" ? resolved.text : "",
    } as Record<string, number | string | undefined>);
  })();
  const caretScreen = caretBox && map ? shapeScreen(caretBox) : null;
  // Typing keeps the caret's line in view: the stage scrolls, its zoom stays (lesson 2).
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!caretScreen || !viewport || !size) return;
    const margin = 12;
    // The phone stage's pills (zoom, canvas, Undo, Redo) cover its top: the line stays under them (FABLE-2711 must-fix 2).
    const top = touchTopInset + margin;
    const x = boardOffset.x + caretScreen.x;
    const y = boardOffset.y + caretScreen.y;
    let dx = 0;
    let dy = 0;
    if (x < margin) dx = x - margin;
    else if (x + caretScreen.w > size.width - margin) dx = x + caretScreen.w - (size.width - margin);
    if (y < top) dy = y - top;
    else if (y + caretScreen.h > size.height - margin) dy = y + caretScreen.h - (size.height - margin);
    if (dx === 0 && dy === 0) return;
    viewport.scrollLeft += dx;
    viewport.scrollTop += dy;
    setScroll({ left: viewport.scrollLeft, top: viewport.scrollTop });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the caret or the room moves
  }, [caretScreen?.x, caretScreen?.y, size?.width, size?.height, boardOffset.x, boardOffset.y, touchTopInset]);
  const walkBox =
    shapeIndex === null && walk != null && editableShapes && map
      ? (shapes.find((e) => e.index === walk && e.box)?.box ?? null)
      : null;
  const drawGhost =
    drawing && drawingBox && map ? (
      drawing.type === "line" ? (
        (() => {
          const a = pointScreen(Number(drawing.x1), Number(drawing.y1));
          const b = pointScreen(Number(drawing.x2), Number(drawing.y2));
          return (
            <svg
              aria-hidden="true"
              data-slot="canvas-stage-draw-ghost"
              data-kind="line"
              className="absolute top-0 left-0 overflow-visible"
              width={1}
              height={1}
            >
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className="stroke-primary"
                strokeWidth={Math.max(2, contentPitchOnScreen)}
                strokeLinecap="square"
              />
            </svg>
          );
        })()
      ) : (
        <Box
          aria-hidden="true"
          data-slot="canvas-stage-draw-ghost"
          data-kind={drawing.type}
          className={cn("absolute border-2 border-primary bg-primary/25", drawing.type !== "rect" && "rounded-[50%]")}
          style={(({ x, y, w, h }) => ({ left: x, top: y, width: w, height: h }))(shapeScreen(drawingBox))}
        />
      )
    ) : null;
  const shapeOverlay = map ? (
    <>
      {drawGhost}
      {caretScreen && (
        <Box
          aria-hidden="true"
          data-slot="canvas-stage-caret"
          className="absolute bg-primary"
          style={{
            left: caretScreen.x,
            top: caretScreen.y,
            width: Math.max(2, Math.round(caretScreen.w / 2)),
            height: caretScreen.h,
          }}
        />
      )}
      {walkBox && (
        <Box
          aria-hidden="true"
          data-slot="canvas-stage-walk"
          className="absolute border-2 border-dashed border-white/90"
          style={(({ x, y, w, h }) => ({ left: x - 1, top: y - 1, width: w + 2, height: h + 2 }))(shapeScreen(walkBox))}
        />
      )}
      {(shapeShown || promptNext) && primaryBox && (
        <Box
          aria-hidden="true"
          data-slot="canvas-stage-shape-ghost"
          className="absolute border border-dashed border-white/60"
          style={(({ x, y, w, h }) => ({ left: x, top: y, width: w, height: h }))(shapeScreen(primaryBox))}
        />
      )}
      {/* Every drawn copy of the selected shape (a foreach repeats it) is outlined. */}
      {!liveShapeBox &&
        selectedEntries.map((entry, i) => {
          const r = shapeScreen(entry.box!);
          return (
            <Box
              key={`${entry.index}-${entry.instance ?? 0}-${i}`}
              aria-hidden="true"
              data-slot="canvas-stage-shape-outline"
              data-shape-index={entry.index}
              className={cn("absolute border-primary", i === 0 ? "border-2" : "border border-dashed")}
              style={{ left: r.x - 1, top: r.y - 1, width: r.w + 2, height: r.h + 2 }}
            />
          );
        })}
      {liveShapeBox && (
        <Box
          aria-hidden="true"
          data-slot="canvas-stage-shape-outline"
          data-shape-index={shapeIndex ?? undefined}
          className="absolute border-2 border-primary"
          style={(({ x, y, w, h }) => ({ left: x - 1, top: y - 1, width: w + 2, height: h + 2 }))(
            shapeScreen(liveShapeBox),
          )}
        />
      )}
      {shapeHandles.map((h) => (
        <Box
          key={h.handle}
          data-shape-handle={h.handle}
          data-placement={h.placement}
          data-bound={h.bound ? "" : undefined}
          aria-hidden="true"
          className={cn(
            "pointer-events-auto absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center",
            touch
              ? "size-11"
              : "size-2.5 border border-primary bg-background before:absolute before:-inset-1 before:content-['']",
          )}
          style={{
            left: h.x,
            top: h.y,
            cursor: touch
              ? undefined
              : h.handle.length <= 2 && h.handle !== "p1" && h.handle !== "p2"
                ? `${h.handle}-resize`
                : "move",
          }}
        >
          {touch && <Box className="size-4 rounded-full border-2 border-primary bg-background" />}
          {h.bound && (
            <Text
              as="span"
              data-slot="canvas-stage-bound-badge"
              className="pointer-events-none absolute -top-4 left-2 rounded bg-primary px-1 font-serif text-[10px] leading-4 italic text-primary-foreground"
            >
              ƒ
            </Text>
          )}
        </Box>
      ))}
    </>
  ) : null;

  const chip = (canvas: Canvas, rect: Rect, isActive: boolean) => {
    const r = scaled(rect);
    const insideTop = r.y < 24;
    return (
      <Button
        key={`chip-${canvas.id}`}
        type="button"
        size="sm"
        tabIndex={-1}
        data-stage-chip={canvas.id}
        aria-pressed={isActive && state.activated}
        aria-label={t("chipLabel", { id: canvas.id })}
        onClick={() => {
          // The active canvas's own chip selects it; it never deselects (FABLE-2706 nit 6).
          if (isActive && state.activated) {
            if (!state.selected) select();
          } else activate(canvas.id);
        }}
        className={cn(
          "absolute h-6 rounded-md px-2 font-mono text-[11px] leading-none",
          // With a placing or paint tool armed the active canvas's chip lets presses through: a draw,
          // a text or a stroke near its top-left corner lands on the canvas, not on the chip (B; C).
          isActive && needsEditable(tool) ? "pointer-events-none" : "pointer-events-auto",
          // C: painting near the top-left of a canvas at the board's top edge, the chip inside it
          // fades so the pixels under it show.
          isActive && insideTop && painter.armed && "opacity-40",
          // A finger's 44 px target around a small chip.
          "pointer-coarse:h-11 pointer-coarse:bg-transparent pointer-coarse:px-1 pointer-coarse:shadow-none",
          isActive ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-background/80 text-foreground",
        )}
        style={{ left: r.x, top: insideTop ? r.y + 2 : r.y - 26 }}
      >
        <Text
          as="span"
          className={cn(
            "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
            "pointer-fine:contents",
            isActive ? "pointer-coarse:bg-primary" : "pointer-coarse:bg-background/80",
          )}
        >
          {canvas.id}
        </Text>
      </Button>
    );
  };

  const mismatch = (canvas: Canvas, rect: Rect) => {
    const size = canvas.content?.size;
    const placed = canvasPlacement(canvas, board);
    if (!size || !placed || (size[0] === placed.width && size[1] === placed.height)) return null;
    const f = Math.min(placed.width / size[0], placed.height / size[1]);
    const w = size[0] * f * placed.scale;
    const h = size[1] * f * placed.scale;
    const fitted = scaled({ x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h });
    const ghostRect =
      matchGhostId === canvas.id
        ? scaled({
            x: rect.x,
            y: rect.y,
            w: Math.min(size[0], placed.width) * placed.scale,
            h: Math.min(size[1], placed.height) * placed.scale,
          })
        : null;
    return (
      <>
        <Box
          data-slot="canvas-stage-fitted"
          className="absolute border border-dashed border-white/80"
          style={{ left: fitted.x, top: fitted.y, width: fitted.w, height: fitted.h }}
        />
        {ghostRect && (
          <Box
            data-slot="canvas-stage-match-ghost"
            className="absolute border-2 border-dashed border-primary bg-primary/15"
            style={{ left: ghostRect.x, top: ghostRect.y, width: ghostRect.w, height: ghostRect.h }}
          >
            <Text size="xs" className="m-1 w-fit rounded bg-background/90 px-1">
              {t("matchGhost", {
                width: Math.min(size[0], placed.width),
                height: Math.min(size[1], placed.height),
              })}
            </Text>
          </Box>
        )}
      </>
    );
  };

  return (
    <Box
      data-slot="canvas-stage"
      data-zoom={z}
      data-activated={state.activated ? "" : undefined}
      data-selected={state.selected ? "" : undefined}
      // No transitions anywhere in the stage: the app's reduced-motion rule turns every size
      // change into a 0.01 ms transition that lands a frame late, so centring after a zoom ran
      // against the old zoom's extents (the browser clamped the scroll to 0, 0) and the stage's
      // own height settled after it was first measured (FABLE-2707).
      className={cn("flex min-h-0 flex-col transition-none [&_*]:transition-none", className)}
      style={style}
    >
      {!touch && (
        <TooltipProvider skipDelayDuration={0}>
          <Box
            role="toolbar"
            aria-label={t("toolbarLabel")}
            data-slot="canvas-stage-toolbar"
            className="flex flex-wrap items-center gap-1 pb-2"
            // Tool letters work with focus on the toolbar too (5.11), never in a field.
            onKeyDown={(e) => {
              if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
              const letter = TOOL_KEYS[e.key.toLowerCase()];
              if (!letter || (needsEditable(letter) && !canPlace)) return;
              e.preventDefault();
              onToolChange(letter);
            }}
          >
            {(
              [
                ["select", <MousePointer2 key="i" aria-hidden="true" />, t("toolSelect"), "V"],
                ["rect", <Square key="i" aria-hidden="true" />, t("toolRect"), "R"],
                ["ellipse", <Circle key="i" aria-hidden="true" />, t("toolEllipse"), "O"],
                ["line", <Slash key="i" aria-hidden="true" />, t("toolLine"), "L"],
                ["text", <Type key="i" aria-hidden="true" />, t("toolText"), "T"],
                ["brush", <Brush key="i" aria-hidden="true" />, t("toolBrush"), "B"],
                ["eraser", <Eraser key="i" aria-hidden="true" />, t("toolEraser"), "E"],
                ["fill", <PaintBucket key="i" aria-hidden="true" />, t("toolFill"), "G"],
                ["picker", <Pipette key="i" aria-hidden="true" />, t("toolPicker"), "I"],
                ["pan", <Hand key="i" aria-hidden="true" />, t("toolPan"), "H"],
              ] as const
            ).map(([value, icon, label, keyName]) => {
              const blocked = needsEditable(value) && !canPlace;
              return (
                <Tooltip key={value}>
                  <TooltipTrigger asChild>
                    {/* A disabled button takes no pointer: its tooltip (the reason) hangs on a wrapper. */}
                    <Text as="span" className="inline-flex" tabIndex={blocked ? 0 : undefined}>
                      <Toggle
                        size="sm"
                        pressed={tool === value}
                        onPressedChange={() => {
                          onToolChange(value);
                          // Armed to paint: the stage takes focus, so its keys (arrows, Space, [ ]) work.
                          if (isPaintTool(value)) viewportRef.current?.focus();
                        }}
                        aria-keyshortcuts={keyName}
                        // "Text" is also the Text | Canvases switch: the tool says it's a tool.
                        aria-label={value === "text" ? t("toolTextLabel") : undefined}
                        disabled={blocked}
                        data-stage-tool={value}
                        className="gap-1.5"
                      >
                        {icon}
                        {label}
                      </Toggle>
                    </Text>
                  </TooltipTrigger>
                  <TooltipContent>
                    <Text>
                      {blocked && placeBlocked
                        ? t(`drawBlocked.${placeBlocked}`)
                        : t("toolTip", { tool: label, key: keyName })}
                    </Text>
                  </TooltipContent>
                </Tooltip>
              );
            })}
            <Box aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button size="sm" variant="ghost" onClick={onUndo} disabled={!canUndo} className="gap-1.5">
              <Undo2 aria-hidden="true" />
              {t("undo")}
            </Button>
            <Button size="sm" variant="ghost" onClick={onRedo} disabled={!canRedo} className="gap-1.5">
              <Redo2 aria-hidden="true" />
              {t("redo")}
            </Button>
            <Box aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("zoomOut")}
              disabled={z <= MIN_ZOOM}
              onClick={() => setZoom(stepZoom(z, -1))}
            >
              <Minus aria-hidden="true" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label={t("zoomMenu", { zoom: z })} className="font-mono">
                  {t("zoomLevel", { zoom: z })}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => setZoomMode({ kind: "fit" })}>
                  {t("zoomFit", { zoom: fit })}
                </DropdownMenuItem>
                {Array.from({ length: MAX_ZOOM }, (_, i) => i + 1).map((n) => (
                  <DropdownMenuItem key={n} onClick={() => setZoom(n)}>
                    {t("zoomLevel", { zoom: n })}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("zoomIn")}
              disabled={z >= MAX_ZOOM}
              onClick={() => setZoom(stepZoom(z, 1))}
            >
              <Plus aria-hidden="true" />
            </Button>
          </Box>
        </TooltipProvider>
      )}
      <Box
        ref={frameRef}
        data-slot="canvas-stage-frame"
        className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-[#111]"
      >
        <Box
          ref={viewportRef}
          data-slot="canvas-stage-viewport"
          tabIndex={0}
          role="application"
          aria-roledescription={t("roleDescription")}
          aria-label={t("label")}
          aria-describedby={`${readoutId}-hint`}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (e.key === " ") spaceRef.current = false;
            painter.keyUp(e);
          }}
          onBlur={() => {
            spaceRef.current = false;
            painter.blur();
          }}
          onPointerLeave={painter.leave}
          onScroll={(e) => setScroll({ left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop })}
          className="absolute inset-0 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          style={{ touchAction: "none", overscrollBehavior: "contain" }}
          // On the whole stage, margin included: a tap there deselects, Pan and a pinch start there.
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endPointer(e, false)}
          onPointerCancel={(e) => endPointer(e, true)}
        >
          <Box className="flex min-h-full min-w-full" style={{ width: "max-content" }}>
            <Box
              className="m-auto shrink-0"
              style={{ width: boardW + 2 * overpan, height: boardH + 2 * overpan, padding: overpan }}
            >
              <Box
                ref={layerRef}
                data-slot="canvas-stage-board"
                className={cn("relative select-none", tool === "pan" ? "cursor-grab" : "cursor-default")}
                style={{ width: boardW, height: boardH }}
              >
                <Box aria-hidden="true" className="pointer-events-none select-none">
                  {renderBoard(z)}
                </Box>
                {/* Dim, outlines, grid and ghost: clipped to the board. */}
                <Box aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                  {/* C (M7): what was painted, drawn at once, until the hub's render takes its place. */}
                  {map && active && painter.pending.length > 0 && (
                    <PaintOverlay map={map} zoom={z} pending={painter.pending} board={board} />
                  )}
                  {map &&
                    painter.armed &&
                    (painter.hover ?? painter.cursor) &&
                    (() => {
                      const at = (painter.hover ?? painter.cursor)!;
                      const r = pixelRect(map, at, z);
                      return (
                        <Box
                          data-slot="canvas-stage-paint-cursor"
                          data-pixel={`${at.x},${at.y}`}
                          className="absolute z-10 outline-2 outline-white"
                          style={{
                            left: r.x,
                            top: r.y,
                            width: r.w,
                            height: r.h,
                            boxShadow: "0 0 0 1px rgba(0,0,0,0.8)",
                          }}
                        />
                      );
                    })()}
                  {showGrid && (
                    <Box
                      data-slot="canvas-stage-cell-grid"
                      className="absolute inset-0"
                      style={{
                        backgroundImage:
                          "linear-gradient(to right, rgba(255,255,255,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.18) 1px, transparent 1px)",
                        backgroundSize: `${pitch.pitchX * z}px ${pitch.pitchY * z}px`,
                        backgroundPosition: `${grid.originX * z}px ${grid.originY * z}px`,
                      }}
                    />
                  )}
                  {canvases.map((canvas) => {
                    if (canvas.id === active?.id && state.activated) return null;
                    const rect = canvasRect(canvas, board);
                    if (!rect) return null;
                    const r = scaled(rect);
                    return (
                      <Box
                        key={canvas.id}
                        data-stage-outline={canvas.id}
                        className={cn(
                          "absolute border border-dashed",
                          state.activated ? "border-white/50" : "border-white/70",
                        )}
                        style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
                      />
                    );
                  })}
                  {dimmed && activeRect && (
                    <Box
                      data-slot="canvas-stage-active"
                      data-stage-outline={active!.id}
                      className="absolute border-2 border-primary"
                      style={{
                        left: activeRect.x * z,
                        top: activeRect.y * z,
                        width: activeRect.w * z,
                        height: activeRect.h * z,
                        boxShadow: `0 0 0 ${Math.max(boardW, boardH) * 2}px ${DIM}`,
                      }}
                    />
                  )}
                  {ghost && (
                    <Box
                      data-slot="canvas-stage-ghost"
                      className="absolute border border-dashed border-white/60"
                      style={{ left: ghost.x * z, top: ghost.y * z, width: ghost.w * z, height: ghost.h * z }}
                    />
                  )}
                  {canvases.map((canvas) => {
                    const rect = canvasRect(canvas, board);
                    return rect ? <Box key={`m-${canvas.id}`}>{mismatch(canvas, rect)}</Box> : null;
                  })}
                </Box>
                {/* Chips and handles: not clipped, they take pointers. */}
                <Box className="pointer-events-none absolute inset-0">
                  {shapeOverlay}
                  {canvases.map((canvas) => {
                    const rect = canvas.id === active?.id && activeRect ? activeRect : canvasRect(canvas, board);
                    return rect ? chip(canvas, rect, canvas.id === active?.id) : null;
                  })}
                  {!touch &&
                    active &&
                    state.selected &&
                    state.activated &&
                    activeRect &&
                    DESKTOP_HANDLES.map((edge) => {
                      const r = scaled(activeRect);
                      const x = edge.includes("w") ? r.x : edge.includes("e") ? r.x + r.w : r.x + r.w / 2;
                      const y = edge.includes("n") ? r.y : edge.includes("s") ? r.y + r.h : r.y + r.h / 2;
                      return (
                        <Box
                          key={edge}
                          data-stage-handle={edge}
                          aria-hidden="true"
                          className="pointer-events-auto absolute size-2.5 -translate-x-1/2 -translate-y-1/2 border border-primary bg-background before:absolute before:-inset-1 before:content-['']"
                          style={{ left: x, top: y, cursor: `${edge}-resize` }}
                        />
                      );
                    })}
                  {handles
                    ?.filter((h) => h.placement !== "tab")
                    .map((h) => (
                      <Box
                        key={h.edge}
                        data-stage-handle={h.edge}
                        data-placement={h.placement}
                        aria-hidden="true"
                        className="pointer-events-auto absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                        style={{ left: h.x - boardOffset.x, top: h.y - boardOffset.y }}
                      >
                        <Box className="size-4 rounded-full border-2 border-primary bg-background" />
                      </Box>
                    ))}
                  {emptyCanvasStarts &&
                    active &&
                    state.activated &&
                    canPlace &&
                    !isPlacing(tool) &&
                    !place &&
                    storedShapes.length === 0 &&
                    !(active.content?.pixels ?? []).some((row) => /[^.]/.test(row)) &&
                    activeRect && (
                      <Box
                        data-slot="canvas-stage-empty-starts"
                        // Beside the canvas, not on it: a click on the canvas still selects it. Under it
                        // when the board has room there, else over its top edge.
                        className={cn(
                          "pointer-events-auto absolute flex w-max max-w-[90%] -translate-x-1/2 flex-col items-center gap-1.5 rounded-lg bg-background/95 p-2 shadow-md",
                          (activeRect.y + activeRect.h) * z + 96 > boardH && "-translate-y-full",
                        )}
                        style={{
                          left: (activeRect.x + activeRect.w / 2) * z,
                          top:
                            (activeRect.y + activeRect.h) * z + 96 > boardH
                              ? activeRect.y * z - 8
                              : (activeRect.y + activeRect.h) * z + 8,
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                      >
                        <Text size="xs" tone="muted">
                          {t("emptyCanvasHint")}
                        </Text>
                        {emptyCanvasStarts}
                      </Box>
                    )}
                  {hint && (
                    <Box
                      role="status"
                      data-slot="canvas-stage-text-hint"
                      data-stage-hint=""
                      className="pointer-events-auto absolute flex items-center gap-2 rounded-md border bg-background px-2 py-1 shadow-md"
                      style={{ left: Math.min(hint.x, Math.max(0, boardW - 220)), top: hint.y + 8 }}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <Text size="xs">{t("textHint")}</Text>
                      <Button
                        size="sm"
                        variant="link"
                        className="h-auto p-0 text-xs pointer-coarse:min-h-11"
                        onClick={() => {
                          setHint(null);
                          onEditText();
                        }}
                      >
                        {t("editInText")}
                      </Button>
                    </Box>
                  )}
                </Box>
              </Box>
            </Box>
          </Box>
        </Box>
        {/* Edge tabs pan to a handle with no room on screen (touch). */}
        {handles
          ?.filter((h) => h.placement === "tab")
          // One tab per spot: three handles off the same side share it.
          .filter((h, i, tabs) => tabs.findIndex((o) => o.x === h.x && o.y === h.y) === i)
          .map((h) => (
            <Button
              key={`tab-${h.edge}`}
              type="button"
              size="icon"
              variant="secondary"
              data-stage-edge-tab={h.edge}
              aria-label={t("edgeTab")}
              className="absolute size-11 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-90"
              style={{ left: h.x, top: h.y }}
              onClick={() => {
                const viewport = viewportRef.current;
                if (!viewport) return;
                const dx = h.edge.includes("e") ? 1 : h.edge.includes("w") ? -1 : 0;
                const dy = h.edge.includes("s") ? 1 : h.edge.includes("n") ? -1 : 0;
                viewport.scrollBy?.({ left: (dx * viewportSize.width) / 2, top: (dy * viewportSize.height) / 2 });
              }}
            >
              <Text as="span" aria-hidden="true">
                {h.edge.includes("e") ? "›" : h.edge.includes("w") ? "‹" : h.edge.includes("s") ? "⌄" : "⌃"}
              </Text>
            </Button>
          ))}
        {/* The empty state sits under the overlays and below the board's text (4.20):
            Undo / Redo stay reachable and the board stays readable. */}
        {canvases.length === 0 && emptyState && (
          <Box className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-3 [&>*]:pointer-events-auto">
            {emptyState}
          </Box>
        )}
        {(overlayStart || (touch && boardName)) && (
          <Box className="pointer-events-none absolute top-2 left-2 z-10 flex max-w-[65%] items-center gap-1.5 [&>*]:pointer-events-auto">
            {touch && boardName && (
              // The board and its zoom, as 4.11 draws the pill; a tap opens zoom in / out / Fit
              // (a single-pointer way to zoom, WCAG 2.5.1).
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    data-slot="canvas-stage-zoom-pill"
                    aria-label={t("zoomMenu", { zoom: z })}
                    className="min-h-11 min-w-0 shrink rounded-full px-3 text-xs shadow-sm"
                  >
                    <Text as="span" size="xs" className="min-w-0 truncate">
                      {t("zoomPill", { name: boardName, zoom: z })}
                    </Text>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    className="min-h-11"
                    disabled={z >= MAX_ZOOM}
                    onClick={() => setZoom(stepZoom(z, 1))}
                  >
                    <Plus aria-hidden="true" />
                    {t("zoomIn")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="min-h-11"
                    disabled={z <= MIN_ZOOM}
                    onClick={() => setZoom(stepZoom(z, -1))}
                  >
                    <Minus aria-hidden="true" />
                    {t("zoomOut")}
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" onClick={() => setZoomMode({ kind: "fit" })}>
                    {t("zoomFit", { zoom: fit })}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {overlayStart}
          </Box>
        )}
        {overlayEnd && (
          <Box className="pointer-events-none absolute top-2 right-2 z-10 flex items-center gap-1.5 [&>*]:pointer-events-auto">
            {overlayEnd}
          </Box>
        )}
        {overlayPrompt && (
          <Box className="absolute right-2 bottom-12 z-20" data-slot="canvas-stage-prompt">
            {overlayPrompt}
          </Box>
        )}
        {painter.loupe && painter.grid && size && (
          <PaintLoupe
            grid={painter.grid}
            at={painter.loupe.at}
            x={painter.loupe.clientX}
            y={painter.loupe.clientY}
            bounds={viewportSize}
            label={t("loupeReadout", { x: painter.loupe.at.x, y: painter.loupe.at.y })}
          />
        )}
        {painter.message && (
          <Text
            key={painter.message.n}
            role="alert"
            size="xs"
            data-slot="canvas-stage-paint-error"
            className="pointer-events-none absolute top-14 left-1/2 z-20 max-w-[calc(100%-1rem)] -translate-x-1/2 rounded-md bg-destructive px-2 py-1 text-white shadow-sm"
          >
            {painter.message.kind === "tooManyColors"
              ? tEditor("tooManyColors", { max: MAX_PALETTE_COLORS })
              : painter.message.kind === "pastLimit"
                ? t("paintPastLimit", { max: MAX_PIXELS })
                : t("nothingToPick")}
          </Text>
        )}
        {readout && (
          <Text
            size="xs"
            data-slot="canvas-stage-readout"
            className="pointer-events-none absolute bottom-2 left-1/2 max-w-[calc(100%-1rem)] -translate-x-1/2 truncate rounded-md bg-background/90 px-2 py-1 font-mono shadow-sm"
          >
            {readout}
          </Text>
        )}
      </Box>
      <Box id={readoutId} aria-live="polite" className="sr-only" data-slot="canvas-stage-announce">
        {announced}
      </Box>
      <Box id={`${readoutId}-hint`} hidden>
        {t("operatingHint")}
      </Box>
    </Box>
  );
}
