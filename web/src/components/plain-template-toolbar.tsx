"use client";

import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EditorTool,
  Flex,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Stack,
  Text,
  ToolbarDropdown,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { Ellipsis, Palette, Redo2, Sigma, Type, Undo2, Variable } from "lucide-react";
import { lazy, type ReactElement, type ReactNode, Suspense, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { EditorAnchoredTool } from "@/components/editor-tablet-tools";
import { DisabledToolReasons } from "@/components/tiptap-template-editor/components/disabled-tool-reasons";
import { useEditorToolbarPortal } from "@/hooks/use-editor-toolbar-portal";
import { useMainContentLeft } from "@/hooks/use-main-content-left";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useVisualViewportBottom } from "@/hooks/use-visual-viewport-bottom";
import { useTranslations } from "@/i18n/translations";
import { EDITOR_SHORTCUTS, matchesShortcut } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

const VariablePickerContent = lazy(() =>
  import("@/components/tiptap-template-editor/components/VariablePickerContent").then((m) => ({
    default: m.VariablePickerContent,
  })),
);
const TemplateEditorToolbar = lazy(() =>
  import("@/components/tiptap-template-editor/components/TemplateEditorToolbar").then((m) => ({
    default: m.TemplateEditorToolbar,
  })),
);
const FormulaEditorPanel = lazy(() =>
  import("@/components/tiptap-template-editor/components/FormulaEditorPanel").then((m) => ({
    default: m.FormulaEditorPanel,
  })),
);

/** Same host variable catalog and kit overlays for plain templates and starters. */
export function PlainTemplateVariablePicker({
  trigger,
  onInsert,
  tooltip,
}: {
  trigger: ReactElement;
  onInsert: (text: string) => void;
  /** A kit tooltip on the trigger (the Plain toolbar's icon-only Variables, FABLE-2682). */
  tooltip?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inserted = useRef(false);
  const onOpenChange = (next: boolean) => {
    if (next) inserted.current = false;
    setOpen(next);
  };
  // Successful insertion owns the caret; ordinary dismissal returns to the opener.
  const finalFocus = () => (inserted.current ? false : triggerRef.current);
  const sheet = useMediaQuery("(max-width: 639px)");
  const touch = useMediaQuery("(max-width: 767px), (pointer: coarse)");
  const t = useTranslations("templateEditor");
  const content = (
    <Suspense fallback={null}>
      <VariablePickerContent
        autoFocusSearch={!touch}
        onInsert={(text) => {
          inserted.current = true;
          setOpen(false);
          onInsert(text);
        }}
      />
    </Suspense>
  );
  if (sheet)
    return (
      <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
        <SheetTrigger asChild ref={triggerRef}>
          {trigger}
        </SheetTrigger>
        <SheetContent side="bottom" grabber scrim={false} detents={["half", "full"]} finalFocus={finalFocus}>
          <SheetHeader>
            <SheetTitle>{t("variables")}</SheetTitle>
          </SheetHeader>
          {content}
        </SheetContent>
      </Sheet>
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild ref={triggerRef}>
              {trigger}
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild ref={triggerRef}>
          {trigger}
        </PopoverTrigger>
      )}
      {/* The picker sizes itself (400 px, min(560px, 70vh)) and scrolls its own list (X-8). */}
      <PopoverContent label={t("variables")} finalFocus={finalFocus} className="w-auto overflow-hidden p-0">
        {content}
      </PopoverContent>
    </Popover>
  );
}

/** H3 keeps template syntax tools while display-dependent tools explain why they disable. */
export function PlainTemplateToolbar({
  onInsert,
  moreContent,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  variant = "baseline",
  container,
  onCut,
  onCopy,
  onPaste,
  hasSelection = false,
  onFocus,
}: {
  onInsert: (text: string) => void;
  moreContent: ReactNode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  /**
   * `baseline`: a display of unknown type, whose tools depend on it (H3).
   * `plain`: the Plain editor (X-6, Figma 437:72279), on a fine pointer: the
   * rich toolbar's box keeps its tools, the ones that insert syntax live and
   * the rest disabled with "<Tool> works in Rich".
   */
  variant?: "baseline" | "plain" | "plainTouch";
  /** Where the `plain` toolbar goes: the rich toolbar's box in the toolbar row. */
  container?: Element | null;
  onCut?: () => void;
  onCopy?: () => void;
  onPaste?: () => void;
  /** The field has a selection: Cut and Copy are live (`plain`). */
  hasSelection?: boolean;
  /** Put focus back in the field (`plain`: a picker closed without a pick). */
  onFocus?: () => void;
}) {
  const t = useTranslations("templateEditor");
  const tCard = useTranslations("templateCard");
  const tTouch = useTranslations("editorTouch");
  const touch = useMediaQuery("(max-width: 767px), (pointer: coarse)");
  const sheets = useMediaQuery("(max-width: 639px)");
  const portal = useEditorToolbarPortal(touch, tTouch("editorTools"));
  const bottom = useVisualViewportBottom();
  const left = useMainContentLeft(touch);
  const reasonId = useId();
  const [formulaOpen, setFormulaOpen] = useState(false);
  const formulaTriggerRef = useRef<HTMLButtonElement>(null);
  const insertedFormula = useRef(false);
  // The labelled toolbar's Formula (Y-5) has no ref here: the dialog returns focus to whatever opened it.
  const formulaOpener = useRef<HTMLElement | null>(null);
  const openFormula = () => {
    insertedFormula.current = false;
    setFormulaOpen(true);
  };
  const tool = (label: string, icon: ReactNode, disabled = false) =>
    touch ? (
      <EditorTool label={label} icon={icon} disabled={disabled} aria-describedby={disabled ? reasonId : undefined} />
    ) : (
      <Button size="sm" variant="ghost" disabled={disabled} aria-describedby={disabled ? reasonId : undefined}>
        {icon}
        {label}
      </Button>
    );
  const formulaDialog = (
    <Dialog open={formulaOpen} onOpenChange={setFormulaOpen}>
      <DialogContent
        finalFocus={() =>
          insertedFormula.current ? false : (formulaTriggerRef.current ?? formulaOpener.current ?? false)
        }
        className="max-h-[90dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t("formula")}</DialogTitle>
        </DialogHeader>
        <Stack gap="2">
          <Suspense fallback={<Box />}>
            <FormulaEditorPanel
              mode="create"
              onConfirm={(expression) => {
                insertedFormula.current = true;
                setFormulaOpen(false);
                onInsert(`{{= ${expression} }}`);
              }}
            />
          </Suspense>
        </Stack>
      </DialogContent>
    </Dialog>
  );
  // Y-5: Formula's tooltip names its shortcut; in the Plain field it opens the same dialog.
  useEffect(() => {
    if (variant !== "plain") return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchesShortcut(event, EDITOR_SHORTCUTS.insertFormula)) return;
      const target = event.target as Element | null;
      if (!(target instanceof HTMLTextAreaElement) || !target.closest('[data-slot="page-editor-template-card"]'))
        return;
      event.preventDefault();
      formulaOpener.current = target;
      insertedFormula.current = false;
      setFormulaOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [variant]);
  if (variant === "plain") {
    // Y-5 (Figma 437:72279): the Rich toolbar itself, driving the field. The
    // same tools, names and places; Variable and Formula write syntax, the
    // rich-only tools stay focusable and say "<Tool> works in Rich".
    const rich = (tool: string) => t("worksInRich", { tool });
    return (
      <>
        {container && (
          <Suspense fallback={null}>
            <TemplateEditorToolbar
              editor={null}
              container={container}
              moreContent={moreContent}
              plain={{
                canUndo,
                canRedo,
                hasSelection,
                undo: () => onUndo?.(),
                redo: () => onRedo?.(),
                cut: () => onCut?.(),
                copy: () => onCopy?.(),
                paste: () => onPaste?.(),
                insert: onInsert,
                focus: () => onFocus?.(),
                openFormula: () => {
                  formulaOpener.current = document.activeElement as HTMLElement | null;
                  openFormula();
                },
                offReason: {
                  homeAssistant: rich(t("homeAssistantEntities")),
                  color: rich(t("toolColor")),
                  draw: rich(t("toolDraw")),
                  spacing: rich(tCard("spacing")),
                  wrap: rich(t("wrap")),
                  align: rich(t("align")),
                },
              }}
            />
          </Suspense>
        )}
        {formulaDialog}
      </>
    );
  }
  const toolbar = (
    <Flex
      role="group"
      aria-label={tTouch("editorTools")}
      align="center"
      gap={touch ? "0" : "1"}
      data-slot="editor-toolbar"
      data-size={touch ? "touch" : "default"}
      data-capabilities="plain-text"
      className={cn(
        "w-full border-border bg-card p-1",
        touch ? "fixed inset-x-0 z-[var(--z-mobile-menu)] border-t" : "flex-wrap rounded-lg border",
      )}
      style={touch ? { bottom, left, width: "auto" } : undefined}
    >
      {/* The same tool names as the rich toolbar at every width (FABLE-2681). */}
      <PlainTemplateVariablePicker trigger={tool(t("toolVariable"), <Variable />)} onInsert={onInsert} />
      {tool(t("toolColor"), <Palette />, true)}
      {/* "Spacing", as the rich toolbar calls the same menu (UX-2-4). */}
      {tool(tCard("spacing"), <Type />, true)}
      {touch ? (
        <EditorTool ref={formulaTriggerRef} label={t("formula")} icon={<Sigma />} onClick={openFormula} />
      ) : (
        <Button ref={formulaTriggerRef} size="sm" variant="ghost" onClick={openFormula}>
          <Sigma />
          {t("formula")}
        </Button>
      )}
      {touch ? (
        <>
          <EditorTool label={t("undoAriaLabel")} icon={<Undo2 />} disabled={!canUndo} onClick={onUndo} />
          <EditorTool label={t("redoAriaLabel")} icon={<Redo2 />} disabled={!canRedo} onClick={onRedo} />
        </>
      ) : (
        <>
          <Button size="sm" variant="ghost" disabled={!canUndo} onClick={onUndo}>
            <Undo2 />
            {t("undoAriaLabel")}
          </Button>
          <Button size="sm" variant="ghost" disabled={!canRedo} onClick={onRedo}>
            <Redo2 />
            {t("redoAriaLabel")}
          </Button>
        </>
      )}
      {sheets ? (
        <ToolbarDropdown label={t("more")} icon={<Ellipsis />} size={touch ? "touch" : "default"} presentation="sheet">
          {moreContent}
        </ToolbarDropdown>
      ) : (
        <EditorAnchoredTool label={t("more")} icon={<Ellipsis />}>
          {() => moreContent}
        </EditorAnchoredTool>
      )}
      <Text id={reasonId} size="xs" tone="muted" className={touch ? "sr-only" : undefined}>
        {variant === "plainTouch"
          ? [t("toolColor"), tCard("spacing")].map((tool) => t("worksInRich", { tool })).join(" · ")
          : tTouch("displayToolsUnavailable")}
      </Text>
    </Flex>
  );
  return (
    <>
      {touch ? portal && createPortal(toolbar, portal) : toolbar}
      {/* A disabled Undo or Redo says why on hover, as Word does (W-12). */}
      {!touch && (
        <DisabledToolReasons
          reasons={{ [t("undoAriaLabel")]: t("nothingToUndo"), [t("redoAriaLabel")]: t("nothingToRedo") }}
        />
      )}
      {formulaDialog}
    </>
  );
}
