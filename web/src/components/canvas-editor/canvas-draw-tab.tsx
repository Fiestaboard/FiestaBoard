"use client";

// The Draw tab of the page editor's canvas panel: a pixel pad on an HTML
// canvas (brush, eraser, fill bucket, eyedropper, any RGB colour) that writes
// the canvas's `content.pixels` + `palette` (design PIXEL_CANVAS.md §5).

import {
  Box,
  Button,
  cn,
  Flex,
  Input,
  Label,
  Stack,
  Switch,
  Text,
  ToolRail,
  type ToolRailTool,
  useKbdPlatform,
} from "@fiestaboard/ui";
import { Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { useMediaQuery } from "@/hooks/use-media-query";
import { useTranslations } from "@/i18n/translations";
import type { CanvasContent } from "@/lib/api";
import {
  decodePixels,
  encodePixels,
  floodFill,
  MAX_PALETTE_COLORS,
  normalizeHex,
  type PixelColor,
  type PixelGrid,
} from "@/lib/canvas-editing";
import { chordText, EDITOR_SHORTCUTS, primaryChord } from "@/lib/editor-shortcuts";

export type PadTool = "brush" | "eraser" | "fill" | "picker";

const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16];
/** The zoom before the pad has measured its room (and in tests, where nothing is measured). */
const DEFAULT_ZOOM = 8;
/** The pad's frame: 1px border + 4px padding each side. */
const PAD_FRAME = 10;

/** The pad's tools in 04b's Tool rail (`135:140352`); shapes on the pad are not built yet (DD-W). */
const RAIL_TOOLS: readonly ToolRailTool[] = ["brush", "eraser", "fill", "eyedropper"];
const toRail = (tool: PadTool): ToolRailTool => (tool === "picker" ? "eyedropper" : tool);
const fromRail = (tool: ToolRailTool): PadTool => (tool === "eyedropper" ? "picker" : (tool as PadTool));

/**
 * The pad box's height cap: 28rem, or under half the screen on a short one,
 * the room between a phone's pinned board and its bar (FABLE-2700). Kept in
 * step with the box's `max-h-[min(28rem,45svh)]`.
 */
const padRoomHeight = () =>
  Math.min(448, Math.floor((typeof window === "undefined" ? 1000 : window.innerHeight) * 0.45));

/** The largest zoom at which the pad fits its card's width and the room's height (L1-3, FABLE-2700). */
export function fitZoom(room: number, width: number, roomHeight = Infinity, height = 0): number {
  const fits = ZOOMS.filter((zoom) => width * zoom <= room - PAD_FRAME && height * zoom <= roomHeight - PAD_FRAME);
  return Math.min(DEFAULT_ZOOM * 2, fits.at(-1) ?? ZOOMS[0]);
}

interface CanvasDrawTabProps {
  content: CanvasContent | null | undefined;
  source?: string | null;
  /** The pad's pixel size: the content's own `size`, else the canvas's pixel size on the board. */
  width: number;
  height: number;
  /**
   * A change to the content. Changes with the same `step` are one undo step in
   * the page's canvases history (canvas stage R1): one stroke, fill or clear.
   */
  onContentChange: (content: CanvasContent, step?: string) => void;
  /** The pad's tool, when the host holds it (the canvases panel, for the phone bar); else the tab's own. */
  tool?: PadTool;
  onToolChange?: (tool: PadTool) => void;
  /** The page's one canvases history (R1): the rail's Undo and Redo and the pad's Ctrl+Z are its. */
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

/** Each pad step's key in the page's history; strokes share theirs (a stroke is one step). */
let padSteps = 0;

/**
 * The rail is one row above a full-width pad at every width (496:81282), so
 * the pad keeps its zoom. It wraps rather than scrolls, so Undo and Redo are
 * always in sight (FABLE-2702 must-fix 3).
 */
const RAIL_ROW = "flex-wrap overflow-visible";
/**
 * The tools' words beside their icons (L8-7) where the row has room for them
 * on one line; Undo and Redo stay icons with their names as tooltips, so the
 * row fits beside a full-width pad. Below that, every tool is an icon. The kit's ToolRail draws icons with an aria-label,
 * so the label is shown as the button's own text until the kit takes a
 * labelled rail (LED-K).
 */
const LABELLED_RAIL = [
  "[&_[data-slot=tool-rail-tool]]:w-auto [&_[data-slot=tool-rail-tool]]:gap-2 [&_[data-slot=tool-rail-tool]]:px-2.5",
  "[&_[data-slot=tool-rail-tool]]:after:text-xs [&_[data-slot=tool-rail-tool]]:after:font-medium",
  "[&_[data-slot=tool-rail-tool]]:after:content-[attr(aria-label)]",
].join(" ");
/** The width the worded tools need on one line (Brush · Eraser · Fill · Pick colour), with room to spare. */
const WORDS_ROOM = 400;

/** Draw tab: tool bar + pixel pad. Painting writes `pixels`/`palette` and pins `size` to the pad. */
export function CanvasDrawTab({
  content,
  source,
  width,
  height,
  onContentChange,
  tool: hostTool,
  onToolChange,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: CanvasDrawTabProps) {
  const t = useTranslations("canvasEditor");
  const tRail = useTranslations("complexEditing");
  const coarse = useMediaQuery("(pointer: coarse)");
  const [ownTool, setOwnTool] = useState<PadTool>("brush");
  const tool = hostTool ?? ownTool;
  const setTool = (next: PadTool) => {
    setOwnTool(next);
    onToolChange?.(next);
  };
  const platform = useKbdPlatform();
  const [color, setColor] = useState("#ff0000");
  const [hexDraft, setHexDraft] = useState("#ff0000");
  // null: fit the pad to its card; a number once the person zooms.
  const [chosenZoom, setChosenZoom] = useState<number | null>(null);
  const [room, setRoom] = useState<number | null>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const gridSwitchId = useId();
  // Stroke numbers are this pad's own: the key names the pad too.
  const padId = useId();
  const hexId = useId();
  const colorId = useId();

  const grid = useMemo(() => decodePixels(content, width, height), [content, width, height]);

  useEffect(() => {
    const element = roomRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const measured = Math.floor(entry?.contentRect.width ?? 0);
      if (measured > 0) setRoom(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Unmeasured (tests, the first frame): words, as at desktop widths.
  const labelled = room === null || room >= WORDS_ROOM;
  const zoom = chosenZoom ?? (room ? fitZoom(room, width, padRoomHeight(), height) : DEFAULT_ZOOM);
  const zoomOut = ZOOMS.filter((z) => z < zoom).at(-1);
  const zoomIn = ZOOMS.find((z) => z > zoom);

  // One stroke (a drag, a fill, a Space press) is one Undo step: its changes
  // share a key, so the page's history merges them (R1).
  const commit = useCallback(
    (next: PixelGrid, stroke?: number) => {
      if (next === grid) return;
      try {
        const references = [content?.background, ...(content?.shapes ?? []).flatMap(Object.values)].filter(
          (value): value is string => typeof value === "string",
        );
        const { palette, pixels } = encodePixels(next, content?.palette ?? {}, references);
        setError(null);
        const nextContent = { ...(content ?? {}), size: content?.size ?? [width, height], palette, pixels };
        onContentChange(nextContent, stroke !== undefined ? `pad-stroke:${padId}:${stroke}` : `pad:${++padSteps}`);
      } catch {
        setError(t("tooManyColors", { max: MAX_PALETTE_COLORS }));
      }
    },
    [content, grid, height, onContentChange, padId, t, width],
  );

  const chooseColor = (value: string) => {
    const hex = normalizeHex(value);
    setHexDraft(value);
    if (hex) setColor(hex);
  };

  return (
    <Stack gap="3">
      {!!(source?.trim() || content?.background || content?.shapes?.length) && (
        <Text size="xs" tone="muted">
          {t(source?.trim() ? "drawSourceHint" : "drawLayerHint")}
        </Text>
      )}
      <Flex align="center" gap="2" className="flex-wrap">
        <Flex align="center" gap="1.5">
          <Label htmlFor={colorId} className="sr-only">
            {t("colorLabel")}
          </Label>
          <Input
            id={colorId}
            type="color"
            value={color}
            onChange={(e) => chooseColor(e.target.value)}
            className="h-8 w-10 cursor-pointer p-0.5"
          />
          <Label htmlFor={hexId} className="sr-only">
            {t("hexLabel")}
          </Label>
          <Input
            id={hexId}
            value={hexDraft}
            onChange={(e) => chooseColor(e.target.value)}
            aria-invalid={normalizeHex(hexDraft) ? undefined : true}
            className="h-8 w-24 font-mono text-xs"
            spellCheck={false}
          />
        </Flex>
        <Flex align="center" gap="1">
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t("zoomOut")}
            className="pointer-coarse:size-11"
            disabled={zoomOut === undefined}
            onClick={() => zoomOut !== undefined && setChosenZoom(zoomOut)}
          >
            <ZoomOut aria-hidden="true" />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={t("zoomIn")}
            className="pointer-coarse:size-11"
            disabled={zoomIn === undefined}
            onClick={() => zoomIn !== undefined && setChosenZoom(zoomIn)}
          >
            <ZoomIn aria-hidden="true" />
          </Button>
        </Flex>
        <Flex align="center" gap="1.5">
          <Switch id={gridSwitchId} checked={showGrid} onCheckedChange={setShowGrid} />
          <Label htmlFor={gridSwitchId} className="text-xs">
            {t("gridToggle")}
          </Label>
        </Flex>
        <Button size="sm" variant="ghost" onClick={() => commit(grid.map((row) => row.map(() => null)))}>
          <Trash2 aria-hidden="true" />
          {t("clear")}
        </Button>
      </Flex>
      <Text size="xs" tone="muted">
        {t("padSize", { width, height })}
      </Text>
      <Flex gap="3" className="flex-col">
        <Stack gap="1" className="max-w-full min-w-0 self-start">
          <ToolRail
            data-testid="canvas-tool-rail"
            data-labelled={labelled ? "" : undefined}
            className={cn(RAIL_ROW, labelled && LABELLED_RAIL)}
            orientation="horizontal"
            tools={RAIL_TOOLS}
            selected={toRail(tool)}
            onSelectedChange={(next) => setTool(fromRail(next))}
            onUndo={() => onUndo?.()}
            onRedo={() => onRedo?.()}
            canUndo={canUndo}
            canRedo={canRedo}
            labels={{
              rail: tRail("railLabel"),
              tools: t("toolsLabel"),
              brush: t("toolBrush"),
              eraser: t("toolEraser"),
              fill: t("toolFill"),
              eyedropper: t("toolPicker"),
              pan: tRail("toolPan"),
              rectangle: tRail("toolRectangle"),
              circle: tRail("toolCircle"),
              text: tRail("toolText"),
              undo: tRail("undo"),
              redo: tRail("redo"),
            }}
          />
          {/* A keyboard's shortcut: not on touch, where the bar's More has Undo. */}
          {!coarse && (
            <Text size="xs" tone="muted">
              {t("undoShortcut", { keys: chordText(primaryChord(EDITOR_SHORTCUTS.undo), platform) })}
            </Text>
          )}
        </Stack>
        <Box ref={roomRef} className="w-full min-w-0">
          <PixelPad
            grid={grid}
            tool={tool}
            color={color}
            zoom={zoom}
            showGrid={showGrid}
            onChange={commit}
            onUndo={() => onUndo?.()}
            onRedo={() => onRedo?.()}
            onPick={(picked) => {
              if (picked) {
                setColor(picked);
                setHexDraft(picked);
              }
              setTool("brush");
            }}
          />
        </Box>
      </Flex>
      {error && (
        <Text size="xs" tone="destructive" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}

interface PixelPadProps {
  grid: PixelGrid;
  tool: PadTool;
  color: string;
  /** Screen pixels per canvas pixel. */
  zoom: number;
  showGrid: boolean;
  /** A changed grid; *stroke* names the stroke it belongs to (one Undo step per stroke). */
  onChange: (grid: PixelGrid, stroke: number) => void;
  onPick: (color: PixelColor) => void;
  /** Ctrl/⌘+Z and Ctrl/⌘+Shift+Z (or Ctrl+Y) on the pad: the pad's own history, never the page's fields. */
  onUndo?: () => void;
  onRedo?: () => void;
}

/**
 * The pixel pad: an HTML canvas the pointer paints on. Keyboard: the arrow
 * keys move a cursor and Space (or Enter) applies the tool there; the
 * cursor's position and colour are announced.
 */
export function PixelPad({ grid, tool, color, zoom, showGrid, onChange, onPick, onUndo, onRedo }: PixelPadProps) {
  const t = useTranslations("canvasEditor");
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paintingRef = useRef(false);
  const lastCellRef = useRef<{ x: number; y: number } | null>(null);
  // The grid as of the last paint of the current stroke, so a drag paints on
  // its own result before the parent re-renders.
  const strokeGridRef = useRef<PixelGrid>(grid);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const strokeRef = useRef(0);
  const hintId = useId();

  useEffect(() => {
    strokeGridRef.current = grid;
  }, [grid]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx) return;
    canvas.width = width * zoom;
    canvas.height = height * zoom;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const c = grid[y][x];
        // Transparent pixels show a checker so they read as "nothing here".
        ctx.fillStyle = c ?? ((x + y) % 2 === 0 ? "#3a3a3a" : "#2a2a2a");
        ctx.fillRect(x * zoom, y * zoom, zoom, zoom);
      }
    }
    if (showGrid && zoom >= 4) {
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= width; x++) {
        ctx.moveTo(x * zoom + 0.5, 0);
        ctx.lineTo(x * zoom + 0.5, height * zoom);
      }
      for (let y = 0; y <= height; y++) {
        ctx.moveTo(0, y * zoom + 0.5);
        ctx.lineTo(width * zoom, y * zoom + 0.5);
      }
      ctx.stroke();
    }
    if (cursor) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.strokeRect(cursor.x * zoom + 1, cursor.y * zoom + 1, zoom - 2, zoom - 2);
    }
  }, [grid, width, height, zoom, showGrid, cursor]);

  const apply = useCallback(
    (x: number, y: number, continuing: boolean) => {
      if (x < 0 || y < 0 || x >= width || y >= height) {
        lastCellRef.current = null;
        return;
      }
      const base = continuing ? strokeGridRef.current : grid;
      if (tool === "picker") {
        onPick(base[y][x]);
        return;
      }
      if (tool === "fill") {
        if (continuing) return;
        const next = floodFill(base, x, y, color);
        strokeGridRef.current = next;
        onChange(next, strokeRef.current);
        return;
      }
      const paint: PixelColor = tool === "eraser" ? null : color;
      const from = continuing ? (lastCellRef.current ?? { x, y }) : { x, y };
      lastCellRef.current = { x, y };
      const next = base.map((row) => [...row]);
      let changed = false;
      let cx = from.x;
      let cy = from.y;
      const dx = Math.abs(x - cx);
      const dy = -Math.abs(y - cy);
      const sx = cx < x ? 1 : -1;
      const sy = cy < y ? 1 : -1;
      let error = dx + dy;
      // Bresenham visits each pixel between sparse pointer samples.
      for (;;) {
        if (next[cy][cx] !== paint) {
          next[cy][cx] = paint;
          changed = true;
        }
        if (cx === x && cy === y) break;
        const twiceError = 2 * error;
        if (twiceError >= dy) {
          error += dy;
          cx += sx;
        }
        if (twiceError <= dx) {
          error += dx;
          cy += sy;
        }
      }
      if (!changed) return;
      strokeGridRef.current = next;
      onChange(next, strokeRef.current);
    },
    [color, grid, height, onChange, onPick, tool, width],
  );

  const endStroke = () => {
    paintingRef.current = false;
    lastCellRef.current = null;
  };

  const cellAt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: Math.floor((e.clientX - rect.left) / zoom), y: Math.floor((e.clientY - rect.top) / zoom) };
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "z" || key === "y")) {
      // The browser's own undo would step back the last typed field (Columns);
      // on the pad, Undo is the pad's (LED walk 1, L1-6).
      e.preventDefault();
      e.stopPropagation();
      if (key === "y" || e.shiftKey) onRedo?.();
      else onUndo?.();
      return;
    }
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const at = cursor ?? { x: 0, y: 0 };
    if (e.key in moves) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      setCursor({ x: Math.min(width - 1, Math.max(0, at.x + dx)), y: Math.min(height - 1, Math.max(0, at.y + dy)) });
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      setCursor(at);
      strokeRef.current += 1;
      apply(at.x, at.y, false);
    }
  };

  const cursorColor = cursor ? (grid[cursor.y]?.[cursor.x] ?? null) : null;

  return (
    <Stack gap="1">
      <Box className="max-h-[min(28rem,45svh)] max-w-full overflow-auto rounded-md border bg-muted/30 p-1">
        <canvas
          ref={canvasRef}
          role="application"
          tabIndex={0}
          aria-label={t("padLabel", { width, height })}
          aria-describedby={hintId}
          data-testid="pixel-pad"
          width={width * zoom}
          height={height * zoom}
          style={{ width: width * zoom, height: height * zoom, imageRendering: "pixelated", touchAction: "none" }}
          className="block cursor-crosshair focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => {
            paintingRef.current = tool === "brush" || tool === "eraser";
            e.currentTarget.setPointerCapture?.(e.pointerId);
            strokeRef.current += 1;
            const { x, y } = cellAt(e);
            apply(x, y, false);
          }}
          onPointerMove={(e) => {
            if (!paintingRef.current) return;
            const { x, y } = cellAt(e);
            apply(x, y, true);
          }}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onLostPointerCapture={endStroke}
          onPointerLeave={endStroke}
          onKeyDown={onKeyDown}
          onFocus={() => setCursor((c) => c ?? { x: 0, y: 0 })}
          onBlur={() => setCursor(null)}
        />
      </Box>
      <Text id={hintId} size="xs" tone="muted">
        {t("padHint")}
      </Text>
      {/* Its line stays when the pad loses focus: collapsing it moved everything below
          between a press and its release, so a click there missed (FABLE-2708 must-fix 3). */}
      <Text size="xs" tone="muted" aria-live="polite" data-testid="pixel-pad-cursor" className="min-h-4">
        {cursor ? t("padCursor", { x: cursor.x + 1, y: cursor.y + 1, color: cursorColor ?? t("transparent") }) : ""}
      </Text>
    </Stack>
  );
}
