"use client";

import { Box, insertTemplateContent } from "@fiestaboard/ui";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import type { Editor } from "@tiptap/react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { buildMarkupGroups, rankVariableRows, type VariableRow, type VariableRowGroup } from "./variable-rows";
import { VariableKeyHints, variableOptionId, VariableRowList } from "./VariableRowList";

const GAP = 4;
const MARGIN = 8;

/**
 * Below the line when the list fits under it in the visible viewport (the
 * phone keyboard counts, via visualViewport), else above it (FABLE-2681 M2).
 */
export function placeInlineList(line: { top: number; bottom: number }, listHeight: number, viewportHeight: number) {
  const below = line.bottom + GAP;
  if (below + listHeight <= viewportHeight - MARGIN) return below;
  return Math.max(MARGIN, line.top - GAP - listHeight);
}

// Spaces inside the braces are the hub's too: `{{ date_time.year }}` (FABLE-2685).
const CLOSED_TOKEN = /\{\{\s*([A-Za-z0-9_.]+)\s*\}\}$/;

/** A `{{…}}` token that ends at an empty selection, as typed text. */
export function closedTokenBefore(state: EditorState): { from: number; to: number; text: string } | null {
  const { selection } = state;
  if (!selection.empty || !selection.$from.parent.isTextblock) return null;
  const { $from } = selection;
  // Chips read as one placeholder character, so none can be part of the token.
  const match = CLOSED_TOKEN.exec($from.parent.textBetween(0, $from.parentOffset, undefined, "￼"));
  return match ? { from: $from.pos - match[0].length, to: $from.pos, text: `{{${match[1]}}}` } : null;
}

/**
 * The variable list that opens after `{{` in the template (X-8): the picker's
 * rows at the caret, filtered by what follows. Enter or Tab replaces `{{query`
 * with the chip, as one undo step; Esc closes the list and keeps the text.
 * The template keeps focus throughout.
 */
export function InlineVariableSuggestion({ editor }: { editor: Editor | null }) {
  const t = useTranslations("variablePicker");
  const tEditor = useTranslations("templateEditor");
  const tCard = useTranslations("templateCard");
  const listId = useId();
  const { groups, templateVars } = useVariableCatalog();
  const [trigger, setTrigger] = useState<VariableTrigger | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  // Variables, then colour tiles and spacing, ranked as one flat list (M3, S7).
  const colorNames = tEditor.raw("drawColors") as Record<string, string> | undefined;
  const markup = useMemo(
    () =>
      buildMarkupGroups(templateVars, {
        colors: tEditor("toolColor"),
        spacing: tCard("spacing"),
        colorName: (color) => colorNames?.[color] ?? color,
      }),
    [templateVars, tEditor, tCard, colorNames],
  );
  const rows = useMemo(
    () => (trigger ? rankVariableRows([...groups, ...markup], trigger.query) : []),
    [groups, markup, trigger],
  );
  const rowGroups = useMemo<VariableRowGroup[]>(() => [{ plugin: "__inline", name: "", rows }], [rows]);
  // Every value the list can insert, by its token: a token typed out in full
  // and closed with `}}` becomes the same chip (FABLE-WALK-4 Y-1, X-8).
  const known = useMemo(
    () =>
      new Map(
        [...groups, ...markup].flatMap((group) =>
          group.rows.flatMap((row) => (typeof row.value === "string" ? [[row.value.toLowerCase(), row] as const] : [])),
        ),
      ),
    [groups, markup],
  );
  const knownRef = useRef(known);
  useEffect(() => {
    knownRef.current = known;
  });
  const active = rows.length ? Math.min(activeIndex, rows.length - 1) : -1;

  // The key handler reads the latest list through this ref. The token is
  // written only by sync() (on the editor's transaction), never from render:
  // a passive effect could otherwise put a stale token back (FABLE-2681 R1).
  const latest = useRef({ rows, active, trigger, placed: false });
  useEffect(() => {
    latest.current.rows = rows;
    latest.current.active = active;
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
      const { rows: current, active: index, trigger: open, placed } = latest.current;
      // An unplaced list is not seen, so it takes no keys (R1).
      if (!open || !placed || current.length === 0) return;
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
      latest.current.trigger = next;
      latest.current.placed = false;
      setTrigger(next);
      setActiveIndex(0);
    };
    editor.on("transaction", sync);
    // Y-1: the `}` that closes a typed `{{plugin.field}}` turns it into the chip.
    const closeToken = ({ transaction }: { transaction: Transaction }) => {
      const step = transaction.steps.length === 1 ? transaction.steps[0] : null;
      if (!(step instanceof ReplaceStep) || step.slice.content.textBetween(0, step.slice.content.size) !== "}") return;
      const token = closedTokenBefore(editor.state);
      const row = token && knownRef.current.get(token.text.toLowerCase());
      if (!token || !row) return;
      editor.chain().deleteRange({ from: token.from, to: token.to }).run();
      insertTemplateContent(editor, row.value);
    };
    editor.on("update", closeToken);
    // S2: a click elsewhere leaves the token as typed and closes the list.
    const onBlur = () => {
      if (latest.current.trigger) dismissVariableSuggestion(editor.view);
    };
    editor.on("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      editor.off("transaction", sync);
      editor.off("update", closeToken);
      editor.off("blur", onBlur);
      if (!editor.isDestroyed) editor.unregisterPlugin(variableSuggestionKey);
    };
  }, [editor]);

  const open = !!editor && !!trigger && rows.length > 0;

  // S6: while the list is open the template names it and its highlighted row.
  useEffect(() => {
    if (!open || !editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    dom.setAttribute("aria-expanded", "true");
    dom.setAttribute("aria-controls", listId);
    dom.setAttribute("aria-activedescendant", variableOptionId(listId, active));
    return () => {
      dom.removeAttribute("aria-expanded");
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-activedescendant");
    };
  }, [editor, open, listId, active]);

  // Placed after layout, from the list's real height, and again on scroll and
  // resize (the phone keyboard resizes the visual viewport).
  useLayoutEffect(() => {
    if (!open || !editor) return;
    // From the token this render shows (R1), not from a ref that may lag it.
    const token = trigger;
    const place = () => {
      const box = boxRef.current;
      if (!box || !token) return;
      let line: { left: number; top: number; bottom: number };
      try {
        line = editor.view.coordsAtPos(token.from);
      } catch {
        return;
      }
      const viewport = window.visualViewport;
      const height = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      box.style.left = `${Math.max(MARGIN, Math.min(line.left, window.innerWidth - box.offsetWidth - MARGIN))}px`;
      box.style.top = `${placeInlineList(line, box.offsetHeight, height)}px`;
      box.style.visibility = "visible";
      latest.current.placed = true;
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
    };
  }, [open, editor, trigger, rows.length]);

  if (!open) return null;
  return createPortal(
    <Box
      ref={boxRef}
      data-testid="inline-variable-suggestion"
      // Hidden until place() has put it in the viewport (R1).
      style={{ visibility: "hidden" }}
      className="fixed z-50 flex w-[min(400px,calc(100vw-16px))] flex-col overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg"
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
