"use client";

import {
  Box,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@fiestaboard/ui";
import {
  Brush,
  Code,
  Ellipsis,
  Eraser,
  Hand,
  Layers,
  MousePointer2,
  PaintBucket,
  Pipette,
  Plus,
  Square,
  Type,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";

import type { StageTool } from "@/components/canvas-editor/canvas-stage";
import type { CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import { useTranslations } from "@/i18n/translations";
import { isPaintTool } from "@/lib/canvas-paint";

/**
 * The one interim home left on the phone (canvas stage R2): Source, a
 * full-height sheet over the stage. Layers and shapes are on the stage since
 * A2, drawing since B and painting since C.
 */
export type InterimSheet = "source";

/**
 * The phone's bottom bar on a pixel board's Canvases surface (canvas stage A1,
 * Figma 4.11 / 4.17 / 4.20): Layers · Select · Brush · Shapes · Text · More.
 * More holds Pan, Add canvas and Source. Undo and Redo are on the stage itself,
 * always in sight (M4), not in More.
 *
 * Select is the stage's own tool. Layers opens the Layers sheet under the
 * stage (A2, 4.16). Shapes opens the three-item Shapes row (Rectangle ·
 * Ellipse · Line) whose choice arms that tool, and Text arms the Text tool:
 * the next touch on the board draws or places (B). Brush arms the brush on the
 * board, with the palette sheet under it (C, 4.15); Eraser, Fill and Pick
 * colour are in More. A second tap disarms. Source still opens as a
 * full-height sheet over the stage (R2).
 */
export function CanvasTouchBar({
  controls,
  tool,
  onToolChange,
  sheet,
  onOpenSheet,
  onAddCanvas,
  canAddCanvas,
  layersOpen = false,
  onToggleLayers,
  hasCanvas = true,
  canPlace = true,
  shapesOpen = false,
  onToggleShapes,
}: {
  /** The canvases panel's handle (`CanvasesPanel`'s ref). */
  controls?: RefObject<CanvasesPanelHandle | null>;
  tool: StageTool;
  onToolChange: (tool: StageTool) => void;
  /** The interim sheet that is open, if any. */
  sheet: InterimSheet | null;
  /** Open (or close, with null) an interim sheet; *from* names the bar item that opened it. */
  onOpenSheet: (sheet: InterimSheet | null, from?: string) => void;
  /** With no canvas the canvas tools are inert (4.20): only Add canvas works. */
  hasCanvas?: boolean;
  onAddCanvas: () => void;
  canAddCanvas: boolean;
  /** The Layers sheet under the stage (A2). */
  layersOpen?: boolean;
  onToggleLayers: () => void;
  /** B: whether the active canvas takes shapes (not a source or mismatched canvas). */
  canPlace?: boolean;
  /** B: the three-item Shapes row. */
  shapesOpen?: boolean;
  onToggleShapes: () => void;
}) {
  const t = useTranslations("ledEditor");
  const tStage = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  const handle = () => controls?.current ?? null;

  const open = (next: InterimSheet, from: string = next) => {
    onOpenSheet(next, from);
    handle()?.showTab(next);
  };
  const painting = isPaintTool(tool);
  /** Brush: arm it on the board (the palette sheet opens under the stage); a second tap disarms. */
  const brush = () => {
    onOpenSheet(null);
    if (shapesOpen) onToggleShapes();
    onToolChange(painting ? "select" : "brush");
  };
  const drawArmed = tool === "rect" || tool === "ellipse" || tool === "line";

  const item = (
    key: string,
    icon: ReactNode,
    label: string,
    onClick: () => void,
    pressed?: boolean,
    disabled = false,
  ) => (
    <Button
      key={key}
      type="button"
      variant="ghost"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      data-bar-item={key}
      data-slot="canvas-touch-bar-item"
      className={cn(
        "h-auto min-h-11 min-w-11 flex-1 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium",
        pressed && "bg-primary/15 text-foreground",
      )}
    >
      {icon}
      {label}
    </Button>
  );

  return (
    <Box
      role="toolbar"
      aria-label={t("canvasBarLabel")}
      data-slot="canvas-touch-bar"
      className="flex h-16 items-stretch gap-1 border-t bg-background px-2 py-1"
    >
      {item(
        "layers",
        <Layers aria-hidden="true" />,
        t("canvasLayers"),
        () => {
          onOpenSheet(null);
          onToggleLayers();
        },
        layersOpen,
        !hasCanvas,
      )}
      {item(
        "select",
        <MousePointer2 aria-hidden="true" />,
        tStage("toolSelect"),
        () => {
          onOpenSheet(null);
          onToolChange("select");
        },
        !sheet && tool === "select",
      )}
      {item(
        "brush",
        <Brush aria-hidden="true" />,
        t("canvasBrush"),
        brush,
        // Pressed for the brush only: Eraser, Fill and Pick colour mark More (FABLE-2712 nit 9).
        !sheet && tool === "brush",
        !hasCanvas || !canPlace,
      )}
      {item(
        "shapes",
        <Square aria-hidden="true" />,
        t("canvasShapes"),
        () => {
          onOpenSheet(null);
          // A second tap with a draw tool armed disarms it; else the row opens or closes.
          if (drawArmed && !shapesOpen) onToolChange("select");
          else onToggleShapes();
        },
        !sheet && (shapesOpen || drawArmed),
        !hasCanvas || !canPlace,
      )}
      {item(
        "text",
        <Type aria-hidden="true" />,
        t("canvasText"),
        () => {
          onOpenSheet(null);
          if (shapesOpen) onToggleShapes();
          onToolChange(tool === "text" ? "select" : "text");
        },
        !sheet && tool === "text",
        !hasCanvas || !canPlace,
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            data-slot="canvas-touch-bar-item"
            data-bar-item="more"
            aria-pressed={!sheet && (tool === "pan" || (painting && tool !== "brush")) ? true : undefined}
            className={cn(
              "h-auto min-h-11 min-w-11 flex-1 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium",
              !sheet && (tool === "pan" || (painting && tool !== "brush")) && "bg-primary/15 text-foreground",
            )}
          >
            <Ellipsis aria-hidden="true" />
            {t("canvasMore")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
          {(
            [
              ["eraser", <Eraser key="i" aria-hidden="true" />, tStage("toolEraser")],
              ["fill", <PaintBucket key="i" aria-hidden="true" />, tStage("toolFill")],
              ["picker", <Pipette key="i" aria-hidden="true" />, tStage("toolPicker")],
            ] as const
          ).map(([paintTool, icon, label]) => (
            <DropdownMenuItem
              key={paintTool}
              className="min-h-11"
              disabled={!hasCanvas || !canPlace}
              data-bar-paint={paintTool}
              onClick={() => {
                onOpenSheet(null);
                if (shapesOpen) onToggleShapes();
                onToolChange(tool === paintTool ? "select" : paintTool);
              }}
            >
              {icon}
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            className="min-h-11"
            onClick={() => {
              onOpenSheet(null);
              onToolChange(tool === "pan" ? "select" : "pan");
            }}
          >
            <Hand aria-hidden="true" />
            {t("canvasPan")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" disabled={!canAddCanvas} onClick={onAddCanvas}>
            <Plus aria-hidden="true" />
            {tCanvas("add")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" disabled={!hasCanvas} onClick={() => open("source", "more")}>
            <Code aria-hidden="true" />
            {t("canvasSource")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Box>
  );
}
