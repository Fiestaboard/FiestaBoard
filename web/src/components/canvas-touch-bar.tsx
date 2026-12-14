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
import { Brush, Code, Ellipsis, Hand, Layers, MousePointer2, Plus, Square, Type } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import type { StageTool } from "@/components/canvas-editor/canvas-stage";
import type { CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import { useTranslations } from "@/i18n/translations";

/**
 * The old editors' interim homes on the phone (canvas stage R2): a full-height
 * sheet over the stage. Layers and shapes are on the stage itself since A2.
 */
export type InterimSheet = "draw" | "source";

/**
 * The phone's bottom bar on a pixel board's Canvases surface (canvas stage A1,
 * Figma 4.11 / 4.17 / 4.20): Layers · Select · Brush · Shapes · Text · More.
 * More holds Pan, Add canvas and Source. Undo and Redo are on the stage itself,
 * always in sight (M4), not in More.
 *
 * Select is the stage's own tool. Layers opens the Layers sheet under the
 * stage (A2, 4.16). Shapes opens the three-item Shapes row (Rectangle ·
 * Ellipse · Line) whose choice arms that tool, and Text arms the Text tool:
 * the next touch on the board draws or places (B). A second tap disarms.
 * Brush and Source still open their editor as a full-height sheet over the
 * stage (R2), driven through the canvases panel's handle.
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
  const brush = () => {
    open("draw", "brush");
    handle()?.selectTool("brush");
    // The pad in view in the sheet (FABLE-2706 must-fix 5), once the sheet has laid out.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document
          .querySelector('[data-slot="canvas-interim-sheet"] [data-testid="pixel-pad"]')
          ?.scrollIntoView({ block: "nearest" }),
      ),
    );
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
      {item("brush", <Brush aria-hidden="true" />, t("canvasBrush"), brush, sheet === "draw", !hasCanvas)}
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
            aria-pressed={!sheet && tool === "pan" ? true : undefined}
            className={cn(
              "h-auto min-h-11 min-w-11 flex-1 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium",
              !sheet && tool === "pan" && "bg-primary/15 text-foreground",
            )}
          >
            <Ellipsis aria-hidden="true" />
            {t("canvasMore")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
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
