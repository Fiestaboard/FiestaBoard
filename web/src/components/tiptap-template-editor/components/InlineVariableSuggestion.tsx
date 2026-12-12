"use client";

import { Box, insertTemplateContent } from "@fiestaboard/ui";
import type { Editor } from "@tiptap/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useTranslations } from "@/i18n/translations";

import {
  activeVariableTrigger,
  createVariableSuggestionPlugin,
  dismissVariableSuggestion,
  variableSuggestionKey,
  type VariableTrigger,
} from "../extensions/variable-suggestion";
import { useVariableCatalog } from "./use-variable-catalog";
import { filterVariableGroups, type VariableRow } from "./variable-rows";
import { flattenVariableRows, VariableKeyHints, VariableRowList } from "./VariableRowList";

/**
 * The variable list that opens after `{{` in the template (X-8): the picker's
 * rows at the caret, filtered by what follows. Enter or Tab replaces `{{query`
 * with the chip, as one undo step; Esc closes the list and keeps the text.
 * The template keeps focus throughout.
 */
export function InlineVariableSuggestion({ editor }: { editor: Editor | null }) {
  const t = useTranslations("variablePicker");
  const listId = useId();
  const { groups } = useVariableCatalog();
  const [trigger, setTrigger] = useState<VariableTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const rowGroups = useMemo(() => (trigger ? filterVariableGroups(groups, trigger.query) : []), [groups, trigger]);
  const rows = useMemo(() => flattenVariableRows(rowGroups), [rowGroups]);
  const active = rows.length ? Math.min(activeIndex, rows.length - 1) : -1;

  // The plugin's key handler reads the latest list through this ref.
  const latest = useRef({ rows, active, trigger });
  useEffect(() => {
    latest.current = { rows, active, trigger };
  });

  const pick = (row: VariableRow) => {
    const open = latest.current.trigger;
    if (!editor || !open) return;
    editor.chain().focus().deleteRange({ from: open.from, to: open.to }).run();
    insertTemplateContent(editor, row.value);
  };
  const pickRef = useRef(pick);
  useEffect(() => {
    pickRef.current = pick;
  });

  useEffect(() => {
    // Tests and hosts may hand a stand-in editor; only a live one takes plugins.
    if (!editor || typeof editor.registerPlugin !== "function" || editor.isDestroyed) return;
    editor.registerPlugin(createVariableSuggestionPlugin());
    // Ahead of the editor: its editorProps.handleKeyDown turns Enter into a
    // line break before any plugin hears it, so the list listens in the capture
    // phase and keeps the keys it uses from reaching the editor at all.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || !editor.view.dom.contains(event.target as Node)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const { rows: current, active: index, trigger: open } = latest.current;
      if (!open || current.length === 0) return;
      let used = true;
      switch (event.key) {
        case "ArrowDown":
        case "ArrowUp":
          setActiveIndex((index + (event.key === "ArrowDown" ? 1 : -1) + current.length) % current.length);
          break;
        case "Enter":
        case "Tab":
          if (event.shiftKey) used = false;
          else pickRef.current(current[index]);
          break;
        case "Escape":
          dismissVariableSuggestion(editor.view);
          break;
        default:
          used = false;
      }
      if (used) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    // A new token or a new query starts on its first match.
    const sync = () => {
      const next = activeVariableTrigger(editor.state);
      const previous = latest.current.trigger;
      if (previous?.from === next?.from && previous?.to === next?.to && previous?.query === next?.query) return;
      latest.current = { ...latest.current, trigger: next };
      setTrigger(next);
      setActiveIndex(0);
    };
    editor.on("transaction", sync);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      editor.off("transaction", sync);
      if (!editor.isDestroyed) editor.unregisterPlugin(variableSuggestionKey);
    };
  }, [editor]);

  if (!editor || !trigger || rows.length === 0) return null;
  let coords: { left: number; bottom: number };
  try {
    coords = editor.view.coordsAtPos(trigger.from);
  } catch {
    return null;
  }
  const left = Math.max(8, Math.min(coords.left, window.innerWidth - 408));
  return createPortal(
    <Box
      data-testid="inline-variable-suggestion"
      className="fixed z-50 flex w-[min(400px,calc(100vw-16px))] flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg"
      style={{ left, top: coords.bottom + 4 }}
    >
      <VariableRowList
        listId={listId}
        label={t("listLabel")}
        groups={rowGroups}
        showGroups={false}
        activeIndex={active}
        onActiveIndexChange={setActiveIndex}
        onPick={pick}
        // Six 36 px rows, then the list scrolls (07c 437:60907).
        className="max-h-[224px] min-h-0"
      />
      <VariableKeyHints escape={t("hintKeepText")} />
    </Box>,
    document.body,
  );
}
