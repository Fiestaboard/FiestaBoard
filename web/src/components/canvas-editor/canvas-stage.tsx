"use client";

// The canvas stage (canvas stage spec rev 3, A1; Figma 07c 3.11, 3.14, 3.16,
// 4.11, 4.17, 4.19, 5.11): on the Canvases surface the live LED board is where
// a canvas is placed. The active canvas is bright with its chip and outline,
// the rest of the board is dimmed, and the page's other canvases show as
// dashed outlines. A canvas moves and resizes here in whole board cells; a
// top or left edge drag keeps its content where it is on the board (R4).
//
// Shapes, drawing, text and painting are not on the stage yet (A2, B, C):
// their editors stay where they were, reached from the panel or the phone's
// full-height sheets (R2).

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
import { Hand, Minus, MousePointer2, Plus, Redo2, Undo2 } from "lucide-react";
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

import { type CanvasBoardLine, textCells } from "@/components/canvas-editor/canvas-placement";
import { useTranslations } from "@/i18n/translations";
import type { Canvas, CanvasArea } from "@/lib/api";
import { areaEdit } from "@/lib/canvas-area-edit";
import { canvasPlacement, cellPitch, clampArea, type PixelBoard } from "@/lib/canvas-editing";
import {
  areaFromDrag,
  movesOrigin,
  type StageDragKind,
  type StageHandle,
  touchHandles,
} from "@/lib/canvas-stage-geometry";
import { fitZoom, MAX_ZOOM, MIN_ZOOM, openingZoom, stepZoom, zoomOnSelect } from "@/lib/canvas-stage-zoom";

/** Which canvas is active (bright, its tab marked), whether it is selected (handles), and whether the stage is dimmed for it. */
export interface StageState {
  activeId: string | null;
  selected: boolean;
  /** False after the last Esc: the stage shows the true board; the tab still marks the active canvas. */
  activated: boolean;
}

export type StageTool = "select" | "pan";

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
  className,
  style,
}: CanvasStageProps) {
  const t = useTranslations("canvasStage");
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setZoom only sets state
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
  const activate = (id: string) => onStateChange({ activeId: id, selected: false, activated: true });
  const select = () => {
    if (!active) return;
    setItemAnnouncement(null);
    onStateChange({ activeId: active.id, selected: true, activated: true });
    // Selecting returns to Fit only when Fit is at least 2×; otherwise the stage stays put.
    if (zoomOnSelect(z, fit) === fit) setZoomMode({ kind: "fit" });
    else setZoom(z);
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
  const shown = drag?.started ? drag : null;
  const readout = useMemo(() => {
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
  }, [shown, canvases, state.selected, active, grid.rows, grid.cols, board, t]);

  const [itemAnnouncement, setItemAnnouncement] = useState<{ text: string; n: number } | null>(null);
  useEffect(() => {
    const text = itemAnnouncement?.text ?? readout;
    if (!text) return;
    const timer = setTimeout(() => setAnnounced(text), ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [readout, itemAnnouncement]);

  const itemLabel = (canvas: Canvas) => {
    const area = clampArea(canvas.area, grid.rows, grid.cols) ?? canvas.area;
    return t("item", { id: canvas.id, row: area.row, col: area.col, rows: area.rows, cols: area.cols });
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
      return;
    }
    // A chip is its own button: its click switches canvas. Its pointer still counts for a pinch.
    if ((e.target as HTMLElement).closest("[data-stage-chip], [data-stage-hint]")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const viewport = viewportRef.current;
    if (tool === "pan" && viewport) {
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
    const key = e.key;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (key === "Escape") {
      handled();
      setHint(null);
      if (drag) setDrag(null);
      else if (state.selected) setState({ selected: false });
      else if (state.activated) setState({ activated: false });
      return;
    }
    if (key === "+" || key === "=") return (handled(), setZoom(stepZoom(z, 1)));
    if (key === "-" || key === "_") return (handled(), setZoom(stepZoom(z, -1)));
    if (key === "0") return (handled(), setZoomMode({ kind: "fit" }));
    if (!e.altKey && (key === "v" || key === "V")) return (handled(), onToolChange("select"));
    if (!e.altKey && (key === "h" || key === "H")) return (handled(), onToolChange("pan"));
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const arrow = arrows[key];
    if (arrow && !state.selected) {
      // Level 1: walk the items (the canvas itself; its shapes arrive in A2).
      handled();
      if (key === "ArrowLeft" || key === "ArrowRight") return;
      const canvas = active ?? canvases[0];
      if (!canvas) return;
      if (!state.activated || state.activeId !== canvas.id) activate(canvas.id);
      setItemAnnouncement((p) => ({ text: itemLabel(canvas), n: (p?.n ?? 0) + 1 }));
      return;
    }
    if (key === "Enter" && !state.selected && active) {
      handled();
      setItemAnnouncement(null);
      select();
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
          "pointer-events-auto absolute h-6 rounded-md px-2 font-mono text-[11px] leading-none",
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
      className={cn("flex min-h-0 flex-col", className)}
      style={style}
    >
      {!touch && (
        <TooltipProvider skipDelayDuration={0}>
          <Box
            role="toolbar"
            aria-label={t("toolbarLabel")}
            data-slot="canvas-stage-toolbar"
            className="flex flex-wrap items-center gap-1 pb-2"
          >
            {(
              [
                ["select", <MousePointer2 key="i" aria-hidden="true" />, t("toolSelect"), "V"],
                ["pan", <Hand key="i" aria-hidden="true" />, t("toolPan"), "H"],
              ] as const
            ).map(([value, icon, label, keyName]) => (
              <Tooltip key={value}>
                <TooltipTrigger asChild>
                  <Toggle
                    size="sm"
                    pressed={tool === value}
                    onPressedChange={() => onToolChange(value)}
                    aria-keyshortcuts={keyName}
                    className="gap-1.5"
                  >
                    {icon}
                    {label}
                  </Toggle>
                </TooltipTrigger>
                <TooltipContent>
                  <Text>{t("toolTip", { tool: label, key: keyName })}</Text>
                </TooltipContent>
              </Tooltip>
            ))}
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
      <Box className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-[#111]">
        <Box
          ref={viewportRef}
          data-slot="canvas-stage-viewport"
          tabIndex={0}
          role="application"
          aria-roledescription={t("roleDescription")}
          aria-label={t("label")}
          aria-describedby={`${readoutId}-hint`}
          onKeyDown={onKeyDown}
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
