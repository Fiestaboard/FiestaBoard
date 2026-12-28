"use client";

import {
  type ColorPickerLabels,
  DEFAULT_TEMPLATE_EDITOR_TOOLBAR_LABELS,
  TemplateEditorToolbar as KitToolbar,
  type TemplateEditorToolbarLabels,
  type TemplateEditorToolbarProps,
  type ToolbarTemplateVariables,
  useKbdPlatform,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { createPortal } from "react-dom";

import { EditorTabletTools } from "@/components/editor-tablet-tools";
import { HomeAssistantEntityPicker } from "@/components/home-assistant-entity-picker";
import { useEditorToolbarPortal } from "@/hooks/use-editor-toolbar-portal";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTranslations } from "@/i18n/translations";
import { api } from "@/lib/api";
import { chordText, EDITOR_SHORTCUTS, primaryChord } from "@/lib/editor-shortcuts";

import { useEditorTileColors } from "../tile-colors-context";
import type { DrawBrush } from "../utils/draw-mode";
import { DisabledToolReasons } from "./disabled-tool-reasons";
import { InlineVariableSuggestion } from "./InlineVariableSuggestion";
import { LabelledTemplateToolbar, type PlainToolbarTarget } from "./LabelledTemplateToolbar";

const VariablePickerContent = lazy(() =>
  import("./VariablePickerContent").then((m) => ({ default: m.VariablePickerContent })),
);

/** Host data and translations; all toolbar presentation belongs to the kit. */
export function TemplateEditorToolbar(
  props: Omit<TemplateEditorToolbarProps, "drawBrush" | "onDrawBrushChange"> & {
    drawBrush?: DrawBrush;
    onDrawBrushChange?: (brush: DrawBrush) => void;
    /** The Plain field's toolbar (Y-5): the same labelled row, driving a textarea. Fine pointer only. */
    plain?: PlainToolbarTarget;
  },
) {
  const t = useTranslations("templateEditor");
  const tFormatting = useTranslations("formattingPicker");
  const contextTileColors = useEditorTileColors();
  const touch = useMediaQuery("(max-width: 767px), (pointer: coarse)");
  const sheets = useMediaQuery("(max-width: 639px)");
  // From 1024 px the header's Export ▾ menu carries Import from board (X-7).
  const headerExportMenu = useMediaQuery("(min-width: 1024px)");
  const portalHost = useEditorToolbarPortal(touch, t("tools"));
  const { data, isLoading } = useQuery({ queryKey: ["template-variables"], queryFn: api.getTemplateVariables });
  const tCard = useTranslations("templateCard");
  const platform = useKbdPlatform();
  // Every desktop tooltip names its shortcut, "Undo (⌘Z)" (UX-2-3). Where the
  // kit has a separate aria-label (undo, redo, cut, copy, paste) the name stays
  // plain; Insert formula and Exit drawing mode use one string for both, so
  // their names carry the chord until the kit takes a `shortcut` (KIT-ASKS).
  // Touch tools are labelled buttons with no keyboard.
  const withKeys = (label: string, chord: readonly string[]) =>
    touch ? label : tCard("withShortcut", { label, keys: chordText(chord, platform) });
  const labels = {
    ...(Object.fromEntries(
      Object.keys(DEFAULT_TEMPLATE_EDITOR_TOOLBAR_LABELS).map((key) => [
        key,
        key === "drawColors" ? t.raw(key) : t(key),
      ]),
    ) as unknown as TemplateEditorToolbarLabels),
    undo: withKeys(t("undoAriaLabel"), primaryChord(EDITOR_SHORTCUTS.undo)),
    redo: withKeys(t("redoAriaLabel"), primaryChord(EDITOR_SHORTCUTS.redo)),
    cut: withKeys(t("cutAriaLabel"), ["Mod", "X"]),
    copy: withKeys(t("copyAriaLabel"), ["Mod", "C"]),
    paste: withKeys(t("pasteAriaLabel"), ["Mod", "V"]),
    insertFormula: withKeys(t("insertFormula"), primaryChord(EDITOR_SHORTCUTS.insertFormula)),
    drawModeActive: withKeys(t("drawModeActive"), primaryChord(EDITOR_SHORTCUTS.exitDrawMode)),
    // The T menu holds Fill space and Fill space repeat: "Spacing", not "Formatting" (UX-2-4).
    formatting: tCard("spacing"),
    // One vocabulary at every width (FABLE-2681): the desktop row's names from
    // 07c 435:58992 are the touch tools' names too.
    variables: t("toolVariable"),
    colors: t("toolColor"),
    wrapLine: t("wrapOntoRowsBelow"),
    toggleWrap: t("wrapOntoRowsBelow"),
  };
  const toolbarProps: TemplateEditorToolbarProps = {
    ...props,
    // How the target display draws its colour codes, from the editor's host.
    tileColors: props.tileColors ?? contextTileColors,
    drawBrush:
      props.drawBrush?.kind === "color"
        ? { kind: "color", color: props.drawBrush.color === "filled" ? "black" : props.drawBrush.color }
        : props.drawBrush,
    onDrawBrushChange: (brush) => {
      if (brush.kind !== "icon") props.onDrawBrushChange?.(brush);
    },
    templateVariables: data as ToolbarTemplateVariables | undefined,
    isLoadingVariables: isLoading,
    renderVariablePicker: ({ onInsert }) => (
      <Suspense fallback={null}>
        {/* Touch: open on the groups; the keyboard comes up when search is tapped (BB-B-21). */}
        <VariablePickerContent onInsert={onInsert} autoFocusSearch={!touch} />
      </Suspense>
    ),
    entityPickerSlot: data?.variables?.home_assistant
      ? ({ open, onClose, onSelect }) => <HomeAssistantEntityPicker open={open} onClose={onClose} onSelect={onSelect} />
      : undefined,
    labels,
    colorPickerLabels: {
      colorNames: t.raw("drawColors") as ColorPickerLabels["colorNames"],
      colorPickerAriaLabel: t("colorPickerAriaLabel"),
      colorOptionLabel: (name) => t("colorOptionLabel", { color: name }),
      heartCharacterAriaLabel: t("heartCharacterAriaLabel"),
      heartLabel: t("heartLabel"),
      insertHeartTooltip: t("insertHeartTooltip"),
    },
    formattingPickerLabels: {
      noFormattingAvailable: tFormatting("noFormattingAvailable"),
      back: tFormatting("back"),
      selectColor: tFormatting("selectColor"),
      orCustomPattern: tFormatting("orCustomPattern"),
      use: tFormatting("use"),
      colorNames: t.raw("drawColors") as ColorPickerLabels["colorNames"],
      colorOptionLabel: (color) => t("colorOptionLabel", { color }),
    },
    drawCharPickerLabels: {
      characters: t("drawCharacter"),
      degree: t("degreeCharacterAriaLabel"),
      heart: t("heartCharacterAriaLabel"),
      icons: t("icons"),
      iconLabel: (icon) => t("iconOptionLabel", { icon }),
    },
    container: touch ? portalHost : props.container,
    size: touch ? "touch" : "default",
    layout: touch ? "docked" : "row",
    pickerPresentation: sheets ? "sheet" : "popover",
  };
  const toolbar =
    !touch || props.plain ? (
      <LabelledTemplateToolbar
        {...toolbarProps}
        plain={props.plain}
        labels={labels}
        showImport={!headerExportMenu}
        strings={{
          variable: t("toolVariable"),
          color: t("toolColor"),
          draw: t("toolDraw"),
          spacing: tCard("spacing"),
          formula: t("formula"),
          wrap: t("wrapOntoRowsBelow"),
          colorsHint: t("colorsPopoverHint"),
        }}
      />
    ) : sheets ? (
      <KitToolbar {...toolbarProps} />
    ) : (
      <EditorTabletTools {...toolbarProps} />
    );
  // X-6: while drawing, a tool the palette sets aside says how to get it back.
  const finishDrawing = (tool: string) => t("finishDrawingToUse", { tool });
  const drawReasons = props.drawMode
    ? Object.fromEntries(
        [
          t("cutAriaLabel"),
          t("copyAriaLabel"),
          t("pasteAriaLabel"),
          t("variables"),
          t("colors"),
          tCard("spacing"),
          // The labelled desktop toolbar's names (W5-B2).
          t("toolVariable"),
          t("toolColor"),
        ]
          .map((tool) => [tool, finishDrawing(tool)])
          .concat([[labels.insertFormula, finishDrawing(t("formula"))]]),
      )
    : {};
  // A disabled Undo or Redo says why on hover, as Word does (W-12); touch has no hover.
  const reasons = touch ? null : (
    <DisabledToolReasons
      reasons={{
        ...drawReasons,
        [t("undoAriaLabel")]: t("nothingToUndo"),
        [t("redoAriaLabel")]: t("nothingToRedo"),
      }}
    />
  );
  return (
    <>
      {!touch && props.container ? createPortal(toolbar, props.container) : toolbar}
      {reasons}
      {/* `{{` in the template opens the variable list at the caret (X-8). */}
      {!props.drawMode && <InlineVariableSuggestion editor={props.editor} />}
    </>
  );
}
