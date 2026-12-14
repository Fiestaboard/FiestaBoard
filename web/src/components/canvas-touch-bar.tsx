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

/** The old editors' interim homes on the phone (canvas stage R2): a full-height sheet over the stage. */
export type InterimSheet = "layers" | "draw" | "shapes" | "source";

/**
 * The phone's bottom bar on a pixel board's Canvases surface (canvas stage A1,
 * Figma 4.11 / 4.17 / 4.20): Layers · Select · Brush · Shapes · Text · More.
 * More holds Pan, Add canvas and Source. Undo and Redo are on the stage itself,
 * always in sight (M4), not in More.
 *
 * Select is the stage's own tool. Until their replacements ship on the stage
 * (A2, B, C), Layers, Brush, Shapes, Text and Source open the existing editor
 * as a full-height sheet over the stage (R2), driven through the canvases
 * panel's handle: Brush picks the pad's brush, Text adds a text shape to the
 * active canvas and opens its fields.
 */
export function CanvasTouchBar({
  controls,
  tool,
  onToolChange,
  sheet,
  onOpenSheet,
  onAddCanvas,
  canAddCanvas,
  onAddText,
  hasCanvas = true,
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
  /** Add a text shape to the canvas `id`; false when it has no shapes to add to (a `source` canvas). */
  onAddText: (id: string) => boolean;
}) {
  const t = useTranslations("ledEditor");
  const tStage = useTranslations("canvasStage");
  const tCanvas = useTranslations("canvasEditor");
  const handle = () => controls?.current ?? null;

  const open = (next: InterimSheet, from: string = next) => {
    onOpenSheet(next, from);
    if (next === "draw" || next === "shapes" || next === "source") handle()?.showTab(next);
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
  const text = () => {
    const id = handle()?.activeId();
    const added = id ? onAddText(id) : false;
    open("shapes", "text");
    // Its fields, the text first (or the type picker when nothing could be added).
    requestAnimationFrame(() => {
      const editor = document.querySelector<HTMLElement>(
        '[data-slot="canvas-interim-sheet"] [data-testid^="canvas-editor-"]:not([hidden] *)',
      );
      const fields = editor?.querySelectorAll<HTMLInputElement>(
        '[role="list"] input[type="text"], [role="list"] input:not([type])',
      );
      const field = added
        ? fields?.[fields.length - 1]
        : editor?.querySelector<HTMLElement>(`[aria-label="${tCanvas("shapeType")}"]`);
      field?.scrollIntoView({ block: "nearest" });
      field?.focus({ preventScroll: true });
    });
  };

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
        () => open("layers"),
        sheet === "layers",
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
        () => open("shapes"),
        sheet === "shapes",
        !hasCanvas,
      )}
      {item("text", <Type aria-hidden="true" />, t("canvasText"), text, undefined, !hasCanvas)}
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
