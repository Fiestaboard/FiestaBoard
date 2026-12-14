"use client";

/**
 * The page editor's rich editor for a board whose character set draws more
 * than split-flap tiles — an LED matrix (an output plugin's board, such as a
 * Divoom Pixoo, or a FiestaPanel drawn as LEDs).
 *
 * It is FiestaUI's `TemplateEditor` given that board's character set, which
 * is what turns the extended markup on: it reads and writes colour spans
 * (`{{red:HOT}}`), block spans (`{{black/white:OPEN}}`) and icons
 * (`{{icon:sun}}`), offers through its toolbar ONLY the forms the set
 * supports, keeps typed lowercase when the set draws it (`mixedCase`), and
 * underlines every cell the set cannot draw as written. A split-flap board
 * never gets here: the page builder keeps its own editor for those, byte for
 * byte, so nothing about a Vestaboard page changes.
 *
 * This file only wires the app in — its catalog (the `templateEditor`
 * namespace, whose keys FiestaUI mirrors 1:1), the template variables, the
 * app's own variable picker and Home Assistant entity picker.
 */
import {
  Box,
  type CharacterSet,
  type ColorPickerLabels,
  type LineAlignment,
  type TemplateCanvasRegion,
  TemplateEditor,
  type TemplateEditorHandle,
  type TemplateEditorLabels,
  type TemplateEditorToolbarLabels,
  type TemplateEditorToolbarSlotProps,
  type ToolbarTemplateVariables,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { forwardRef, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef } from "react";

import { EditorTabletTools } from "@/components/editor-tablet-tools";
import { HomeAssistantEntityPicker } from "@/components/home-assistant-entity-picker";
import { useEditorToolbarPortal } from "@/hooks/use-editor-toolbar-portal";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTiptapHostBridge } from "@/hooks/use-tiptap-host-bridge";
import { useTranslations } from "@/i18n/translations";
import type { Code62Glyph, DeviceType } from "@/lib/api";
import { api } from "@/lib/api";

// The app's variable picker, lazily — the same chunk the app editor uses, so
// lucide's icon barrel stays out of the editor until the dropdown opens.
const VariablePickerContent = lazy(() =>
  import("@/components/tiptap-template-editor/components/VariablePickerContent").then((m) => ({
    default: m.VariablePickerContent,
  })),
);

/** The toolbar's string labels, every one of which the app's catalog carries under the same key. */
const TOOLBAR_STRING_KEYS = [
  "drawMode",
  "drawModeActive",
  "undo",
  "undoAriaLabel",
  "redo",
  "redoAriaLabel",
  "drawEraser",
  "drawCharacter",
  "cut",
  "cutAriaLabel",
  "copy",
  "copyAriaLabel",
  "paste",
  "pasteAriaLabel",
  "variables",
  "variablesNoVarsAvailable",
  "noVariablesAvailable",
  "homeAssistantEntities",
  "colors",
  "formatting",
  "insertFormula",
  "toggleWrap",
  "enableWrap",
  "disableWrap",
  "alignLeft",
  "alignCenter",
  "alignRight",
  "syncFromBoard",
  "syncFromBoardTooltip",
  "tools",
  "formula",
  "more",
  "textColor",
  "icon",
  "size",
  "brush",
  "drawDone",
  "align",
  "alignLeftShort",
  "alignCenterShort",
  "alignRightShort",
  "wrapLine",
  "clipboard",
  "colorsHint",
  "formattingHint",
] as const satisfies readonly (keyof TemplateEditorToolbarLabels)[];

export interface CharsetTemplateEditorProps {
  moreContent?: ReactNode;
  canvasRegions?: readonly TemplateCanvasRegion[];
  /**
   * L8-3 (07c 498:81611): a click on a canvas in Text selects it in place
   * (`select`: focus stays in the template); Enter, Space or a double-click
   * open it (`open`).
   */
  onCanvasActivate?: (id: string, how: "select" | "open") => void;
  /** The canvas selected in place: its region is outlined. */
  selectedCanvasId?: string | null;
  /** The target board's character set (resolved; an output plugin's own set included). */
  charset: CharacterSet;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  lineAlignments?: LineAlignment[];
  lineWrapEnabled?: boolean[];
  onLineAlignmentChange?: (lineIndex: number, alignment: LineAlignment) => void;
  onLineWrapChange?: (lineIndex: number, wrapEnabled: boolean) => void;
  boardWidth: number;
  boardLines: number;
  deviceType?: DeviceType;
  code62Glyph?: Code62Glyph;
  onSyncFromBoard?: () => void;
  syncFromBoardPending?: boolean;
  /**
   * The text tools are not offered: the page shows its Canvases surface, whose
   * own bar replaces them on touch (LED walk 1 · L1-4). The editor stays mounted.
   */
  toolsHidden?: boolean;
}

export const CharsetTemplateEditor = forwardRef<TemplateEditorHandle, CharsetTemplateEditorProps>(
  function CharsetTemplateEditor(
    {
      moreContent,
      canvasRegions,
      onCanvasActivate,
      selectedCanvasId = null,
      charset,
      value,
      onChange,
      placeholder,
      lineAlignments,
      lineWrapEnabled,
      onLineAlignmentChange,
      onLineWrapChange,
      boardWidth,
      boardLines,
      deviceType,
      code62Glyph,
      onSyncFromBoard,
      syncFromBoardPending,
      toolsHidden = false,
    },
    ref,
  ) {
    const touch = useMediaQuery("(max-width: 767px), (pointer: coarse)");
    const sheets = useMediaQuery("(max-width: 639px)");
    const hostRef = useRef<HTMLDivElement>(null);
    // How the last press on a canvas region came: a pointer's click count (1 a
    // click, 2 a double-click) or 0 from the keyboard (Enter, Space).
    const regionPressRef = useRef(0);
    // The kit's regions take no selection yet (LED-K): the host marks the one
    // selected in place, which the host's CSS outlines.
    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      for (const region of host.querySelectorAll<HTMLElement>(".template-canvas-region")) {
        if (region.dataset.canvasId === selectedCanvasId) region.setAttribute("data-selected", "");
        else region.removeAttribute("data-selected");
      }
    });
    const { editor, firstLine, lastLine } = useTiptapHostBridge(hostRef);
    const tabletTools = touch && !sheets && editor !== null && !toolsHidden;
    const t = useTranslations("templateEditor");
    const portalHost = useEditorToolbarPortal(touch && !toolsHidden, t("tools"));
    const tCanvas = useTranslations("canvasEditor");
    const { data: templateVars, isLoading } = useQuery({
      queryKey: ["template-variables"],
      queryFn: api.getTemplateVariables,
    });

    const labels = useMemo<Partial<TemplateEditorLabels>>(
      () => ({
        lineCount: (used, max) => t("lineCount", { used, max }),
        overLineLimit: (max) => t("overLineLimit", { max }),
        lastRow: (row) => t("lastRow", { row }),
        currentLine: (line) => t("currentLine", { line }),
        alignment: t("alignment"),
        alignLeft: t("alignLeft"),
        alignCenter: t("alignCenter"),
        alignRight: t("alignRight"),
        editorAriaLabel: t("editorAriaLabel"),
        charsetWarningsSummary: (count) => t("charsetWarningsSummary", { count }),
      }),
      [t],
    );

    const toolbarLabels = useMemo<Partial<TemplateEditorToolbarLabels>>(() => {
      const out: Partial<TemplateEditorToolbarLabels> = {};
      for (const key of TOOLBAR_STRING_KEYS) out[key] = t(key);
      const drawColors = t.raw("drawColors");
      if (drawColors && typeof drawColors === "object") {
        out.drawColors = drawColors as TemplateEditorToolbarLabels["drawColors"];
      }
      return out;
    }, [t]);

    const colorPickerLabels = useMemo<Partial<ColorPickerLabels>>(() => {
      const colorNames = t.raw("drawColors");
      return {
        ...(colorNames && typeof colorNames === "object"
          ? { colorNames: colorNames as ColorPickerLabels["colorNames"] }
          : {}),
        colorPickerAriaLabel: t("colorPickerAriaLabel"),
        colorOptionLabel: (name) => t("colorOptionLabel", { color: name }),
        heartCharacterAriaLabel: t("heartCharacterAriaLabel"),
        heartLabel: t("heartLabel"),
        insertHeartTooltip: t("insertHeartTooltip"),
        degreeCharacterAriaLabel: t("degreeCharacterAriaLabel"),
        degreeLabel: t("degreeLabel"),
        insertDegreeTooltip: t("insertDegreeTooltip"),
        textColors: t("textColors"),
        textColorOptionLabel: (name) => t("textColorOptionLabel", { color: name }),
        textColorHintSelection: t("textColorHintSelection"),
        textColorHintNext: t("textColorHintNext"),
        unlitTextColor: t("unlitTextColor"),
        blockColors: t("blockColors"),
        blockColorOptionLabel: (name) => t("blockColorOptionLabel", { color: name }),
        icons: t("icons"),
        iconOptionLabel: (icon) => t("iconOptionLabel", { icon }),
      };
    }, [t]);

    const hasHomeAssistant = Boolean(templateVars?.variables?.home_assistant);

    const toolbarProps: TemplateEditorToolbarSlotProps = {
      container: touch ? portalHost : undefined,
      size: touch ? "touch" : "default",
      layout: touch ? "docked" : "row",
      pickerPresentation: sheets ? "sheet" : "popover",
      moreContent,
      templateVariables: templateVars as ToolbarTemplateVariables | undefined,
      isLoadingVariables: isLoading,
      renderVariablePicker: ({ onInsert }) => (
        <Suspense fallback={null}>
          <VariablePickerContent onInsert={onInsert} autoFocusSearch={!touch} />
        </Suspense>
      ),
      entityPickerSlot: hasHomeAssistant
        ? ({ open, onClose, onSelect }) => (
            <HomeAssistantEntityPicker open={open} onClose={onClose} onSelect={onSelect} />
          )
        : undefined,
      labels: toolbarLabels,
      colorPickerLabels,
    };

    return (
      <Box
        ref={hostRef}
        data-slot="charset-editor-host"
        data-toolbar={tabletTools ? "tablet" : "kit"}
        className="[&_.template-canvas-region[data-selected]]:outline-2 [&_.template-canvas-region[data-selected]]:outline-primary"
        // A pointer press on a region keeps the caret in the template (498:81611).
        onMouseDownCapture={(event) => {
          if ((event.target as HTMLElement).closest(".template-canvas-region")) event.preventDefault();
        }}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest(".template-canvas-region")) regionPressRef.current = event.detail;
        }}
      >
        <TemplateEditor
          ref={ref}
          canvasRegions={canvasRegions}
          onCanvasActivate={
            onCanvasActivate
              ? (id) => onCanvasActivate(id, regionPressRef.current === 1 ? "select" : "open")
              : undefined
          }
          canvasLabels={{
            name: (id) => tCanvas("richRegionName", { id }),
            description: ({ id, area, text }) =>
              tCanvas(text === "flow" ? "richRegionFlow" : "richRegionHide", {
                id,
                row: area.row,
                lastRow: area.row + area.rows - 1,
                col: area.col,
                lastCol: area.col + area.cols - 1,
              }),
            hint: tCanvas("richRegionHint"),
            edit: (id) => tCanvas("selectCanvas", { id }),
            blocked: tCanvas("richRegionBlocked"),
          }}
          charset={charset}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          showAlignmentControls
          showToolbar={!tabletTools && !toolsHidden}
          lineAlignments={lineAlignments}
          lineWrapEnabled={lineWrapEnabled}
          onLineAlignmentChange={onLineAlignmentChange}
          onLineWrapChange={onLineWrapChange}
          boardWidth={boardWidth}
          boardLines={boardLines}
          deviceType={deviceType}
          code62Glyph={code62Glyph}
          onSyncFromBoard={onSyncFromBoard}
          syncFromBoardPending={syncFromBoardPending}
          labels={labels}
          toolbarProps={toolbarProps}
        />
        {tabletTools && (
          <EditorTabletTools
            {...toolbarProps}
            editor={editor}
            charset={charset}
            deviceType={deviceType}
            code62Glyph={code62Glyph}
            onSyncFromBoard={onSyncFromBoard}
            syncFromBoardPending={syncFromBoardPending}
            currentAlignment={lineAlignments?.[firstLine] ?? "left"}
            currentWrapEnabled={lineWrapEnabled?.[firstLine] ?? false}
            onAlignmentChange={(alignment) => {
              for (let line = firstLine; line <= Math.min(lastLine, boardLines - 1); line++)
                onLineAlignmentChange?.(line, alignment);
            }}
            onWrapToggle={() => {
              if (firstLine < boardLines) onLineWrapChange?.(firstLine, !(lineWrapEnabled?.[firstLine] ?? false));
            }}
          />
        )}
      </Box>
    );
  },
);
