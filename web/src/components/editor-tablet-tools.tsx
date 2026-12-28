"use client";

import {
  AVAILABLE_COLORS,
  Box,
  Button,
  ColorPickerContent,
  DEFAULT_TEMPLATE_EDITOR_TOOLBAR_LABELS,
  DrawCharPickerContent,
  EditorTool,
  FormattingPickerContent,
  insertTemplateContent,
  Popover,
  PopoverContent,
  PopoverTrigger,
  resolveCharacterSet,
  SegmentedControl,
  SegmentedControlItem,
  shownColorName,
  Switch,
  type TemplateEditorToolbarProps,
  VariablePickerContent,
} from "@fiestaboard/ui";
import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  Ellipsis,
  Eraser,
  Paintbrush,
  Palette,
  Pencil,
  Redo2,
  Scissors,
  Sigma,
  Sparkles,
  Type,
  Undo2,
  Variable,
} from "lucide-react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useMainContentLeft } from "@/hooks/use-main-content-left";
import { useVisualViewportBottom } from "@/hooks/use-visual-viewport-bottom";
import { applyColorSpan, readActiveBlockColor, readActiveTextColor } from "@/lib/led-color-span";
import { cn } from "@/lib/utils";

/** Labelled editor tool with the kit's collision and nested-portal handling. */
export function EditorAnchoredTool({
  label,
  icon,
  children,
  disabled = false,
  trigger = "tool",
}: {
  label: string;
  icon: ReactNode;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
  /** `tool`: the kit's icon over its word. `button`: the word on one line, as a header button (F8-5). */
  trigger?: "tool" | "button";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {trigger === "button" ? (
          <Button variant="outline" size="sm" className="shrink-0 px-3" disabled={disabled} aria-expanded={open}>
            {label}
          </Button>
        ) : (
          <EditorTool label={label} icon={icon} active={open} disabled={disabled} />
        )}
      </PopoverTrigger>
      <PopoverContent
        label={label}
        side="top"
        collisionBoundary={typeof document === "undefined" ? undefined : document.body}
        collisionPadding={8}
        className="max-h-[min(60dvh,var(--available-height))] overflow-y-auto p-3"
        data-testid="toolbar-dropdown-panel"
      >
        {({ close }) => children(close)}
      </PopoverContent>
    </Popover>
  );
}

/** The kit touch bar fixes every picker to a sheet. At >=640px the web
 * design instead pairs the same kit tools with anchored kit dropdowns. */
export function EditorTabletTools(props: TemplateEditorToolbarProps) {
  const { editor, templateVariables, charset, drawMode, onDrawModeToggle, onDrawBrushChange } = props;
  const labels = { ...DEFAULT_TEMPLATE_EDITOR_TOOLBAR_LABELS, ...props.labels };
  const set = charset ? resolveCharacterSet(charset) : null;
  const led = (props.capabilities ?? (set?.colorSpans || set?.font ? "led-text" : "split-flap")) === "led-text";
  const [entityOpen, setEntityOpen] = useState(false);
  const [history, setHistory] = useState({ undo: false, redo: false, selection: false });
  const bottom = useVisualViewportBottom();
  const left = useMainContentLeft(props.layout !== "row");
  useEffect(() => {
    if (!editor) return;
    const update = () =>
      setHistory({
        undo: editor.can().undo(),
        redo: editor.can().redo(),
        selection: editor.state.selection.from !== editor.state.selection.to,
      });
    update();
    editor.on("update", update);
    editor.on("selectionUpdate", update);
    return () => {
      editor.off("update", update);
      editor.off("selectionUpdate", update);
    };
  }, [editor]);
  const insert = (value: string) => {
    if (editor) insertTemplateContent(editor, value);
  };
  const undo = () => {
    if (history.undo) editor?.chain().focus().undo().run();
  };
  const redo = () => {
    if (history.redo) editor?.chain().focus().redo().run();
  };
  const dropdown = (label: string, icon: ReactNode, body: (close: () => void) => ReactNode, disabled = false) => (
    <EditorAnchoredTool label={label} icon={icon} disabled={disabled}>
      {body}
    </EditorAnchoredTool>
  );
  const colors = (kind: "colors" | "text" | "icon") =>
    dropdown(
      kind === "icon" ? labels.icon : kind === "text" ? labels.textColor : labels.colors,
      kind === "icon" ? <Sparkles /> : <Palette />,
      (close) => (
        <ColorPickerContent
          size="touch"
          deviceType={props.deviceType}
          code62Glyph={props.code62Glyph}
          charset={charset}
          labels={props.colorPickerLabels}
          tileColors={props.tileColors}
          sections={kind === "icon" ? ["icons"] : kind === "text" ? ["tiles", "textColors", "blockColors"] : undefined}
          onInsert={(value) => {
            insert(value);
            close();
          }}
          // Read when the picker opens: a colour waiting for the next typed
          // text re-renders nothing, so it is drawn pressed from here (#456).
          activeTextColor={set?.colorSpans ? readActiveTextColor(editor) : null}
          activeBlockColor={set?.blockSpans ? readActiveBlockColor(editor) : null}
          hasSelection={editor ? !editor.state.selection.empty : false}
          onInsertTextColor={
            set?.colorSpans
              ? (color) => {
                  if (editor) applyColorSpan(editor, { color, background: null });
                  close();
                }
              : undefined
          }
          onInsertBlockColor={
            set?.blockSpans
              ? ({ color, background }) => {
                  if (editor) applyColorSpan(editor, { color, background });
                  close();
                }
              : undefined
          }
          onInsertIcon={(icon) => {
            if (editor) insertTemplateContent(editor, `{{icon:${icon}}}`, { extendedMarkup: true });
            close();
          }}
        />
      ),
      kind === "icon"
        ? !set?.icons?.length
        : !(Object.keys(templateVariables?.colors ?? {}).length || set?.colorSpans || set?.blockSpans),
    );
  const clipboard = async (operation: "cut" | "copy" | "paste") => {
    if (!editor) return;
    editor.view.focus();
    try {
      if (operation === "paste") {
        const value = await navigator.clipboard.readText();
        if (value) insert(value);
      } else {
        const { from, to } = editor.state.selection;
        await navigator.clipboard.writeText(editor.state.doc.textBetween(from, to, "\n"));
        if (operation === "cut") editor.chain().focus().deleteSelection().run();
      }
    } catch {
      if (operation !== "paste") document.execCommand(operation);
    }
  };
  const historyTools = (
    <>
      <EditorTool icon={<Undo2 />} label={labels.undoAriaLabel} disabled={!history.undo} onClick={undo} />
      <EditorTool icon={<Redo2 />} label={labels.redoAriaLabel} disabled={!history.redo} onClick={redo} />
    </>
  );
  const entityAvailable = !!props.entityPickerSlot && !!templateVariables?.variables?.home_assistant;
  const tools = (
    <Box
      role="group"
      aria-label={labels.tools}
      data-slot="editor-toolbar"
      data-size="touch"
      data-capabilities={led ? "led-text" : "split-flap"}
      data-layout={props.layout ?? "docked"}
      className={cn(
        "flex w-full items-center border-t border-border bg-card px-1 py-1",
        props.layout !== "row" && "fixed inset-x-0 z-[var(--z-mobile-menu)]",
        props.className,
      )}
      style={props.layout !== "row" ? { bottom, left, width: "auto" } : undefined}
    >
      {drawMode ? (
        <>
          {dropdown(labels.brush, <Paintbrush />, (close) => (
            <Box className="flex flex-col gap-3">
              {(!set || set.tiles) && (
                <Box className="grid grid-cols-4 gap-2">
                  {AVAILABLE_COLORS.map((color) => (
                    <Button
                      key={color}
                      size="touch"
                      variant="outline"
                      onClick={() => {
                        onDrawBrushChange?.({ kind: "color", color });
                        close();
                      }}
                    >
                      {/* Named as the display shows it; the brush keeps the token. */}
                      {labels.drawColors[shownColorName(color, props.tileColors) as typeof color]}
                    </Button>
                  ))}
                </Box>
              )}
              <Button
                size="touch"
                variant="outline"
                onClick={() => {
                  onDrawBrushChange?.({ kind: "eraser" });
                  close();
                }}
              >
                <Eraser />
                {labels.drawEraser}
              </Button>
              <DrawCharPickerContent
                size="touch"
                current={props.drawBrush ?? { kind: "color", color: "red" }}
                deviceType={props.deviceType}
                code62Glyph={props.code62Glyph}
                charset={charset}
                labels={props.drawCharPickerLabels}
                onSelect={(brush) => {
                  onDrawBrushChange?.(brush);
                  close();
                }}
              />
            </Box>
          ))}
          {historyTools}
          <EditorTool icon={<Check />} label={labels.drawDone} onClick={onDrawModeToggle} />
        </>
      ) : (
        <>
          {dropdown(
            labels.variables,
            <Variable />,
            (close) => (
              <Suspense fallback={null}>
                {props.renderVariablePicker ? (
                  props.renderVariablePicker({
                    onInsert: (value) => {
                      insert(value);
                      close();
                    },
                  })
                ) : (
                  <VariablePickerContent
                    templateVariables={templateVariables}
                    isLoadingVariables={props.isLoadingVariables}
                    pluginManifests={props.pluginManifests}
                    isLoadingManifests={props.isLoadingManifests}
                    pluginDisplayData={props.pluginDisplayData}
                    resolveIcon={props.resolveIcon}
                    labels={props.variablePickerLabels}
                    onInsert={(value) => {
                      insert(value);
                      close();
                    }}
                  />
                )}
              </Suspense>
            ),
            !Object.keys(templateVariables?.variables ?? {}).length,
          )}
          {led ? (
            <>
              {colors("text")}
              {colors("icon")}
              {dropdown(labels.size, <Type />, (close) => props.renderSizePicker?.({ close }), !props.renderSizePicker)}
            </>
          ) : (
            <>
              {colors("colors")}
              {dropdown(labels.formatting, <Type />, (close) => (
                <Box className="flex flex-col gap-3">
                  {templateVariables?.formatting && (
                    <FormattingPickerContent
                      formatting={templateVariables.formatting}
                      labels={props.formattingPickerLabels}
                      tileColors={props.tileColors}
                      onInsert={(value) => {
                        insert(value);
                        close();
                      }}
                    />
                  )}
                  <SegmentedControl
                    size="touch"
                    aria-label={labels.align}
                    value={props.currentAlignment ?? "left"}
                    onValueChange={(value) => props.onAlignmentChange?.(value as "left" | "center" | "right")}
                  >
                    <SegmentedControlItem value="left">{labels.alignLeftShort}</SegmentedControlItem>
                    <SegmentedControlItem value="center">{labels.alignCenterShort}</SegmentedControlItem>
                    <SegmentedControlItem value="right">{labels.alignRightShort}</SegmentedControlItem>
                  </SegmentedControl>
                </Box>
              ))}
            </>
          )}
          <EditorTool
            icon={<Sigma />}
            label={labels.formula}
            onClick={() =>
              editor
                ?.chain()
                .focus()
                .insertContent({ type: "formula", attrs: { expression: "", autoOpen: true } })
                .run()
            }
          />
          {!led && historyTools}
          {dropdown(labels.more, <Ellipsis />, (close) => (
            <Box className="flex flex-col gap-3">
              {led && historyTools}
              <Box role="group" aria-label={labels.clipboard} className="flex gap-2">
                <Button variant="outline" size="touch" disabled={!history.selection} onClick={() => clipboard("cut")}>
                  <Scissors />
                  {labels.cutAriaLabel}
                </Button>
                <Button variant="outline" size="touch" disabled={!history.selection} onClick={() => clipboard("copy")}>
                  <Copy />
                  {labels.copyAriaLabel}
                </Button>
                <Button variant="outline" size="touch" disabled={!editor} onClick={() => clipboard("paste")}>
                  <ClipboardPaste />
                  {labels.pasteAriaLabel}
                </Button>
              </Box>
              {onDrawModeToggle && (
                <Button
                  variant="outline"
                  size="touch"
                  onClick={() => {
                    close();
                    onDrawModeToggle();
                  }}
                >
                  <Pencil />
                  {labels.drawMode}
                </Button>
              )}
              {props.onSyncFromBoard && (
                <Button
                  variant="outline"
                  size="touch"
                  loading={props.syncFromBoardPending}
                  onClick={props.onSyncFromBoard}
                >
                  <Download />
                  {labels.syncFromBoard}
                </Button>
              )}
              {entityAvailable && (
                <Button
                  variant="outline"
                  size="touch"
                  onClick={() => {
                    close();
                    setEntityOpen(true);
                  }}
                >
                  {labels.homeAssistantEntities}
                </Button>
              )}
              <label className="flex min-h-12 items-center justify-between gap-3">
                {labels.wrapLine}
                <Switch
                  size="touch"
                  aria-label={labels.wrapLine}
                  checked={props.currentWrapEnabled ?? false}
                  disabled={!props.onWrapToggle}
                  onCheckedChange={() => props.onWrapToggle?.()}
                />
              </label>
              {props.moreContent}
            </Box>
          ))}
        </>
      )}
      {props.trailing}
    </Box>
  );
  return (
    <>
      {typeof document !== "undefined" ? createPortal(tools, props.container ?? document.body) : tools}
      {entityAvailable &&
        props.entityPickerSlot?.({
          open: entityOpen,
          onClose: () => setEntityOpen(false),
          onSelect: (value) => requestAnimationFrame(() => insert(value)),
        })}
    </>
  );
}
