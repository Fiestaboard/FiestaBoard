"use client";

// Layers (canvas stage A2, Figma 3.11 desktop, 4.16 phone; keys from 5.11):
// the active canvas's shapes, top first, as a listbox, the screen reader's way
// to every shape and the way to one too small or too buried to tap. A row has
// the shape's name, the eye (`hidden`, never `if`), a drag handle and a
// visible ⋯ menu (Move up, Move down, Rename, Duplicate, Delete). The painted
// pixels are a fixed row on top (spec M12): no eye, no handle, Clear only.
// "+ Add" adds every kind without a drag. Every action is one undo step.

import {
  Box,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Flex,
  Input,
  Stack,
  Text,
} from "@fiestaboard/ui";
import {
  Blend,
  Circle,
  Ellipsis,
  Eye,
  EyeOff,
  Grid3x3,
  GripVertical,
  Hexagon,
  Minus,
  Plus,
  Square,
  Type,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { CanvasQuickStarts, type QuickStart } from "@/components/canvas-editor/canvas-quick-starts";
import { defaultShape, SHAPE_TYPES, type ShapeType } from "@/components/canvas-editor/canvas-shapes-editor";
import { useTranslations } from "@/i18n/translations";
import type { CanvasShape, StageShape } from "@/lib/api";
import {
  centredShape,
  cleanName,
  deleteLayer,
  duplicateLayer,
  isExpression,
  moveLayer,
} from "@/lib/canvas-stage-shapes";

type Translate = ReturnType<typeof useTranslations>;

const ICONS: Record<CanvasShape["type"], ReactNode> = {
  rect: <Square className="size-4" aria-hidden="true" />,
  circle: <Circle className="size-4" aria-hidden="true" />,
  ellipse: <Circle className="size-4" aria-hidden="true" />,
  line: <Minus className="size-4" aria-hidden="true" />,
  polygon: <Hexagon className="size-4" aria-hidden="true" />,
  text: <Type className="size-4" aria-hidden="true" />,
  gradient: <Blend className="size-4" aria-hidden="true" />,
};

/** The first bound value of *shape* (`{{…}}`), if any. */
function firstExpression(shape: CanvasShape): string | null {
  for (const value of Object.values(shape)) if (isExpression(value)) return value;
  return null;
}

/**
 * A shape's name in Layers: its `name`; else its type and its text or first
 * variable ("Text · {{weather.temp}}°F"); else its type and its number among
 * shapes of that type ("Rectangle 2").
 */
export function shapeLabel(shapes: readonly CanvasShape[], index: number, t: Translate, tEditor: Translate): string {
  const shape = shapes[index];
  if (shape.name) return shape.name;
  const type = tEditor(`shapeTypes.${shape.type}`);
  const detail = shape.type === "text" ? shape.text : firstExpression(shape);
  if (detail) return t("derived", { type, detail: detail.length > 28 ? `${detail.slice(0, 27)}…` : detail });
  const n = shapes.slice(0, index + 1).filter((s) => s.type === shape.type).length;
  return t("numbered", { type, n });
}

/** Where *shape* sits, in words: "x 2, y 44, 116 by 8". */
export function shapePosition(entry: StageShape | undefined, t: Translate): string {
  const box = entry?.box;
  return box ? t("position", { x: box.x, y: box.y, w: box.w, h: box.h }) : "";
}

export interface LayerChange {
  shapes: CanvasShape[];
  /** The shape selected after the change (the moved, duplicated or next one), or null for none. */
  select: number | null | undefined;
  /** Where focus goes after it (the list or a row). */
  focus?: "row" | "list";
}

export interface CanvasLayersListProps {
  canvasId: string;
  shapes: readonly CanvasShape[];
  /** The hub's entries for the canvas's shapes (flags: hidden now, outside, repeats). */
  geometry?: readonly StageShape[];
  pixelsPainted: number;
  selected: number | null;
  onSelect: (index: number | null) => void;
  onChange: (change: LayerChange) => void;
  onClearPixels: () => void;
  /** Whether the canvas has shapes to edit here (not a source canvas). */
  editable?: boolean;
  touch?: boolean;
  /** The content's size: "+ Add" puts a new shape in its middle. */
  contentSize?: readonly [number, number];
  /** B: an empty canvas (no shapes, no pixels) offers its quick starts (3.16). */
  onQuickStart?: (start: QuickStart) => void;
}

export function CanvasLayersList({
  canvasId,
  shapes,
  geometry,
  pixelsPainted,
  selected,
  onSelect,
  onChange,
  onClearPixels,
  editable = true,
  touch = false,
  contentSize,
  onQuickStart,
}: CanvasLayersListProps) {
  const t = useTranslations("canvasShapes");
  const tEditor = useTranslations("canvasEditor");
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [renameError, setRenameError] = useState(false);
  const [refocus, setRefocus] = useState<{ index: number | null; n: number } | null>(null);
  // The list's cursor (aria-activedescendant): the selected shape, else the top row.
  const order = shapes.map((_, i) => shapes.length - 1 - i); // top first
  const [cursor, setCursor] = useState<number | null>(null);
  const current = cursor !== null && cursor < shapes.length ? cursor : (selected ?? order[0] ?? null);
  const rowId = (index: number) => `canvas-layer-${canvasId}-${index}`;

  useEffect(() => {
    if (!refocus) return;
    // The list, else "+ Add", else the Layers section itself: never <body>.
    if (refocus.index === null) (listRef.current ?? addRef.current ?? rootRef.current)?.focus();
    else {
      const row = document.getElementById(rowId(refocus.index));
      (row ?? listRef.current)?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a refocus request
  }, [refocus]);

  const apply = (change: LayerChange) => {
    onChange(change);
    if (change.select !== undefined) onSelect(change.select);
    if (change.focus)
      setRefocus((p) => ({ index: change.focus === "row" ? (change.select ?? null) : null, n: (p?.n ?? 0) + 1 }));
  };
  const move = (index: number, by: number) => {
    const to = index + by;
    if (to < 0 || to >= shapes.length) return;
    const result = moveLayer(shapes, index, to);
    setCursor(result.index);
    apply({ shapes: result.shapes, select: result.index, focus: "row" });
  };
  const duplicate = (index: number) => {
    const result = duplicateLayer(shapes, index);
    setCursor(result.index);
    apply({ shapes: result.shapes, select: result.index, focus: "row" });
  };
  const remove = (index: number) => {
    const result = deleteLayer(shapes, index);
    setCursor(result.index);
    apply({ shapes: result.shapes, select: result.index, focus: result.index === null ? "list" : "row" });
  };
  const toggleHidden = (index: number) => {
    const shape = shapes[index];
    const next = { ...shape } as CanvasShape & { hidden?: boolean };
    if (shape.hidden) delete next.hidden;
    else next.hidden = true;
    apply({ shapes: shapes.map((s, i) => (i === index ? next : s)), select: undefined });
  };
  const startRename = (index: number) => {
    setRenaming(index);
    setDraft(shapes[index].name ?? "");
    setRenameError(false);
  };
  const commitRename = () => {
    if (renaming === null) return;
    const name = cleanName(draft);
    if (name === undefined) {
      setRenameError(true);
      return;
    }
    const index = renaming;
    const next = { ...shapes[index] } as CanvasShape & { name?: string };
    if (name === null) delete next.name;
    else next.name = name;
    setRenaming(null);
    apply({ shapes: shapes.map((s, i) => (i === index ? next : s)), select: index, focus: "row" });
  };
  const add = (type: ShapeType) => {
    const shape = contentSize ? centredShape(defaultShape(type), contentSize) : defaultShape(type);
    apply({ shapes: [...shapes, shape], select: shapes.length });
    // The new shape is selected on the stage: focus goes there (the brief), else its row.
    requestAnimationFrame(() => {
      const stage = document.querySelector<HTMLElement>('[data-slot="canvas-stage-viewport"]');
      if (stage) stage.focus({ preventScroll: true });
      else document.getElementById(rowId(shapes.length))?.focus();
    });
  };

  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (renaming !== null || current === null) return;
    const at = order.indexOf(current);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (e.altKey) {
        // Alt+↓ moves the shape down the list (drawn earlier); Alt+↑ up (drawn later).
        move(current, e.key === "ArrowDown" ? -1 : 1);
        return;
      }
      const next = order[Math.max(0, Math.min(order.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next !== undefined) setCursor(next);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      onSelect(current);
      return;
    }
    if (e.key === " ") {
      e.preventDefault();
      toggleHidden(current);
      return;
    }
    if (e.key === "F2") {
      e.preventDefault();
      startRename(current);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(current);
    }
  };

  // ⋮⋮ drag: the row follows the pointer; where it's let go is its new place (one step).
  const dragRef = useRef<{ index: number; pointerId: number } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const rowAt = (clientY: number): number | null => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-layer-index]") ?? [])];
    for (const row of rows) {
      const box = row.getBoundingClientRect();
      if (clientY >= box.top && clientY < box.bottom) return Number(row.dataset.layerIndex);
    }
    return null;
  };

  const entryOf = (index: number) => geometry?.find((entry) => entry.index === index);
  const flags = (index: number) => {
    const shape = shapes[index];
    const entries = geometry?.filter((entry) => entry.index === index) ?? [];
    const out: string[] = [];
    if (Object.values(shape).some(isExpression) || shape.foreach) out.push("ƒ");
    if (shape.hidden) out.push(t("hidden"));
    else if (entries.length > 0 && entries.every((entry) => entry.skipped?.reason === "if")) out.push(t("hiddenNow"));
    if (entries.some((entry) => entry.clipped)) out.push(t("outside"));
    if (shape.foreach) out.push(t("repeats", { count: entries.filter((entry) => !entry.skipped).length }));
    return out;
  };

  const rowSize = touch ? "min-h-11" : "min-h-9";
  // Rows and their actions are one height, so the actions column (outside the
  // listbox: an option holds no buttons, axe nested-interactive) lines up with them.
  const rowHeight = touch ? "h-11" : "h-9";
  return (
    <Stack ref={rootRef} tabIndex={-1} gap="2" data-slot="canvas-layers-list" className="outline-none">
      <Flex align="center" justify="between" gap="2">
        <Text size="sm" weight="medium">
          {t("layersTitle")}
        </Text>
        {editable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={addRef}
                size="sm"
                variant="outline"
                className="gap-1 pointer-coarse:min-h-11"
                data-slot="canvas-add-shape"
              >
                <Plus aria-hidden="true" />
                {t("add")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {SHAPE_TYPES.map((type) => (
                <DropdownMenuItem key={type} className="pointer-coarse:min-h-11" onClick={() => add(type)}>
                  {ICONS[type]}
                  {tEditor(`shapeTypes.${type}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Flex>
      {pixelsPainted > 0 && (
        <Flex
          align="center"
          gap="2"
          data-slot="canvas-pixels-row"
          className={cn("rounded-md border border-dashed px-2", rowSize)}
        >
          <Grid3x3 className="size-4 shrink-0" aria-hidden="true" />
          <Stack gap="0" className="min-w-0 flex-1">
            <Text size="xs" weight="medium">
              {t("pixelsRow")}
            </Text>
            <Text size="xs" tone="muted">
              {t("pixelsMeta", { count: pixelsPainted })}
            </Text>
          </Stack>
          <Button
            size="sm"
            variant="ghost"
            className="pointer-coarse:min-h-11"
            onClick={() => {
              onClearPixels();
              // The row goes with its pixels: focus goes to the list (FABLE-2708 must-fix 8).
              setRefocus((p) => ({ index: null, n: (p?.n ?? 0) + 1 }));
            }}
          >
            {t("clearPixels")}
          </Button>
        </Flex>
      )}
      {shapes.length === 0 ? (
        <Stack gap="2">
          <Text size="xs" tone="muted">
            {editable ? t("empty") : t("sourceNoShapes")}
          </Text>
          {editable && pixelsPainted === 0 && onQuickStart && <CanvasQuickStarts onStart={onQuickStart} />}
        </Stack>
      ) : (
        <Flex gap="1" align="start">
          <Box
            ref={listRef}
            role="listbox"
            tabIndex={0}
            aria-label={t("layersLabel", { canvas: canvasId })}
            aria-activedescendant={current !== null ? rowId(current) : undefined}
            onKeyDown={onListKeyDown}
            data-slot="canvas-layers-listbox"
            className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerMove={(e) => {
              if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
              setDropAt(rowAt(e.clientY));
            }}
            onPointerUp={(e) => {
              const drag = dragRef.current;
              dragRef.current = null;
              setDropAt(null);
              if (!drag || drag.pointerId !== e.pointerId) return;
              const target = rowAt(e.clientY);
              if (target === null || target === drag.index) return;
              const result = moveLayer(shapes, drag.index, target);
              apply({ shapes: result.shapes, select: result.index });
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setDropAt(null);
            }}
          >
            {order.map((index) => {
              const shape = shapes[index];
              const name = shapeLabel(shapes, index, t, tEditor);
              const isSelected = index === selected;
              const rowFlags = flags(index);
              return (
                <Flex
                  key={index}
                  id={rowId(index)}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={-1}
                  data-layer-index={index}
                  data-cursor={index === current ? "" : undefined}
                  align="center"
                  gap="1"
                  className={cn(
                    "rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    rowHeight,
                    isSelected ? "bg-primary/15" : "hover:bg-muted",
                    index === current && "ring-1 ring-ring/60",
                    dropAt === index && "border-t-2 border-primary",
                    shape.hidden && "opacity-60",
                  )}
                  onClick={() => {
                    setCursor(index);
                    onSelect(index);
                  }}
                >
                  <Box
                    aria-hidden="true"
                    data-slot="canvas-layer-grip"
                    className={cn(
                      "flex shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground",
                      touch ? "size-11" : "size-6",
                    )}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.parentElement?.parentElement?.setPointerCapture?.(e.pointerId);
                      dragRef.current = { index, pointerId: e.pointerId };
                    }}
                  >
                    <GripVertical className="size-4" />
                  </Box>
                  <Box aria-hidden="true" className="shrink-0">
                    {ICONS[shape.type]}
                  </Box>
                  {renaming === index ? (
                    <Stack gap="0.5" className="min-w-0 flex-1">
                      <Input
                        autoFocus
                        onFocus={(e) => e.currentTarget.select()}
                        value={draft}
                        maxLength={60}
                        aria-label={t("renameLabel", { name })}
                        aria-invalid={renameError || undefined}
                        className="h-8 text-xs"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          setRenameError(false);
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitRename();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setRenaming(null);
                            setRefocus((p) => ({ index, n: (p?.n ?? 0) + 1 }));
                          }
                        }}
                        onBlur={commitRename}
                      />
                    </Stack>
                  ) : (
                    <Stack gap="0" className="min-w-0 flex-1">
                      <Text size="xs" className="truncate" data-slot="canvas-layer-name">
                        {name}
                      </Text>
                      {(rowFlags.length > 0 || entryOf(index)?.box) && (
                        <Text size="xs" tone="muted" className="truncate">
                          {[shapePosition(entryOf(index), t), ...rowFlags].filter(Boolean).join(" · ")}
                        </Text>
                      )}
                    </Stack>
                  )}
                </Flex>
              );
            })}
          </Box>
          <Box className="flex shrink-0 flex-col gap-0.5" data-slot="canvas-layers-actions">
            {order.map((index) => {
              const shape = shapes[index];
              const name = shapeLabel(shapes, index, t, tEditor);
              return (
                <Flex key={index} align="center" className={rowHeight} data-layer-actions={index}>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className={touch ? "size-11" : "pointer-coarse:size-11"}
                    aria-label={shape.hidden ? t("show", { name }) : t("hide", { name })}
                    aria-pressed={!!shape.hidden}
                    data-slot="canvas-layer-eye"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleHidden(index);
                    }}
                  >
                    {shape.hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className={touch ? "size-11" : "pointer-coarse:size-11"}
                        aria-label={t("rowMenu", { name })}
                        data-slot="canvas-layer-menu"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Ellipsis aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        className="pointer-coarse:min-h-11"
                        disabled={index === shapes.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        {t("moveUp")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="pointer-coarse:min-h-11"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        {t("moveDown")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => startRename(index)}>
                        {t("rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => duplicate(index)}>
                        {t("duplicate")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="pointer-coarse:min-h-11" onClick={() => remove(index)}>
                        {t("delete")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </Flex>
              );
            })}
          </Box>
        </Flex>
      )}
      {renameError && (
        <Text size="xs" tone="destructive" role="alert">
          {t("renameInvalid")}
        </Text>
      )}
      {shapes.length > 0 && (
        <Text size="xs" tone="muted" className="sr-only">
          {t("layersKeys")}
        </Text>
      )}
    </Stack>
  );
}
