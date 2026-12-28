"use client";

import {
  AVAILABLE_COLORS,
  Box,
  type ColorPickerLabels,
  colorSwatchClassName,
  DrawCharPickerContent,
  Flex,
  FormattingPickerContent,
  getBoardColor,
  insertTemplateContent,
  resolveCode62Glyph,
  shownColorName,
  type TemplateEditorToolbarLabels,
  type TemplateEditorToolbarProps,
  Text,
  tileColor,
  type TilePalette,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import type { Editor } from "@tiptap/react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Brush,
  ClipboardPaste,
  Copy,
  Download,
  Eraser,
  Heart,
  House,
  Palette,
  Redo2,
  Scissors,
  Sigma,
  Thermometer,
  Type,
  Undo2,
  Variable,
  WrapText,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { EDITOR_SHORTCUTS, matchesShortcut } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

import { ToolbarDropdown } from "./ToolbarDropdown";

/** The strings this row adds to the kit's toolbar labels (X-7). */
export interface LabelledToolbarStrings {
  variable: string;
  color: string;
  draw: string;
  spacing: string;
  formula: string;
  wrap: string;
  colorsHint: string;
}

/**
 * The Plain field this row drives instead of the rich editor (FABLE-WALK-4
 * Y-5, Figma 437:72279): the same tools in the same places, the ones that
 * write syntax live and the rest focusable but off, saying why.
 */
export interface PlainToolbarTarget {
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  undo: () => void;
  redo: () => void;
  cut: () => void;
  copy: () => void;
  paste: () => void;
  insert: (text: string) => void;
  focus: () => void;
  /** Opens the formula dialog (the field has no inline formula chip). */
  openFormula: () => void;
  /** Why a rich-only tool is off, by tool ("Color works in Rich"). */
  offReason: Record<"homeAssistant" | "color" | "draw" | "spacing" | "wrap" | "align", string>;
}

type Props = Omit<TemplateEditorToolbarProps, "labels"> & {
  labels: TemplateEditorToolbarLabels;
  strings: LabelledToolbarStrings;
  /** Below 1024 px the header has no Export ▾ menu, so Import from board stays here. */
  showImport: boolean;
  /** Drive the Plain field instead of `editor` (Y-5). */
  plain?: PlainToolbarTarget;
};

/** The same text the kit's toolbar copies: the clipboard serializer's, chips included. */
function selectedText(editor: Editor) {
  const { view, state } = editor;
  const { from, to } = state.selection;
  const slice = typeof state.selection.content === "function" ? state.selection.content() : null;
  const serialized =
    slice && typeof view.someProp === "function"
      ? view.someProp("clipboardTextSerializer", (serialize) => serialize(slice, view))
      : undefined;
  return (serialized ?? state.doc.textBetween(from, to, "\n")).replaceAll("​", "");
}

const GROUP = "flex items-center overflow-hidden rounded-md border border-border bg-background";
const SEGMENT =
  "flex items-center justify-center px-2 py-1.5 transition-colors pointer-coarse:min-h-11 pointer-coarse:min-w-11";
const TOOL =
  "flex items-center justify-center gap-1 rounded-md border border-transparent p-1.5 text-sm font-medium transition-colors xl:has-[.tool-label]:px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11";

function Divider() {
  return <Box aria-hidden className="mx-1 h-6 w-px bg-border" />;
}

/** A toolbar button with a tooltip; `label` (if any) shows beside the icon from 1280 px. */
function Tool({
  name,
  tooltip = name,
  icon,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"button">, "children"> & {
  name: string;
  tooltip?: string;
  icon: ReactNode;
  label?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={name} data-toolbar-item="" className={className} {...props}>
          {icon}
          {label && (
            <Text as="span" className="tool-label hidden xl:inline">
              {label}
            </Text>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent>
        <Text>{tooltip}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One tab stop for the whole row, arrows inside (roving tabindex, 07c
 * 435:58992 "One tab stop"). Tab indexes are kept on the DOM, not in React
 * state, so a tool that mounts or disables never needs a re-render here.
 */
function useRovingTabStop(ref: React.RefObject<HTMLElement | null>) {
  const items = () =>
    Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("[data-toolbar-item]") ?? []).filter(
      (item) => !item.disabled,
    );
  useLayoutEffect(() => {
    const all = Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-toolbar-item]") ?? []);
    const enabled = items();
    const current = enabled.find((item) => item.tabIndex === 0 && item.dataset.rovingStop === "");
    const stop = current ?? enabled[0];
    for (const item of all) {
      item.tabIndex = item === stop ? 0 : -1;
      if (item === stop) item.dataset.rovingStop = "";
      else delete item.dataset.rovingStop;
    }
  });
  const moveTo = (item: HTMLElement | undefined) => {
    if (!item) return;
    for (const other of items()) {
      other.tabIndex = -1;
      delete other.dataset.rovingStop;
    }
    item.tabIndex = 0;
    item.dataset.rovingStop = "";
    item.focus();
  };
  return {
    onKeyDown: (event: React.KeyboardEvent) => {
      const list = items();
      const index = list.indexOf(event.target as HTMLButtonElement);
      if (index === -1) return;
      const next = {
        ArrowRight: list[(index + 1) % list.length],
        ArrowLeft: list[(index - 1 + list.length) % list.length],
        Home: list[0],
        End: list[list.length - 1],
      }[event.key];
      if (!next) return;
      event.preventDefault();
      moveTo(next);
    },
    onFocus: (event: React.FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.hasAttribute("data-toolbar-item") && target.tabIndex !== 0) moveTo(target);
    },
  };
}

/**
 * The Colors popover as one row (FABLE-2681 S3): eight swatches carrying the
 * digit that picks them, then the board's code-62 glyph (degree or heart), and
 * a one-line hint. Swatch classes and the glyph rule are the kit's.
 */
function ColorStrip({
  onInsert,
  deviceType,
  code62Glyph,
  labels,
  hint,
  tileColors,
}: {
  onInsert: (value: string) => void;
  /** How the target display draws its colour codes: swatches are drawn and named as it shows them. */
  tileColors?: TilePalette;
  deviceType?: TemplateEditorToolbarProps["deviceType"];
  code62Glyph?: TemplateEditorToolbarProps["code62Glyph"];
  labels?: Partial<ColorPickerLabels>;
  hint: string;
}) {
  const heart = resolveCode62Glyph(deviceType ?? "flagship", code62Glyph) === "heart";
  const name = (color: (typeof AVAILABLE_COLORS)[number]) => labels?.colorNames?.[color] ?? color;
  return (
    // A press on the strip's padding keeps focus where it is, so 1–8 still pick (FABLE-2685).
    <Box
      className="p-1.5"
      onMouseDown={(event: React.MouseEvent) => {
        if (!(event.target as Element).closest("button")) event.preventDefault();
      }}
    >
      <Flex role="listbox" aria-label={labels?.colorPickerAriaLabel} gap="1.5" align="center">
        {AVAILABLE_COLORS.map((color, index) => {
          // Drawn and named as the display shows it; the token inserted is unchanged.
          const shown = shownColorName(color, tileColors) as (typeof AVAILABLE_COLORS)[number];
          return (
            <Tooltip key={color}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  aria-label={labels?.colorOptionLabel?.(name(shown)) ?? name(shown)}
                  onClick={() => onInsert(`{{${color}}}`)}
                  className={colorSwatchClassName(shown, "default", "h-9 w-9 focus-ring tabular-nums")}
                >
                  {index + 1}
                </button>
              </TooltipTrigger>
              <TooltipContent>
                <Text>{name(shown)}</Text>
              </TooltipContent>
            </Tooltip>
          );
        })}
        <Box aria-hidden className="mx-0.5 h-6 w-px bg-border" />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              role="option"
              aria-selected={false}
              aria-label={heart ? labels?.heartCharacterAriaLabel : labels?.degreeCharacterAriaLabel}
              onClick={() => onInsert("°")}
              className="focus-ring flex h-9 w-9 items-center justify-center rounded-md border border-input bg-muted hover:bg-accent"
            >
              {heart ? <Heart className="size-4 fill-current text-board-red" /> : <Thermometer className="size-4" />}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            <Text>{heart ? labels?.insertHeartTooltip : labels?.insertDegreeTooltip}</Text>
          </TooltipContent>
        </Tooltip>
      </Flex>
      <Text size="xs" tone="muted" className="pt-1.5 whitespace-nowrap">
        {hint}
      </Text>
    </Box>
  );
}

/**
 * The desktop template toolbar (FABLE-WALK-3 X-7; 07c 435:58992 at 1440,
 * 437:60460 at 1024): undo · redo | cut · copy · paste | Variable, Home
 * Assistant, Color, Draw, Spacing, Formula | wrap | align. From 1280 px the
 * insert tools carry their label; below it they are icons with tooltips.
 * Import from board lives in the header's Export ▾ menu.
 *
 * Composed from kit pickers (colour swatches, FormattingPickerContent,
 * DrawCharPickerContent, insertTemplateContent): the kit's own toolbar row
 * draws every tool as a bare icon in a fixed order, which is what X-7 changes.
 * Touch keeps the kit's toolbar.
 */
export function LabelledTemplateToolbar({
  editor,
  currentAlignment = "left",
  currentWrapEnabled = false,
  onAlignmentChange,
  onWrapToggle,
  className,
  deviceType,
  code62Glyph,
  tileColors,
  onSyncFromBoard,
  syncFromBoardPending = false,
  drawMode = false,
  onDrawModeToggle,
  drawBrush,
  onDrawBrushChange,
  templateVariables,
  renderVariablePicker,
  entityPickerSlot,
  labels,
  colorPickerLabels,
  formattingPickerLabels,
  drawCharPickerLabels,
  trailing,
  strings,
  showImport,
  plain,
}: Props) {
  const rowRef = useRef<HTMLDivElement>(null);
  const roving = useRovingTabStop(rowRef);
  const [editState, setEditState] = useState({ undo: false, redo: false, selection: false });
  // Nothing to act on once the editor is gone, whatever it last reported.
  const canUndo = plain ? plain.canUndo : !!editor && editState.undo;
  const canRedo = plain ? plain.canRedo : !!editor && editState.redo;
  const hasSelection = plain ? plain.hasSelection : !!editor && editState.selection;
  const [pendingEntity, setPendingEntity] = useState<string | null>(null);
  const [entityOpen, setEntityOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const editorDom = useCallback(() => (editor && !editor.isDestroyed ? editor.view?.dom : null) ?? null, [editor]);
  const colorsRef = useRef<HTMLDivElement>(null);
  const brush = drawBrush ?? { kind: "color", color: "red" };

  useEffect(() => {
    if (!editor) return;
    const sync = () => {
      const { from, to } = editor.state.selection;
      setEditState({ undo: editor.can().undo(), redo: editor.can().redo(), selection: from !== to });
    };
    sync();
    editor.on("update", sync);
    editor.on("selectionUpdate", sync);
    return () => {
      editor.off("update", sync);
      editor.off("selectionUpdate", sync);
    };
  }, [editor]);

  const plainInsert = plain?.insert;
  const plainFocus = plain?.focus;
  const insert = useCallback(
    (text: string) => {
      if (plainInsert) plainInsert(text);
      else if (editor) insertTemplateContent(editor, text);
    },
    [editor, plainInsert],
  );
  const focusEditor = useCallback(() => (plainFocus ? plainFocus() : editor?.commands.focus()), [editor, plainFocus]);
  // An entity is inserted a frame after its dialog lets go of focus, so the
  // chip lands at the caret; unmounting first cancels it.
  useEffect(() => {
    if (pendingEntity === null) return;
    const frame = requestAnimationFrame(() => {
      setPendingEntity(null);
      insert(pendingEntity);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingEntity, insert]);

  // X-9 / FABLE-WALK-4 Y-10 (option C): while Colors is open, 1–8 pick a
  // colour (the order of the swatches) with focus in Colors. After any pick,
  // a swatch click or a digit, focus goes back to the Color button, so the
  // hint's "1–8 pick" stays true and a run keeps painting. A digit typed in
  // the template is text (FABLE-2681 M1): a click or focus in the template
  // closes Colors.
  const pickingRef = useRef(false);
  const pickColor = useCallback(
    (value: string) => {
      pickingRef.current = true;
      insert(value);
      // The editor's own focus lands a frame after the insert (TipTap focuses
      // in a rAF), so Color takes focus back after that (FABLE-2681 R2).
      const color = colorsRef.current?.querySelector<HTMLElement>("[aria-haspopup]");
      color?.focus();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          color?.focus();
          pickingRef.current = false;
        }),
      );
    },
    [insert],
  );
  // Only the focus a pick hands the template keeps Colors open.
  const keepOpenForPick = useCallback(() => (pickingRef.current ? editorDom() : null), [editorDom]);
  useEffect(() => {
    if (!colorsOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const target = event.target as HTMLElement;
      if (!colorsRef.current?.contains(target)) return;
      if (!/^[1-8]$/.test(event.key)) {
        // FABLE-2685 should-fix 2: on the Color button (where a pick leaves
        // focus) any other key ends the run: Colors closes as focus goes back
        // to the template, and the key is typed there.
        if (!target.hasAttribute("aria-haspopup") || !editor || editor.isDestroyed) return;
        event.preventDefault();
        event.stopPropagation();
        editor.view.focus();
        editor.commands.insertContent(event.key);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      pickColor(`{{${AVAILABLE_COLORS[Number(event.key) - 1]}}}`);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [colorsOpen, pickColor, editor]);

  const cut = async () => {
    if (plain) return hasSelection && plain.cut();
    if (!editor || !hasSelection) return;
    editor.view.focus();
    const text = selectedText(editor);
    try {
      await navigator.clipboard.writeText(text);
      editor.chain().focus().deleteSelection().run();
    } catch {
      document.execCommand("cut");
    }
  };
  const copy = async () => {
    if (plain) return hasSelection && plain.copy();
    if (!editor || !hasSelection) return;
    editor.view.focus();
    const text = selectedText(editor);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      document.execCommand("copy");
    }
  };
  const paste = async () => {
    if (plain) return plain.paste();
    if (!editor) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) editor.chain().focus().insertContent(text).run();
    } catch {
      editor.commands.focus();
    }
  };

  const hasVariables = !!templateVariables?.variables && Object.keys(templateVariables.variables).length > 0;
  const hasColors = !!templateVariables?.colors && Object.keys(templateVariables.colors).length > 0;
  const hasFormatting = !!templateVariables?.formatting && Object.keys(templateVariables.formatting).length > 0;
  const hasEntities = !!entityPickerSlot && !!templateVariables?.variables?.home_assistant;
  const drawColorName = (color: (typeof AVAILABLE_COLORS)[number]) => labels.drawColors?.[color] ?? color;
  // Plain (Y-5): a rich-only tool keeps its place, its name and its Tab stop,
  // and says why it is off (`aria-disabled`, so the reason shows on focus too).
  const off = (name: string, reason: string, icon: ReactNode, className: string, label?: string) => (
    <Tool
      name={name}
      tooltip={reason}
      icon={icon}
      label={label}
      aria-disabled
      className={cn(className, "cursor-not-allowed opacity-60")}
    />
  );

  const history = (
    <Box className={GROUP}>
      <Tool
        name={labels.undoAriaLabel}
        tooltip={labels.undo}
        icon={<Undo2 className="size-4" />}
        disabled={!canUndo}
        onClick={() => (plain ? plain.undo() : editor?.chain().focus().undo().run())}
        className={cn(
          SEGMENT,
          "border-r border-border",
          canUndo ? "hover:bg-muted/50" : "opacity-60 cursor-not-allowed",
        )}
      />
      <Tool
        name={labels.redoAriaLabel}
        tooltip={labels.redo}
        icon={<Redo2 className="size-4" />}
        disabled={!canRedo}
        onClick={() => (plain ? plain.redo() : editor?.chain().focus().redo().run())}
        className={cn(SEGMENT, canRedo ? "hover:bg-muted/50" : "opacity-60 cursor-not-allowed")}
      />
    </Box>
  );

  const draw = plain
    ? off(labels.drawMode, plain.offReason.draw, <Brush className="size-4" />, TOOL, strings.draw)
    : onDrawModeToggle && (
        <Tool
          name={drawMode ? labels.drawModeActive : labels.drawMode}
          icon={<Brush className="size-4" />}
          label={strings.draw}
          data-testid="draw-mode-toggle"
          aria-pressed={drawMode}
          onClick={onDrawModeToggle}
          className={cn(TOOL, drawMode ? "bg-primary text-primary-foreground" : "hover:bg-muted/50")}
        />
      );

  return (
    <TooltipProvider skipDelayDuration={0}>
      <Box
        ref={rowRef}
        role="toolbar"
        aria-label={labels.tools}
        aria-orientation="horizontal"
        onKeyDownCapture={(event) => {
          // Z-5: Esc from a tool goes back to the template (Alt+F10 came here),
          // before the tool's tooltip takes the key. While drawing, Esc is
          // Draw's (it finishes drawing) and goes on to the page.
          if (
            !drawMode &&
            matchesShortcut(event.nativeEvent, EDITOR_SHORTCUTS.closePicker) &&
            (event.target as HTMLElement).hasAttribute("data-toolbar-item") &&
            editor &&
            !editor.isDestroyed
          ) {
            event.preventDefault();
            event.stopPropagation();
            editor.view.focus();
          }
        }}
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
        className={cn("flex flex-wrap items-center gap-1 rounded-t-md border bg-background p-2", className)}
      >
        {history}
        <Divider />
        {drawMode ? (
          <>
            {AVAILABLE_COLORS.map((color) => {
              const selected = brush.kind === "color" && brush.color === color;
              // Drawn and named as the display shows it; the brush keeps the token.
              const shown = shownColorName(color, tileColors) as (typeof AVAILABLE_COLORS)[number];
              return (
                <Tool
                  key={color}
                  name={drawColorName(shown)}
                  data-testid={`draw-color-${color}`}
                  aria-pressed={selected}
                  onClick={() => onDrawBrushChange?.({ kind: "color", color })}
                  icon={
                    <Text
                      as="span"
                      className="block size-4 rounded-sm border border-border/50"
                      style={{ backgroundColor: tileColor(color, tileColors) }}
                    />
                  }
                  className={cn(TOOL, selected ? "ring-2 ring-primary" : "hover:bg-muted/50")}
                />
              );
            })}
            <Tool
              name={labels.drawEraser}
              data-testid="draw-color-eraser"
              aria-pressed={brush.kind === "eraser"}
              onClick={() => onDrawBrushChange?.({ kind: "eraser" })}
              icon={<Eraser className="size-4" />}
              className={cn(TOOL, brush.kind === "eraser" ? "ring-2 ring-primary bg-muted/70" : "hover:bg-muted/50")}
            />
            <ToolbarDropdown
              label={labels.drawCharacter}
              data-testid="draw-char-dropdown"
              returnFocus={focusEditor}
              className={cn(brush.kind === "char" && "ring-2 ring-primary")}
              icon={
                brush.kind === "char" ? (
                  <Text
                    as="span"
                    size="xs"
                    className="flex size-4 items-center justify-center rounded-sm border border-border font-mono leading-none"
                  >
                    {brush.char}
                  </Text>
                ) : (
                  <Type className="size-4" />
                )
              }
            >
              {(close) => (
                <DrawCharPickerContent
                  current={brush}
                  deviceType={deviceType}
                  code62Glyph={code62Glyph}
                  labels={drawCharPickerLabels}
                  onSelect={(next) => {
                    onDrawBrushChange?.(next);
                    close();
                  }}
                />
              )}
            </ToolbarDropdown>
            <Divider />
          </>
        ) : (
          <>
            <Box className={GROUP}>
              <Tool
                name={labels.cutAriaLabel}
                tooltip={labels.cut}
                icon={<Scissors className="size-4" />}
                disabled={!hasSelection}
                onClick={cut}
                className={cn(
                  SEGMENT,
                  "border-r border-border",
                  hasSelection ? "hover:bg-muted/50" : "opacity-60 cursor-not-allowed",
                )}
              />
              <Tool
                name={labels.copyAriaLabel}
                tooltip={labels.copy}
                icon={<Copy className="size-4" />}
                disabled={!hasSelection}
                onClick={copy}
                className={cn(
                  SEGMENT,
                  "border-r border-border",
                  hasSelection ? "hover:bg-muted/50" : "opacity-60 cursor-not-allowed",
                )}
              />
              <Tool
                name={labels.pasteAriaLabel}
                tooltip={labels.paste}
                icon={<ClipboardPaste className="size-4" />}
                onClick={paste}
                className={cn(SEGMENT, "hover:bg-muted/50")}
              />
            </Box>
            <Divider />
            {hasVariables ? (
              <ToolbarDropdown
                label={strings.variable}
                showLabel
                returnFocus={focusEditor}
                icon={<Variable className="size-4" />}
              >
                {(close) =>
                  renderVariablePicker?.({
                    onInsert: (text) => {
                      insert(text);
                      close();
                    },
                  })
                }
              </ToolbarDropdown>
            ) : (
              <Tool
                name={labels.variablesNoVarsAvailable}
                tooltip={labels.noVariablesAvailable}
                icon={<Variable className="size-4" />}
                label={strings.variable}
                disabled
                className={cn(TOOL, "cursor-not-allowed text-muted-foreground opacity-60")}
              />
            )}
            {hasEntities &&
              plain &&
              off(labels.homeAssistantEntities, plain.offReason.homeAssistant, <House className="size-4" />, TOOL)}
            {hasEntities && !plain && (
              <>
                <Tool
                  name={labels.homeAssistantEntities}
                  data-testid="home-assistant-entity-button"
                  icon={<House className="size-4" />}
                  onClick={() => setEntityOpen(true)}
                  className={cn(TOOL, "hover:bg-muted/50")}
                />
                {entityPickerSlot?.({
                  open: entityOpen,
                  onClose: () => setEntityOpen(false),
                  onSelect: setPendingEntity,
                })}
              </>
            )}
            {hasColors &&
              plain &&
              off(strings.color, plain.offReason.color, <Palette className="size-4" />, TOOL, strings.color)}
            {hasColors && !plain && (
              <Box ref={colorsRef} className="contents">
                <ToolbarDropdown
                  label={strings.color}
                  showLabel
                  returnFocus={focusEditor}
                  onOpenChange={setColorsOpen}
                  closeOnTabOut
                  // Only the focus a pick hands the template keeps it open; any
                  // other focus there, or anywhere else, closes it (Y-10 C, R2).
                  keepOpenWithin={keepOpenForPick}
                  icon={<Palette className="size-4" />}
                >
                  {/* X-9: picking keeps it open, as the phone sheet does. S3: one
                      numbered row, so it covers only the card's header line. */}
                  <ColorStrip
                    onInsert={pickColor}
                    deviceType={deviceType}
                    code62Glyph={code62Glyph}
                    labels={colorPickerLabels}
                    hint={strings.colorsHint}
                    tileColors={tileColors}
                  />
                </ToolbarDropdown>
              </Box>
            )}
          </>
        )}
        {/* Draw sits at one place in the tree in both modes, so the toggle the
            user pressed is the element that comes back pressed. */}
        {draw}
        {!drawMode && (
          <>
            {hasFormatting &&
              plain &&
              off(strings.spacing, plain.offReason.spacing, <Type className="size-4" />, TOOL, strings.spacing)}
            {hasFormatting && !plain && (
              <ToolbarDropdown
                label={strings.spacing}
                showLabel
                returnFocus={focusEditor}
                icon={<Type className="size-4" />}
              >
                {(close) => (
                  <FormattingPickerContent
                    formatting={templateVariables?.formatting}
                    labels={formattingPickerLabels}
                    tileColors={tileColors}
                    onInsert={(text) => {
                      insert(text);
                      close();
                    }}
                  />
                )}
              </ToolbarDropdown>
            )}
            <Tool
              name={labels.insertFormula}
              icon={<Sigma className="size-4" />}
              label={strings.formula}
              onClick={() =>
                plain
                  ? plain.openFormula()
                  : editor
                      ?.chain()
                      .focus()
                      .insertContent({ type: "formula", attrs: { expression: "", autoOpen: true } })
                      .run()
              }
              className={cn(TOOL, "hover:bg-muted/50")}
            />
            <Divider />
            {plain ? (
              off(strings.wrap, plain.offReason.wrap, <WrapText className="size-4" />, TOOL)
            ) : (
              <Tool
                name={strings.wrap}
                tooltip={currentWrapEnabled ? labels.disableWrap : strings.wrap}
                icon={<WrapText className="size-4" />}
                aria-pressed={currentWrapEnabled}
                onClick={onWrapToggle}
                className={cn(TOOL, currentWrapEnabled ? "bg-primary text-primary-foreground" : "hover:bg-muted/50")}
              />
            )}
            <Box className={GROUP}>
              {(
                [
                  ["left", labels.alignLeft, <AlignLeft key="l" className="size-4" />],
                  ["center", labels.alignCenter, <AlignCenter key="c" className="size-4" />],
                  ["right", labels.alignRight, <AlignRight key="r" className="size-4" />],
                ] as const
              ).map(([alignment, name, icon]) =>
                plain ? (
                  <Box key={alignment} className="contents">
                    {off(
                      name,
                      plain.offReason.align,
                      icon,
                      cn(SEGMENT, alignment === "center" && "border-x border-border"),
                    )}
                  </Box>
                ) : (
                  <Tool
                    key={alignment}
                    name={name}
                    icon={icon}
                    aria-pressed={currentAlignment === alignment}
                    onClick={() => onAlignmentChange?.(alignment)}
                    className={cn(
                      SEGMENT,
                      alignment === "center" && "border-x border-border",
                      currentAlignment === alignment ? "bg-primary text-primary-foreground" : "hover:bg-muted/50",
                    )}
                  />
                ),
              )}
            </Box>
            {showImport && onSyncFromBoard && !plain && (
              <Tool
                name={labels.syncFromBoard}
                tooltip={labels.syncFromBoardTooltip}
                icon={<Download className={cn("size-4", syncFromBoardPending && "animate-pulse")} />}
                disabled={syncFromBoardPending}
                onClick={onSyncFromBoard}
                className={cn(TOOL, "hover:bg-muted/50", syncFromBoardPending && "opacity-60 cursor-not-allowed")}
              />
            )}
          </>
        )}
        {trailing != null && <Box className="ml-auto flex shrink-0 items-center">{trailing}</Box>}
      </Box>
    </TooltipProvider>
  );
}
