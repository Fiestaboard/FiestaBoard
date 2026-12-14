"use client";

// The phone's controls around the canvas stage (canvas stage A1; Figma 4.11,
// 4.17, 4.20): the board pill, the canvas menu pill ("canvas1 ▾": the page's
// canvases, Add canvas, Rename…, Delete canvas), Undo / Redo always on the
// stage (M4), the empty state, and the sheet's field picker + stepper — the
// precise, single-pointer way to do what a drag does (WCAG 2.5.7).

import {
  Box,
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Stack,
  Text,
  Toggle,
  ToggleGroup,
} from "@fiestaboard/ui";
import { ChevronDown, Minus, Pencil, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { canvasIdFromName } from "@/components/canvas-editor/canvases-panel";
import { useTranslations } from "@/i18n/translations";
import type { Canvas, CanvasArea } from "@/lib/api";
import { MAX_CANVASES } from "@/lib/canvas-editing";
import { areaFromDrag } from "@/lib/canvas-stage-geometry";

const CANVAS_ID = /^[a-z0-9_-]{1,16}$/;

/** "LED Demo · 32 × 13": which board the stage is. */
export function StageBoardPill({ name, cols, rows }: { name: string; cols: number; rows: number }) {
  const t = useTranslations("canvasStage");
  return (
    <Text
      size="xs"
      data-slot="canvas-stage-board-pill"
      className="truncate rounded-full bg-background/90 px-2.5 py-1 font-medium shadow-sm"
    >
      {t("boardPill", { name, cols, rows })}
    </Text>
  );
}

/** Undo and Redo, two 44 px buttons always on the phone's stage (M4). */
export function StageUndoRedo({
  onUndo,
  onRedo,
  canUndo,
  canRedo,
}: {
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}) {
  const t = useTranslations("canvasStage");
  return (
    <>
      <Button
        size="icon"
        variant="secondary"
        className="size-11 rounded-full shadow-sm"
        aria-label={t("undo")}
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 aria-hidden="true" />
      </Button>
      <Button
        size="icon"
        variant="secondary"
        className="size-11 rounded-full shadow-sm"
        aria-label={t("redo")}
        disabled={!canRedo}
        onClick={onRedo}
      >
        <Redo2 aria-hidden="true" />
      </Button>
    </>
  );
}

/** The canvas menu on the stage pill (4.20): switch, add, rename or delete (Delete is undoable). */
export function CanvasMenuPill({
  canvases,
  activeId,
  onActivate,
  onAdd,
  onRename,
  onDelete,
}: {
  canvases: Canvas[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, next: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  const [renaming, setRenaming] = useState(false);
  const active = canvases.find((c) => c.id === activeId) ?? null;
  if (!active) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="secondary"
            data-slot="canvas-menu-pill"
            className="min-h-11 gap-1 rounded-full px-3 font-mono text-xs shadow-sm"
            aria-label={t("canvasMenu", { id: active.id })}
          >
            {active.id}
            <ChevronDown aria-hidden="true" className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup value={active.id} onValueChange={(id) => id && onActivate(id)}>
            {canvases.map((c) => (
              <DropdownMenuRadioItem key={c.id} value={c.id} className="min-h-11 font-mono">
                {c.id}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="min-h-11" disabled={canvases.length >= MAX_CANVASES} onClick={onAdd}>
            <Plus aria-hidden="true" />
            {tCanvas("add")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" onClick={() => setRenaming(true)}>
            <Pencil aria-hidden="true" />
            {t("rename")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" onClick={() => onDelete(active.id)}>
            <Trash2 aria-hidden="true" />
            {t("deleteCanvas")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <RenameCanvasDialog
        open={renaming}
        onOpenChange={setRenaming}
        canvas={active}
        canvases={canvases}
        onRename={(next) => onRename(active.id, next)}
      />
    </>
  );
}

function RenameCanvasDialog({
  open,
  onOpenChange,
  canvas,
  canvases,
  onRename,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canvas: Canvas;
  canvases: Canvas[];
  onRename: (id: string) => void;
}) {
  const t = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  const fieldId = useId();
  const [draft, setDraft] = useState(canvas.id);
  useEffect(() => {
    if (open) setDraft(canvas.id);
  }, [open, canvas.id]);
  const id = canvasIdFromName(draft);
  const valid = CANVAS_ID.test(id) && !canvases.some((c) => c !== canvas && c.id === id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("renameTitle")}</DialogTitle>
          <DialogDescription>{t("renameDescription")}</DialogDescription>
        </DialogHeader>
        <Box
          as="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            if (id !== canvas.id) onRename(id);
            onOpenChange(false);
          }}
        >
          <Stack gap="1">
            <Label htmlFor={fieldId}>{tCanvas("nameLabel")}</Label>
            <Input
              id={fieldId}
              value={draft}
              autoFocus
              className="min-h-11"
              aria-invalid={valid ? undefined : true}
              aria-describedby={`${fieldId}-hint`}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Text id={`${fieldId}-hint`} size="xs" tone={valid ? "muted" : "destructive"}>
              {valid ? tCanvas("nameSavedAs", { id }) : tCanvas("nameInvalid")}
            </Text>
          </Stack>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </Button>
            <Button type="submit" className="min-h-11" disabled={!valid}>
              {t("renameSave")}
            </Button>
          </DialogFooter>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

/** The phone's empty stage (4.20): the true board, a hint and a 44 px Add canvas. */
export function CanvasEmptyState({ onAdd }: { onAdd: () => void }) {
  const t = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  return (
    <Stack gap="2" align="center" data-slot="canvas-stage-empty" className="rounded-lg bg-background/95 p-4 shadow-md">
      <Text size="sm" className="text-center">
        {t("emptyHint")}
      </Text>
      <Button className="min-h-11 gap-1.5" onClick={onAdd}>
        <Plus aria-hidden="true" />
        {tCanvas("add")}
      </Button>
    </Stack>
  );
}

type AreaFieldKey = "row" | "col" | "rows" | "cols";

/**
 * The phone sheet's field picker and − / value / + stepper for the selected
 * canvas (4.17). Row and Column move the canvas *with* its content; Rows and
 * Columns resize from the bottom and right. A press held on − or + repeats.
 */
export function CanvasAreaStepper({
  area,
  grid,
  onAreaChange,
}: {
  area: CanvasArea;
  grid: { rows: number; cols: number };
  /** A new area; *burst* names a held press or a quick run of taps (one undo step). */
  onAreaChange: (area: CanvasArea, burst: string) => void;
}) {
  const t = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  const [field, setField] = useState<AreaFieldKey>("row");
  const labels: Record<AreaFieldKey, string> = {
    row: tCanvas("areaRow"),
    col: tCanvas("areaCol"),
    rows: tCanvas("areaRows"),
    cols: tCanvas("areaCols"),
  };
  const latest = useRef(area);
  latest.current = area;
  const step = (by: number) => {
    const current = latest.current;
    const next =
      field === "row"
        ? areaFromDrag(current, "move", by, 0, grid)
        : field === "col"
          ? areaFromDrag(current, "move", 0, by, grid)
          : field === "rows"
            ? areaFromDrag(current, "s", by, 0, grid)
            : areaFromDrag(current, "e", 0, by, grid);
    latest.current = next;
    onAreaChange(next, `stepper:${field}`);
  };
  // Long-press repeats: 400 ms, then every 90 ms.
  const timer = useRef<{ delay?: ReturnType<typeof setTimeout>; repeat?: ReturnType<typeof setInterval> }>({});
  const stop = () => {
    clearTimeout(timer.current.delay);
    clearInterval(timer.current.repeat);
    timer.current = {};
  };
  useEffect(() => stop, []);
  const press = (by: number) => ({
    onPointerDown: () => {
      stop();
      timer.current.delay = setTimeout(() => {
        timer.current.repeat = setInterval(() => step(by), 90);
      }, 400);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onClick: () => step(by),
  });
  const value = area[field];
  return (
    <Stack gap="2" data-slot="canvas-area-stepper">
      <ToggleGroup
        segmented
        aria-label={t("fieldPicker")}
        value={[field]}
        onValueChange={(values) => values[0] && setField(values[0] as AreaFieldKey)}
        className="w-full"
      >
        {(["row", "col", "rows", "cols"] as const).map((key) => (
          <Toggle key={key} value={key} className="min-h-11 flex-1 flex-col gap-0 text-xs leading-tight">
            {labels[key]}
            {/* Each chip carries its value (4.17: Row 4 · Col 1 · Rows 9 · Cols 20). */}
            <Text as="span" size="xs" className="font-mono" data-slot="canvas-area-chip-value">
              {area[key]}
            </Text>
          </Toggle>
        ))}
      </ToggleGroup>
      <Box className="flex items-center gap-2">
        <Button
          size="icon"
          variant="outline"
          className="size-11 shrink-0"
          aria-label={tCanvas("areaStepDown", { field: labels[field] })}
          {...press(-1)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <Text
          // Not a live region: the stage's readout announces each step once.
          className={cn("min-w-0 flex-1 text-center font-mono text-base")}
          data-slot="canvas-area-stepper-value"
        >
          {t("stepperValue", { field: labels[field], value })}
        </Text>
        <Button
          size="icon"
          variant="outline"
          className="size-11 shrink-0"
          aria-label={tCanvas("areaStepUp", { field: labels[field] })}
          {...press(1)}
        >
          <Plus aria-hidden="true" />
        </Button>
      </Box>
    </Stack>
  );
}
