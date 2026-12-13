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
import { Brush, Code, Ellipsis, Hand, Layers, Redo2, Square, Type, Undo2 } from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { createPortal } from "react-dom";

import type { CanvasesPanelHandle } from "@/components/canvas-editor/canvases-panel";
import { useMainContentLeft } from "@/hooks/use-main-content-left";
import { useTranslations } from "@/i18n/translations";

/** What the bar last chose: shown pressed until the next choice. */
type CanvasBarTool = "brush" | "shapes" | "text" | null;

/**
 * The phone's bottom bar on a pixel board's Canvases surface (LED walk 1 ·
 * L1-4; Figma 497:81282, the canvas set from 04b step 4 / 106:1741): Layers ·
 * Pan · Brush · Shapes · Text · More, in place of the text tools (Variables,
 * Text color, Icon, Size, Formula), which do nothing to a canvas.
 *
 * It drives the canvas form in `panel` through the controls the form already
 * has (its Draw / Shapes / Source tabs, the Tool rail's tools and Undo /
 * Redo), so a tap here and a tap there are the same step. Pan is the host's:
 * while it is on, a finger scrolls the pad instead of painting.
 *
 * Text adds a text shape to the selected canvas through the host's canvases
 * (`onAddText`) and opens its fields.
 *
 * With `controls` (the panel's handle) the bar sets the form's tab, tool,
 * Undo and Redo through it (FOLLOWUPS-WAVE2); without it, it falls back to
 * the form's DOM (the tab order and the Tool rail's `data-tool` / labels).
 *
 * The bar takes the text bar's box (L8-4): it starts at the content column's
 * left edge, right of the nav rail, on the text bar's layer.
 */
export function CanvasTouchBar({
  panel,
  controls,
  pan,
  onPanChange,
  onAddText,
}: {
  /** The canvases form (`page-editor-canvases-panel`). */
  panel: HTMLElement | null;
  /** The canvases panel's handle (`CanvasesPanel`'s ref). */
  controls?: RefObject<CanvasesPanelHandle | null>;
  pan: boolean;
  onPanChange: (pan: boolean) => void;
  /** Add a text shape to the canvas `id`; false when it has no shapes to add to (a `source` canvas). */
  onAddText: (id: string) => boolean;
}) {
  const t = useTranslations("ledEditor");
  const tRail = useTranslations("complexEditing");
  const tCanvas = useTranslations("canvasEditor");
  const [tool, setTool] = useState<CanvasBarTool>(null);
  const left = useMainContentLeft();
  const handle = () => controls?.current ?? null;

  /** The selected canvas's editor: the one whose tabs and rail the bar drives. */
  const editor = () => panel?.querySelector<HTMLElement>('[data-testid^="canvas-editor-"]') ?? null;
  const TAB_NAMES = ["draw", "shapes", "source"] as const;
  const tab = (index: number) => {
    handle()?.showTab(TAB_NAMES[index]);
    const tabs = editor()?.querySelectorAll<HTMLElement>('[role="tab"]');
    if (handle()) return tabs?.[index] ?? null;
    const target = tabs?.[index];
    target?.click();
    return target ?? null;
  };
  const rail = (selector: string) => editor()?.querySelector<HTMLElement>(`[data-slot="tool-rail"] ${selector}`);
  const reveal = (el: Element | null | undefined) => el?.scrollIntoView({ block: "nearest", behavior: "smooth" });

  const layers = () => {
    onPanChange(false);
    setTool(null);
    const list = panel?.querySelector<HTMLElement>('[data-testid="canvases-panel"]');
    list?.scrollIntoView({ block: "start", behavior: "smooth" });
    list?.querySelector<HTMLElement>("button, [tabindex='0']")?.focus({ preventScroll: true });
  };
  const brush = () => {
    onPanChange(false);
    setTool("brush");
    tab(0);
    handle()?.selectTool("brush");
    // The rail renders with its tab: after the tab has switched.
    requestAnimationFrame(() => {
      if (!handle()) rail('[data-tool="brush"]')?.click();
      // Its end above the bar (the pad's scroll margin is the bar's height).
      editor()?.querySelector('[data-testid="pixel-pad"]')?.scrollIntoView({ block: "end", behavior: "smooth" });
    });
  };
  const shapes = () => {
    onPanChange(false);
    setTool("shapes");
    reveal(tab(1));
  };
  const text = () => {
    onPanChange(false);
    setTool("text");
    // A text shape on the selected canvas, then its fields in Shapes, the text first.
    const id = handle() ? handle()!.activeId() : editor()?.dataset.testid?.replace(/^canvas-editor-/, "");
    const added = id ? onAddText(id) : false;
    tab(1);
    requestAnimationFrame(() => {
      const fields = editor()?.querySelectorAll<HTMLInputElement>(
        '[role="list"] input[type="text"], [role="list"] input:not([type])',
      );
      const field = added
        ? fields?.[fields.length - 1]
        : editor()?.querySelector<HTMLElement>(`[aria-label="${tCanvas("shapeType")}"]`);
      reveal(field);
      field?.focus({ preventScroll: true });
    });
  };
  const source = () => {
    onPanChange(false);
    setTool(null);
    reveal(tab(2));
  };
  const step = (which: "undo" | "redo") => {
    const controls = handle();
    if (controls) controls[which]();
    else rail(`button[aria-label="${tRail(which)}"]`)?.click();
  };

  const item = (
    key: string,
    icon: ReactNode,
    label: string,
    onClick: () => void,
    pressed: boolean | undefined = undefined,
  ) => (
    <Button
      key={key}
      type="button"
      variant="ghost"
      aria-pressed={pressed}
      onClick={onClick}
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

  const bar = (
    <Box
      role="toolbar"
      aria-label={t("canvasBarLabel")}
      data-slot="canvas-touch-bar"
      style={{ left }}
      className="fixed right-0 bottom-0 z-[var(--z-mobile-menu)] flex items-stretch gap-1 border-t bg-background px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
    >
      {item("layers", <Layers aria-hidden="true" />, t("canvasLayers"), layers)}
      {item("pan", <Hand aria-hidden="true" />, t("canvasPan"), () => onPanChange(!pan), pan)}
      {item("brush", <Brush aria-hidden="true" />, t("canvasBrush"), brush, !pan && tool === "brush")}
      {item("shapes", <Square aria-hidden="true" />, t("canvasShapes"), shapes, !pan && tool === "shapes")}
      {item("text", <Type aria-hidden="true" />, t("canvasText"), text, !pan && tool === "text")}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            data-slot="canvas-touch-bar-item"
            className="h-auto min-h-11 min-w-11 flex-1 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium"
          >
            <Ellipsis aria-hidden="true" />
            {t("canvasMore")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
          <DropdownMenuItem className="min-h-11" onClick={() => step("undo")}>
            <Undo2 aria-hidden="true" />
            {tRail("undo")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" onClick={() => step("redo")}>
            <Redo2 aria-hidden="true" />
            {tRail("redo")}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11" onClick={source}>
            <Code aria-hidden="true" />
            {t("canvasSource")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Box>
  );
  return typeof document === "undefined" ? bar : createPortal(bar, document.body);
}
