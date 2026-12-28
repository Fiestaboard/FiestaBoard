/**
 * TipTap Template Editor
 * Unified rich-text editor for Vestaboard templates.
 * Supports variable line counts (6 for Flagship, 3 for Note) via boardLines prop.
 */
"use client";

import { Extension } from "@tiptap/core";
import { closeHistory, redoDepth, undoDepth } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode, Slice } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { AlignCenter, AlignLeft, AlignRight } from "lucide-react";
import {
  forwardRef,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Code62Glyph, DeviceType } from "@/lib/api";
import {
  applyWrapPlans,
  boardWrapRows,
  deriveRowBands,
  GUTTER_GAP,
  GUTTER_NUMBERS,
  type MeasuredLine,
  measuredNowWidth,
  type MeasuredWidth,
  templateGrid,
  type TemplateRowsState,
  usedLineCount,
  wrapPlan,
} from "@/lib/complex-editing";
import { EDITOR_SHORTCUTS, matchesShortcut } from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

import { BoardWrap, boardWrapSettings, sameBoardWrap, setBoardWrap } from "./extensions/board-wrap";
import { TouchedChip, touchedChipAt } from "./extensions/chip-caret-line";
import { ColorTileNode } from "./extensions/color-tile-node";
import { FillSpaceNode } from "./extensions/fill-space-node";
import { FormulaNode } from "./extensions/formula-node";
import { LineNavigation } from "./extensions/line-navigation";
import { OverflowCut, setOverflowCut } from "./extensions/overflow-cut";
import { SingleParagraphDoc } from "./extensions/single-paragraph-doc";
import { TrailingNewline } from "./extensions/trailing-newline";
import { VariableNode } from "./extensions/variable-node";
import { WrappedTextNode } from "./extensions/wrapped-text-node";
import { CHIP_OPENER } from "./node-views/chip-click";
import { EditorTileColors } from "./tile-colors-context";
import { BOARD_LINES, BOARD_WIDTH } from "./utils/constants";
import type { CellPaint, DrawBrush } from "./utils/draw-mode";
import { brushToCell } from "./utils/draw-mode";
import { parsePastedText, parseTemplateSimple, serializeTemplateSimple } from "./utils/serialization";
import { buildStrokeTransaction } from "./utils/stroke-transaction";
import {
  deletePastBoardTransaction,
  enterIntent,
  enterTransaction,
  isEmptyTemplateDoc,
  lastContentEnd,
  padToBoardRows,
  templateStart,
} from "./utils/template-rows";
export type LineAlignment = "left" | "center" | "right";
import {
  Box,
  Flex,
  Text,
  type TilePalette,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";

import { useWrapLines } from "@/components/complex-editing/use-wrap-lines";
import { useFormulaIdeBridge } from "@/components/formula-ide/formula-ide-context";
import { useTranslations } from "@/i18n/translations";

import { ChipReadout, type TouchedChipInfo } from "./components/ChipReadout";
import { BAND_LABEL_FONT, bandLabel, TemplateBandLane } from "./components/TemplateBandLane";
import { TemplateEditorToolbar } from "./components/TemplateEditorToolbar";
import { TemplateCardPlaceholder } from "./template-card-placeholder";
import { rowTileCounts } from "./utils/length-calculator";

/** A single painted board cell within a stroke, in row/col board coordinates. */
export interface StrokePaint {
  row: number;
  col: number;
}

/** Imperative handle exposed via ref for draw-mode's cell-painting flow. */
export interface TipTapTemplateEditorHandle {
  /** Applies one stroke as ONE undo step. Returns affected row indices. */
  applyStroke(paints: StrokePaint[], brush: DrawBrush): number[];
  undo(): void;
  redo(): void;
  /**
   * Replaces the whole template as ONE undo step (Import from board…,
   * DD-W167), reported like a stroke through onDrawHistoryEvent so the host
   * can swap its per-row alignment/wrap with it. False when there is no editor.
   */
  replaceTemplate(text: string): boolean;
  /**
   * Wraps one-based lines with the wrap plan, as one undo step that pushes the
   * lines below down (X-1: the overflow card's Wrap). `measure` gives a line with
   * variables the card's measured width, so it pushes too (Y-7). False when
   * there is no editor.
   */
  wrapLines(lines: number[], measure?: MeasuredWidth): boolean;
  /**
   * Deletes every line after the board's last row as one undo step (F6-3's
   * `Delete lines 7–8`, FABLE-2689 Must-fix 2). False when there is no editor
   * or nothing past the board.
   */
  deletePastLines(): boolean;
}

/**
 * Reported through onDrawHistoryEvent whenever an undo/redo crosses a
 * history step, on any path (imperative handle, keyboard, toolbar).
 * `stroke` is true when the step crossed was a draw-mode paint stroke
 * (applyStroke), so the host can restore/re-force per-row metadata that
 * lives outside the ProseMirror document.
 */
export interface DrawHistoryEvent {
  action: "undo" | "redo";
  stroke: boolean;
}

/** A Wrap that moved rows (X-1): its history event's depth and the host's row metadata around it. */
interface WrapStep {
  depth: number;
  before: TemplateRowsState<LineAlignment>;
  after: TemplateRowsState<LineAlignment>;
}

/** Inline atom node types that this editor renders as click-targets. Excludes
 *  hardBreak so a click resolving to a line break doesn't jump the caret past it. */
const CUSTOM_INLINE_ATOMS = new Set(["variable", "colorTile", "fillSpace", "formula", "wrappedText"]);

/** A new, empty formula chip at the caret that opens its editor, as the toolbar's Formula does. */
function insertFormulaAtCaret(view: EditorView): void {
  const formula = view.state.schema.nodes.formula;
  if (!formula) return;
  view.dispatch(
    view.state.tr.replaceSelectionWith(formula.create({ expression: "", autoOpen: true })).scrollIntoView(),
  );
}

/**
 * Serialize a TipTap slice to template string format
 * Used for clipboard operations (copy/paste/cut)
 */
function serializeSliceToTemplate(slice: Slice | null | undefined): string {
  try {
    if (!slice || !slice.content || slice.content.size === 0) {
      return "";
    }

    let text = "";

    // Iterate over the fragment using ProseMirror's forEach method. A slice
    // that spans the whole paragraph (Select all) holds the paragraph itself:
    // its inline content is the template; without this the copy fell back to
    // ProseMirror's plain text, caret anchors and all (BB-E-14).
    const inline =
      slice.content.childCount === 1 && slice.content.firstChild?.type.name === "paragraph"
        ? slice.content.firstChild.content
        : slice.content;
    inline.forEach((node) => {
      if (!node || !node.type) {
        return;
      }

      try {
        if (node.type.name === "text") {
          // The caret anchors (U+200B) are the editor's, not the template's (BB-E-14).
          text += (node.text || "").replace(/\u200B/g, "");
        } else if (node.type.name === "variable") {
          const { pluginId, field, filters } = node.attrs || {};
          const filterStr =
            filters && filters.length > 0
              ? filters.map((f: { name: string; arg?: string }) => `|${f.name}${f.arg ? ":" + f.arg : ""}`).join("")
              : "";
          text += `{{${pluginId || ""}.${field || ""}${filterStr}}}`;
        } else if (node.type.name === "colorTile") {
          text += `{{${node.attrs?.color || ""}}}`;
        } else if (node.type.name === "fillSpace") {
          const repeatChar = node.attrs?.repeatChar;
          if (repeatChar && repeatChar !== " ") {
            text += `{{fill_space_repeat:${repeatChar}}}`;
          } else {
            text += `{{fill_space}}`;
          }
        } else if (node.type.name === "wrappedText") {
          text += `{{${node.attrs?.text || ""}|wrap}}`;
        } else if (node.type.name === "formula") {
          text += `{{= ${node.attrs?.expression || ""} }}`;
        } else if (node.type.name === "hardBreak") {
          text += "\n";
        }
      } catch (error) {
        console.warn("Error serializing node:", error);
      }
    });

    return text;
  } catch (error) {
    console.warn("Error in serializeSliceToTemplate:", error);
    return "";
  }
}

/**
 * A copied slice without the caret anchors (U+200B): ProseMirror writes both
 * clipboard flavours from it, so rich targets (Docs, Mail, Slack) that read
 * text/html get the template's text too, not invisible characters (BB-E-14).
 */
function stripCaretAnchors(fragment: Fragment): Fragment {
  const nodes: PMNode[] = [];
  fragment.forEach((node) => {
    if (node.isText) {
      const text = (node.text ?? "").replace(/\u200B/g, "");
      if (text) nodes.push(node.type.schema.text(text, node.marks));
      return;
    }
    nodes.push(node.copy(stripCaretAnchors(node.content)));
  });
  return Fragment.from(nodes);
}

interface TipTapTemplateEditorProps {
  value: string; // Template string with lines separated by \n
  onChange: (value: string) => void;
  onFocus?: () => void;
  placeholder?: string;
  className?: string;
  showAlignmentControls?: boolean;
  onLineAlignmentChange?: (lineIndex: number, alignment: LineAlignment) => void;
  lineAlignments?: LineAlignment[]; // Array of alignments per line
  onLineWrapChange?: (lineIndex: number, wrapEnabled: boolean) => void;
  lineWrapEnabled?: boolean[]; // Array of wrap states per line
  showToolbar?: boolean; // Show toolbar at top (default: true)
  boardWidth?: number; // Characters per line (default: 22 for flagship)
  boardLines?: number; // Total lines (default: 6 for flagship)
  onLineCountChange?: (lineCount: number) => void; // Reports current line count for validation
  deviceType?: DeviceType; // Device type for device-specific features
  code62Glyph?: Code62Glyph; // Which flap the target board's code-62 slot carries (issue #1657)
  /** How the target display draws its colour codes (`boardTileColors`): tiles and swatches are drawn as it shows them. */
  tileColors?: TilePalette;
  onSyncFromBoard?: () => void; // Callback to populate template from current board display
  syncFromBoardPending?: boolean; // True while the sync mutation is in flight
  drawMode?: boolean; // True while draw mode is active (dims the card and makes it read-only, X-6)
  onDrawModeToggle?: () => void; // Toggle draw mode on/off
  drawBrush?: DrawBrush; // Currently selected draw brush (color, eraser, or stamp character)
  onDrawBrushChange?: (brush: DrawBrush) => void; // Change the draw brush
  onDrawHistoryEvent?: (event: DrawHistoryEvent) => void; // Undo/redo crossed a history step (stroke or not)
  toolbarContainer?: Element | null;
  toolbarMoreContent?: ReactNode;
  toolbarTrailing?: ReactNode; // Pinned to the toolbar row's right end (the "? All shortcuts" hint)
  /** Room to keep around the caret when it scrolls into view: what docked bars cover (BB-B-5). */
  scrollMargin?: { top: number; bottom: number };
  /**
   * The card header's leading content (the "Template" title and the mode
   * switch, Figma 184:159319 / 53:137378). The header's trailing meta, the
   * line count and the caret, is the editor's own.
   */
  cardTitle?: ReactNode;
  /** Content for the card's quiet area under the rows (a new page's starter row, W-9). */
  cardFooter?: ReactNode;
  /** The board's name, for a wrap the board has no rows for (`Kitchen has 6 rows · this needs 7`). */
  boardName?: string | null;
  /**
   * Keep a caption line free under the last row, in every mode, so the host's
   * Draw caption (`Drawing on the board · Esc to finish`) never covers a row
   * and entering Draw moves nothing (X-6, FABLE-2682).
   */
  reserveCaptionLine?: boolean;
  /** One-based lines the hub measured past the board's width (the overflow card's): only these get the cut mark (Y-1). */
  cutLines?: readonly number[];
  /**
   * Draw the data bands (a variable's or formula's rows) in the card's gutter,
   * with Move up / Move down / Duplicate (C37; FABLE-WALK-4 Y-4, 445:69216).
   * The host applies a move to its rows.
   */
  rowBands?: { onChange: (next: TemplateRowsState<LineAlignment>) => void };
  /**
   * The rows the preview shows: a wrapping line with variables draws the rest
   * of its value from them, read-only, in the rows it flows into (Y-7).
   */
  previewRows?: readonly string[] | null;
  /** The shown render's H5 line report: what a line with variables measures today (FABLE-2687 A). */
  previewLineReports?: readonly MeasuredLine[] | null;
}

/** Marks the row push an edit's wrap plan made, so it does not plan again (Z-5). */
const WRAP_RERUN = "templateWrapRerun";

/** A 16 px fade on each side the text column clips (FABLE-2685 M3). */
function clipMask({ left, right }: { left: boolean; right: boolean }): string | undefined {
  if (!left && !right) return undefined;
  return `linear-gradient(to right, ${left ? "transparent, black 16px" : "black"}, ${right ? "black calc(100% - 16px), transparent" : "black"})`;
}

/** Columns the card's ruler names: 1, every tenth, and the board's last (07c 445:69216). */
export function rulerColumns(cols: number): number[] {
  const ticks = [1];
  for (let c = 10; c < cols; c += 10) ticks.push(c);
  if (cols > 1) ticks.push(cols);
  return ticks;
}

/** What the card's last row reads for a chip node (F6-1). */
function touchedInfo(node: PMNode): TouchedChipInfo | null {
  if (node.type.name === "formula") {
    const expression = String(node.attrs.expression ?? "");
    return expression ? { kind: "formula", source: expression } : null;
  }
  const { pluginId, field, filters } = node.attrs as {
    pluginId: string;
    field: string;
    filters?: { name: string; arg?: string }[];
  };
  const path = `${pluginId}.${field}`;
  const source = [path, ...(filters ?? []).map((f) => `${f.name}${f.arg ? `:${f.arg}` : ""}`)].join("|");
  return { kind: "variable", path, source };
}

/** The caret as a one-based line and column; atoms count as one column, as the caret steps over them. */
export interface CaretPosition {
  line: number;
  column: number;
}

/** Where the selection head sits in the template's single paragraph. */
export function caretPosition(state: EditorState): CaretPosition {
  const head = state.selection.$head;
  const paragraph = head.parent;
  const offset = head.parentOffset;
  let line = 1;
  let column = 1;
  paragraph.forEach((child, childOffset) => {
    if (childOffset >= offset) return;
    if (child.type.name === "hardBreak") {
      line++;
      column = 1;
    } else if (child.isText) {
      const before = (child.text ?? "").slice(0, offset - childOffset);
      column += before.replace(/\u200B/g, "").length;
    } else {
      column++;
    }
  });
  return { line, column };
}

/**
 * Single TipTap editor for template lines
 */
export const TipTapTemplateEditor = forwardRef<TipTapTemplateEditorHandle, TipTapTemplateEditorProps>(
  function TipTapTemplateEditor(
    {
      value,
      onChange,
      onFocus,
      placeholder = "Type text or insert variables...",
      className,
      showAlignmentControls = true,
      onLineAlignmentChange,
      lineAlignments,
      onLineWrapChange,
      lineWrapEnabled,
      showToolbar = true,
      boardWidth = BOARD_WIDTH,
      boardLines = BOARD_LINES,
      onLineCountChange,
      deviceType,
      code62Glyph,
      tileColors,
      onSyncFromBoard,
      syncFromBoardPending = false,
      drawMode = false,
      onDrawModeToggle,
      drawBrush,
      onDrawBrushChange,
      onDrawHistoryEvent,
      toolbarTrailing,
      toolbarMoreContent,
      toolbarContainer,
      scrollMargin,
      cardTitle,
      cardFooter,
      boardName,
      reserveCaptionLine = false,
      cutLines,
      rowBands,
      previewRows,
      previewLineReports,
    },
    ref,
  ) {
    const t = useTranslations("templateEditor");
    const tCard = useTranslations("templateCard");
    const tComplex = useTranslations("complexEditing");
    // The rows area's content width and the template font's advance, for the
    // cell grid a board wider than 22 columns gets (Y-4).
    const rowsAreaRef = useRef<HTMLDivElement | null>(null);
    const advanceProbeRef = useRef<HTMLSpanElement | null>(null);
    const [areaMetrics, setAreaMetrics] = useState({ width: 0, advance: 0, label: 0 });
    // F6-8: the longest band label, measured in the lane's type, sets the lane's width.
    const bandLabelProbeRef = useRef<HTMLSpanElement | null>(null);
    // The text column's sideways scroll, which the ruler follows, and which
    // sides it clips (FABLE-2685 M3: the clipped side fades, the ruler pins
    // the board's last column).
    const [rowsScrollLeft, setRowsScrollLeft] = useState(0);
    const [rowsClip, setRowsClip] = useState({ left: false, right: false });
    const rowsRef = useRef<HTMLDivElement | null>(null);
    const updateRowsClip = useCallback(() => {
      const el = rowsRef.current;
      if (!el) return;
      const left = el.scrollLeft > 1;
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
      setRowsScrollLeft(el.scrollLeft);
      setRowsClip((current) => (current.left === left && current.right === right ? current : { left, right }));
    }, []);
    // The caret readout in the card header (UX-3-2): it follows the selection.
    const [caret, setCaretState] = useState<CaretPosition>({ line: 1, column: 1 });
    // Every selection change reports; only a moved caret re-renders the editor.
    const setCaret = useCallback(
      (next: CaretPosition) =>
        setCaretState((current) => (current.line === next.line && current.column === next.column ? current : next)),
      [],
    );
    // F6-3: Enter at the end of the last row adds nothing and says so for 4 s.
    const [lastRowHint, setLastRowHint] = useState<number | null>(null);
    const lastRowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastRowRef = useRef<number | null>(null);
    const showLastRow = useCallback((row: number) => {
      if (lastRowTimer.current) clearTimeout(lastRowTimer.current);
      lastRowRef.current = row;
      setLastRowHint(row);
      lastRowTimer.current = setTimeout(() => {
        lastRowRef.current = null;
        setLastRowHint(null);
      }, 4000);
    }, []);
    // The next edit or caret move clears it (FABLE-2689 Must-fix 3); a ref guard,
    // so a keystroke with no hint showing sets no state (#185).
    const clearLastRow = useCallback(() => {
      if (lastRowRef.current === null) return;
      lastRowRef.current = null;
      if (lastRowTimer.current) clearTimeout(lastRowTimer.current);
      setLastRowHint(null);
    }, []);
    useEffect(() => () => void (lastRowTimer.current && clearTimeout(lastRowTimer.current)), []);
    // F6-1: the chip the caret touches, read in the card's last row. Set only
    // when it changes (a ref guard, no same-value setState per key, #185).
    const [touched, setTouchedState] = useState<TouchedChipInfo | null>(null);
    const touchedKeyRef = useRef("");
    const reportTouched = useCallback((state: EditorState | null, focused: boolean) => {
      const chip = state && focused && state.selection.empty ? touchedChipAt(state.doc, state.selection.head) : null;
      const info = chip ? touchedInfo(chip.node) : null;
      const key = info ? `${info.kind}:${info.source}` : "";
      if (key === touchedKeyRef.current) return;
      touchedKeyRef.current = key;
      setTouchedState(info);
    }, []);
    // Use device-aware defaults when props not provided
    const effectiveAlignments = lineAlignments || Array.from({ length: boardLines }, () => "left" as LineAlignment);
    const effectiveWrapEnabled = lineWrapEnabled || Array.from({ length: boardLines }, () => false);
    // Track if we're manually updating wrap to prevent onChange from overwriting state
    const isUpdatingWrap = useRef(false);

    // Store editor ref for use in handlers
    const editorRef = useRef<ReturnType<typeof useEditor> | null>(null);
    // Where the toolbar is portalled, for Alt+F10 (read by the mount-time key handler).
    const toolbarContainerRef = useRef<Element | null>(toolbarContainer ?? null);
    useEffect(() => {
      toolbarContainerRef.current = toolbarContainer ?? null;
    }, [toolbarContainer]);
    // Track drag state to handle moves properly
    const dragStateRef = useRef<{ from: number; to: number } | null>(null);
    // An empty template shows its prompt on row 1 and takes every click there (W-4).
    const [empty, setEmptyStateRaw] = useState(() => (value || "").replace(/\n/g, "") === "");
    // Only a real change is set: onTransaction fires for every transaction,
    // decoration ones included, and an unguarded same-value set there queues a
    // render per key (#185, as setEditorLineCount below).
    const emptyRef = useRef(empty);
    const setEmptyState = useCallback((next: boolean) => {
      if (emptyRef.current === next) return;
      emptyRef.current = next;
      setEmptyStateRaw(next);
    }, []);
    // Read inside the editor's mount-time handlers (Enter), so a resized board counts.
    const boardLinesRef = useRef(boardLines);
    useEffect(() => {
      boardLinesRef.current = boardLines;
    }, [boardLines]);
    // Track line count for validation display
    const [editorLineCount, setEditorLineCountState] = useState(() => (value || "").split("\n").length);
    // Only a real change is set. The `[value]` effect below re-reports the count
    // onUpdate has just set on every keystroke; React cannot bail that same value
    // out eagerly after a render, so each keystroke queued one more render behind
    // its sync commit, and 51 fast keys in a row tripped "Maximum update depth
    // exceeded" (#185) on the next setState.
    const editorLineCountRef = useRef(editorLineCount);
    const setEditorLineCount = useCallback((lineCount: number) => {
      if (editorLineCountRef.current === lineCount) return;
      editorLineCountRef.current = lineCount;
      setEditorLineCountState(lineCount);
    }, []);
    // Actual rendered pixel height of each board line (for gutter alignment)
    const [measuredHeights, setLineHeights] = useState<number[]>(() => Array.from({ length: boardLines }, () => 24));
    // Each row's tile count, so a soft-wrapped row can say whether it fits the board (W4-A).
    const [rowTiles, setRowTiles] = useState<number[]>([]);
    // The line the formula IDE is editing or inspecting (BB-FP-15/16).
    const ideBridge = useFormulaIdeBridge();
    const activeLine = ideBridge?.activeLine ?? null;
    const measureScheduledRef = useRef(false);
    // The lines a wrap above collapses, for measureLineHeights (FABLE-2685 M1).
    const collapsedRowsRef = useRef<ReadonlySet<number>>(new Set());
    // Ref so onUpdate/onCreate (closed over at mount) can call the latest scheduleMeasure
    const scheduleMeasureRef = useRef<(() => void) | null>(null);

    const editor = useEditor({
      immediatelyRender: false,
      extensions: [
        SingleParagraphDoc,
        StarterKit.configure({
          heading: false,
          blockquote: false,
          codeBlock: false,
          horizontalRule: false,
          bulletList: false,
          orderedList: false,
          listItem: false,
          code: false,
          bold: false,
          italic: false,
          strike: false,
          document: false, // Using SingleParagraphDoc instead to prevent splitBlock
          // text / paragraph / hardBreak / undo-redo are on by default in
          // StarterKit v3 — the option value only exists to switch them off.
        }),
        VariableNode,
        ColorTileNode,
        FillSpaceNode,
        FormulaNode,
        WrappedTextNode,
        LineNavigation,
        TrailingNewline,
        OverflowCut,
        BoardWrap,
        TouchedChip,
        // F6-3: an edit that joins lines puts blank rows back at the bottom.
        Extension.create({
          name: "boardRows",
          addProseMirrorPlugins: () => [
            new Plugin({
              key: new PluginKey("boardRows"),
              appendTransaction: (transactions, _old, state) =>
                transactions.some((tr) => tr.docChanged) ? padToBoardRows(state, boardLinesRef.current) : null,
            }),
          ],
        }),
      ],
      content: parseTemplateSimple(value || "", boardLines),
      editorProps: {
        attributes: {
          class: cn(
            "w-full font-mono text-sm",
            "prose prose-sm max-w-none",
            "[&_.ProseMirror]:outline-none",
            "[&_.ProseMirror]:font-mono",
            "[&_.ProseMirror]:text-sm",
            "[&_.ProseMirror]:resize-none",
            "[&_.ProseMirror]:uppercase", // Visual uppercase display
            "[&_.ProseMirror_p]:my-0 [&_.ProseMirror_p]:leading-tight",
            "[&_.ProseMirror_p]:min-h-[1.5rem]",
            className,
          ),
          "aria-placeholder": placeholder,
          role: "textbox",
          "aria-label": "Template editor",
          "aria-multiline": "true",
        },
        handleKeyDown: (view, event) => {
          // Z-5: Alt+F10 goes to the toolbar (Docs / Word); Esc there comes back.
          if (matchesShortcut(event, EDITOR_SHORTCUTS.focusToolbar)) {
            const scope = toolbarContainerRef.current ?? view.dom.closest<HTMLElement>('[data-slot="template-editor"]');
            const bar = scope?.querySelector<HTMLElement>('[role="toolbar"]');
            const tool =
              bar?.querySelector<HTMLElement>("[data-toolbar-item][data-roving-stop]:not(:disabled)") ??
              bar?.querySelector<HTMLElement>("[data-toolbar-item]:not(:disabled), button:not(:disabled)");
            if (!tool) return false;
            event.preventDefault();
            tool.focus();
            return true;
          }
          // F6-3: Ctrl/⌘+End goes to the end of the last line with content, not
          // into the blank rows a board template always holds; Ctrl/⌘+Home to the
          // start of line 1. Both are the editor's, so the browser's own Home can't
          // land 15–50 ms later over an End pressed in between. Shift extends.
          if ((event.key === "End" || event.key === "Home") && (event.ctrlKey || event.metaKey) && !event.altKey) {
            event.preventDefault();
            const { doc, selection } = view.state;
            const to = event.key === "End" ? lastContentEnd(doc) : templateStart(doc);
            const anchor = event.shiftKey ? selection.anchor : to;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, anchor, to)).scrollIntoView());
            return true;
          }
          // F6-1: Ctrl/⌘+Enter opens the chip the caret touches, as a double-click does.
          if (matchesShortcut(event, EDITOR_SHORTCUTS.openChip)) {
            const chip = view.state.selection.empty ? touchedChipAt(view.state.doc, view.state.selection.head) : null;
            const dom = chip ? view.nodeDOM(chip.pos) : null;
            const opener = dom instanceof HTMLElement ? dom.querySelector(`[${CHIP_OPENER}]`) : null;
            // Always consumed (FABLE-2689 Must-fix 5): with no formula to open it
            // does nothing, never the line break Enter would make.
            event.preventDefault();
            if (!opener) return true;
            opener.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 }));
            return true;
          }
          // ⌘E inserts a formula at the caret, as the toolbar's Formula does (UX-9-1).
          if (matchesShortcut(event, EDITOR_SHORTCUTS.insertFormula)) {
            event.preventDefault();
            insertFormulaAtCaret(view);
            return true;
          }
          // Enter: insert a hardBreak directly via ProseMirror's view.
          // This runs BEFORE any plugin keymap, so it's the most reliable
          // place to intercept Enter and prevent splitBlock from firing.
          if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            if (event.shiftKey) return true; // block Shift-Enter
            // F6-3 (471:78182): at the end of a line with a blank row under it the
            // caret moves into that row; at the end of the last row nothing is added.
            const intent = enterIntent(view.state, boardLinesRef.current);
            if (intent.kind === "move") {
              view.dispatch(
                view.state.tr.setSelection(TextSelection.create(view.state.doc, intent.to)).scrollIntoView(),
              );
              return true;
            }
            if (intent.kind === "lastRow") {
              showLastRow(intent.row);
              return true;
            }
            // A fixed grid: the new row takes a blank one off the end (W-4).
            const tr = enterTransaction(view.state, boardLinesRef.current);
            if (tr) view.dispatch(tr);
            return true;
          }

          // Backspace / Delete: skip over invisible ZWS (zero-width space)
          // cursor-anchors so they feel transparent. At line boundaries this
          // collapses [trailing ZWS] + <hardBreak> + [leading ZWS] into a
          // single keystroke merge. Also prevents the TrailingNewline plugin
          // from endlessly re-adding ZWS when backspacing an empty last line.
          const ZWS = "\u200B";
          const OBJ = "\ufffc"; // ProseMirror placeholder for atom nodes

          if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            const { state } = view;
            const { selection } = state;
            if (!selection.empty) return false;

            const pos = selection.$from.pos;
            const pStart = selection.$from.start();
            if (pos <= pStart) return false;

            if (state.doc.textBetween(pos - 1, pos, undefined, OBJ) !== ZWS) return false;

            let from = pos - 1;
            while (from > pStart && state.doc.textBetween(from - 1, from, undefined, OBJ) === ZWS) from--;

            const $from = state.doc.resolve(from);
            const nb = $from.nodeBefore;

            if (nb?.type.name === "hardBreak") {
              from -= nb.nodeSize;
              while (from > pStart && state.doc.textBetween(from - 1, from, undefined, OBJ) === ZWS) from--;
              let to = pos;
              const pEnd = selection.$from.end();
              while (to < pEnd && state.doc.textBetween(to, to + 1, undefined, OBJ) === ZWS) to++;
              view.dispatch(state.tr.delete(from, to).scrollIntoView());
              return true;
            }

            if (from <= pStart) return true;

            if (nb?.isAtom) {
              view.dispatch(state.tr.delete(from - nb.nodeSize, pos).scrollIntoView());
              return true;
            }

            view.dispatch(state.tr.delete(from - 1, pos).scrollIntoView());
            return true;
          }

          if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            const { state } = view;
            const { selection } = state;
            if (!selection.empty) return false;

            const pos = selection.$from.pos;
            const pEnd = selection.$from.end();
            if (pos >= pEnd) return false;

            if (state.doc.textBetween(pos, pos + 1, undefined, OBJ) !== ZWS) return false;

            let to = pos + 1;
            while (to < pEnd && state.doc.textBetween(to, to + 1, undefined, OBJ) === ZWS) to++;

            const $to = state.doc.resolve(to);
            const na = $to.nodeAfter;

            if (na?.type.name === "hardBreak") {
              to += na.nodeSize;
              while (to < pEnd && state.doc.textBetween(to, to + 1, undefined, OBJ) === ZWS) to++;
              let from2 = pos;
              const pStart = selection.$from.start();
              while (from2 > pStart && state.doc.textBetween(from2 - 1, from2, undefined, OBJ) === ZWS) from2--;
              view.dispatch(state.tr.delete(from2, to).scrollIntoView());
              return true;
            }

            if (to >= pEnd) return true;

            if (na?.isAtom) {
              view.dispatch(state.tr.delete(pos, to + na.nodeSize).scrollIntoView());
              return true;
            }

            view.dispatch(state.tr.delete(pos, to + 1).scrollIntoView());
            return true;
          }

          // ArrowLeft / ArrowRight: jump over the invisible ZWS anchors that
          // sandwich every atom node so the cursor doesn't appear to "pause"
          // on a zero-width position. We take one step in the arrow direction,
          // then keep skipping while the just-traversed character is ZWS — the
          // first non-ZWS step is what makes visual progress, so we stop there.
          // Word/line modifiers (alt/meta on macOS) are left to the browser.
          if (
            (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey
          ) {
            const { state } = view;
            const { selection } = state;
            if (!(selection instanceof TextSelection)) return false;

            const head = selection.$head.pos;
            const pStart = selection.$head.start();
            const pEnd = selection.$head.end();

            if (event.key === "ArrowRight") {
              if (head >= pEnd) return false;
              let target = head + 1;
              while (target < pEnd && state.doc.textBetween(target - 1, target, undefined, OBJ) === ZWS) {
                target++;
              }
              // For non-shift arrow with no ZWS to skip, let the browser handle natively
              // (preserves IME/composition behavior). For shift+arrow always dispatch —
              // Safari mis-handles range extension across contenteditable=false atoms.
              if (target === head + 1 && !event.shiftKey) return false;
              event.preventDefault();
              const newSel = event.shiftKey
                ? TextSelection.create(state.doc, selection.$anchor.pos, target)
                : TextSelection.create(state.doc, target);
              view.dispatch(state.tr.setSelection(newSel).scrollIntoView());
              return true;
            }

            if (event.key === "ArrowLeft") {
              if (head <= pStart) return false;
              let target = head - 1;
              while (target > pStart && state.doc.textBetween(target, target + 1, undefined, OBJ) === ZWS) {
                target--;
              }
              if (target === head - 1 && !event.shiftKey) return false;
              event.preventDefault();
              const newSel = event.shiftKey
                ? TextSelection.create(state.doc, selection.$anchor.pos, target)
                : TextSelection.create(state.doc, target);
              view.dispatch(state.tr.setSelection(newSel).scrollIntoView());
              return true;
            }
          }

          // Keys come from the shortcut registry the `?` list reads (slice 2.7).
          if (matchesShortcut(event, EDITOR_SHORTCUTS.undo)) {
            // Undo
            const editorInstance = editorRef.current;
            if (editorInstance?.can().undo()) {
              event.preventDefault();
              editorInstance.chain().focus().undo().run();
              return true;
            }
            // If editor not ready yet, don't prevent default - let browser/TipTap handle it
            return false;
          } else if (matchesShortcut(event, EDITOR_SHORTCUTS.redo)) {
            const editorInstance = editorRef.current;
            if (editorInstance?.can().redo()) {
              event.preventDefault();
              editorInstance.chain().focus().redo().run();
              return true;
            }
            // If editor not ready yet, don't prevent default - let browser/TipTap handle it
            return false;
          }

          // Comprehensive safety checks - prevent any access if view/state not ready
          if (!view) {
            return false;
          }
          if (!view.state) {
            return false;
          }
          if (!view.state.selection) {
            return false;
          }
          if (!view.state.doc) {
            return false;
          }
          if (!view.state.schema) {
            return false;
          }

          try {
            const { state } = view;
            const { selection } = state;

            // Additional safety check
            if (!selection) {
              return false;
            }

            // Handle Cut (Ctrl/Cmd + X) - copy to clipboard and delete
            if ((event.ctrlKey || event.metaKey) && event.key === "x") {
              if (!selection.empty) {
                try {
                  // Copy selection to clipboard
                  const slice = selection.content();
                  if (slice) {
                    const text = serializeSliceToTemplate(slice);

                    // Copy to clipboard
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                      navigator.clipboard.writeText(text).catch(() => {
                        // Fallback if clipboard API fails
                      });
                    }
                  }
                } catch (error) {
                  console.warn("Error in cut handler:", error);
                }

                // Delete selection (TipTap will handle this automatically)
                return false; // Let TipTap handle the cut
              }
            }

            return false;
          } catch (error) {
            console.warn("Error in handleKeyDown:", error);
            return false;
          }
        },
        handlePaste: (view, event, _slice) => {
          // Check if we're pasting a template string (contains {{ or {)
          // If so, parse it and insert as nodes
          try {
            const pastedText = event.clipboardData?.getData("text/plain") || "";

            // A template string, or text of several lines (from any app, plain
            // or rich): the doc is one paragraph, so ProseMirror's own parse
            // turned each line into a paragraph that cannot fit and dropped it
            // (BB-E-1). Lines become hard breaks instead.
            if (
              pastedText &&
              (/[\r\n]/.test(pastedText) || pastedText.includes("{{") || pastedText.match(/\{[a-z]+\}/i))
            ) {
              const nodes = parsePastedText(pastedText);
              if (nodes.length > 0 && editorRef.current?.state && editorRef.current?.chain) {
                editorRef.current.chain().focus().insertContent(nodes).run();
                return true; // Handled
              }
            }
          } catch (error) {
            console.warn("Error in handlePaste:", error);
          }
          return false; // Let TipTap handle normally
        },
        transformPastedText: (text) => {
          // Skip transformation for template strings (they'll be handled by handlePaste)
          if (text && (text.includes("{{") || text.match(/\{[a-z]+\}/i))) {
            return text; // Don't transform template strings
          }
          // Convert plain text to uppercase for consistency
          // Final uppercase conversion happens during serialization
          return text.toUpperCase();
        },
        handleDOMEvents: {
          // Handle mousedown on drag handles to select the node before dragging
          mousedown: (view, event) => {
            const target = event.target as HTMLElement;
            // Check if clicking on a drag handle or its children
            const dragHandle = target.closest("[data-drag-handle]");
            if (dragHandle && event.button === 0) {
              // Don't handle if clicking on a button (like delete button)
              if (target.closest("button")) {
                return false;
              }

              // Get the position of the drag handle element
              const pos = view.posAtDOM(dragHandle, 0);
              if (pos !== null && pos >= 0) {
                try {
                  const $pos = view.state.doc.resolve(pos);
                  // Try to find the node - it could be before or after the position
                  let node = $pos.nodeAfter;
                  let nodePos = $pos.pos;

                  if (
                    !node ||
                    (node.type.name !== "variable" &&
                      node.type.name !== "colorTile" &&
                      node.type.name !== "fillSpace" &&
                      node.type.name !== "wrappedText")
                  ) {
                    // Try the node before
                    node = $pos.nodeBefore;
                    if (node) {
                      nodePos = $pos.pos - node.nodeSize;
                    }
                  }

                  if (
                    node &&
                    (node.type.name === "variable" ||
                      node.type.name === "colorTile" ||
                      node.type.name === "fillSpace" ||
                      node.type.name === "wrappedText")
                  ) {
                    // Store drag state for handleDrop
                    dragStateRef.current = { from: nodePos, to: nodePos + node.nodeSize };

                    // Let the drag continue naturally
                    return false;
                  }
                } catch (error) {
                  console.warn("Error selecting node for drag:", error);
                }
              }
            }
            return false;
          },
          // Allow dragstart to proceed - we need it for drop events to fire
          dragstart: (_view, _event) => {
            // Don't prevent - we need the drag to start for drop to work
            return false;
          },
          // Click on an atom (variable, color tile, etc.): give visual feedback
          // by adding the .selected-inline outline directly to the atom's DOM,
          // and place a collapsed cursor right after the atom in PM state.
          // We deliberately avoid dispatching a TextSelection that *spans* the
          // atom — Safari mis-renders such ranges (the visual highlight bleeds
          // from line-start through the atom). A collapsed cursor is rendered
          // consistently across browsers, and the explicit class toggle gives
          // the click feedback that user-select:all used to provide.
          click: (view, event) => {
            const target = event.target as HTMLElement;
            if (target.closest("button")) return false;
            const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!coords) return false;
            const node = view.state.doc.nodeAt(coords.pos);
            // hardBreak is also an inline atom in PM, but a click that resolves
            // onto a hardBreak position is the user trying to put the caret near
            // a line edge — letting the editor jump the caret *past* the break
            // (Safari's posAtCoords lands on the break at line boundaries when
            // adjacent ZWS text nodes are present) reads as the cursor "skipping
            // ahead a character". Restrict this handler to our content atoms.
            if (!node || !CUSTOM_INLINE_ATOMS.has(node.type.name)) return false;

            // Place collapsed cursor immediately after the atom.
            const after = coords.pos + node.nodeSize;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, after)));

            // Visual highlight on the atom's DOM. onSelectionUpdate cleared
            // .selected-inline above (since the new selection is empty), so
            // it's safe to set it now.
            const atomDom = view.nodeDOM(coords.pos);
            if (atomDom instanceof HTMLElement) {
              atomDom.classList.add("selected-inline");
            }
            event.preventDefault();
            return true;
          },
        },
        handleDrop: (view, event, _slice, _moved) => {
          // Handle dropping a dragged node
          if (dragStateRef.current) {
            const { from, to } = dragStateRef.current;

            // Get drop position
            const dropPos = view.posAtCoords({ left: event.clientX, top: event.clientY });

            if (dropPos && dropPos.pos !== null) {
              try {
                const $dropPos = view.state.doc.resolve(dropPos.pos);

                // Don't drop on itself
                if (dropPos.pos >= from && dropPos.pos <= to) {
                  dragStateRef.current = null;
                  return true; // Prevent drop
                }

                // Get the node being dragged
                const draggedNode = view.state.doc.nodeAt(from);
                if (!draggedNode) {
                  dragStateRef.current = null;
                  return false;
                }

                // Calculate insert position
                let insertPos = $dropPos.pos;

                // If dropping at the start of a node, insert before it
                if ($dropPos.parentOffset === 0 && $dropPos.depth > 0) {
                  insertPos = $dropPos.before($dropPos.depth);
                }

                // Adjust position if dropping after the dragged content
                if (insertPos > to) {
                  insertPos -= to - from;
                }

                // Create transaction to move the node
                const tr = view.state.tr;

                // Delete from original position
                tr.delete(from, to);

                // Adjust insert position after deletion
                const adjustedInsertPos = insertPos > from ? insertPos - (to - from) : insertPos;

                // Ensure we're inserting at a valid position
                if (adjustedInsertPos >= 0 && adjustedInsertPos <= tr.doc.content.size) {
                  // Insert the node at the new position
                  tr.insert(adjustedInsertPos, draggedNode);

                  // Set cursor after the moved node
                  const cursorPos = adjustedInsertPos + draggedNode.nodeSize;
                  if (cursorPos <= tr.doc.content.size) {
                    tr.setSelection(TextSelection.create(tr.doc, cursorPos));
                  }

                  view.dispatch(tr);
                  dragStateRef.current = null;
                  return true; // Handled
                }
              } catch (error) {
                console.warn("Error handling drop:", error);
              }
            }
            dragStateRef.current = null;
          }

          // For other drops, let TipTap handle it
          return false;
        },
        transformCopied: (slice) => new Slice(stripCaretAnchors(slice.content), slice.openStart, slice.openEnd),
        clipboardTextSerializer: (slice) => {
          // Serialize nodes to their template string format for clipboard
          try {
            // Safety check - ensure slice is valid
            if (!slice) {
              return "";
            }
            if (!slice.content) {
              return "";
            }
            return serializeSliceToTemplate(slice);
          } catch (error) {
            console.warn("Error in clipboardTextSerializer:", error);
            return "";
          }
        },
      },
      onSelectionUpdate: ({ editor }) => {
        setCaret(caretPosition(editor.state));
        reportTouched(editor.state, editor.view.hasFocus());
        clearLastRow();
        // Toggle .selected-inline on atom node DOM elements that are inside the
        // current range selection so color tiles etc. get a visible highlight.
        const container = editor.view.dom;
        container.querySelectorAll(".selected-inline").forEach((el) => {
          el.classList.remove("selected-inline");
        });
        const { selection } = editor.state;
        if (!selection.empty) {
          editor.state.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
            if (node.isAtom && node.isInline) {
              const domNode = editor.view.nodeDOM(pos);
              if (domNode instanceof HTMLElement) {
                domNode.classList.add("selected-inline");
              }
            }
          });
        }
      },
      onUpdate: ({ editor, transaction }) => {
        // Skip onChange if we're manually updating wrap (to prevent state overwrite)
        if (isUpdatingWrap.current) {
          return;
        }
        // Z-5: an edit in a wrapped line runs the wrap plan again, after this
        // update has reached the host. It only reads unless a row is needed.
        if (transaction && !transaction.getMeta("history$") && !transaction.getMeta(WRAP_RERUN)) {
          const rerun = rerunWrapRef.current;
          if (rerun) queueMicrotask(() => rerun(transaction));
        }
        // Safety check
        if (!editor || !editor.state) {
          return;
        }
        setCaret(caretPosition(editor.state));
        reportTouched(editor.state, editor.view.hasFocus());
        clearLastRow();
        const doc = editor.getJSON();
        const templateString = serializeTemplateSimple(doc, boardLines);
        const lineCount = templateString.split("\n").length;
        onChange(templateString);

        setEditorLineCount(lineCount);
        if (onLineCountChange) {
          onLineCountChange(lineCount);
        }
        scheduleMeasureRef.current?.();
      },
      onCreate: ({ editor }) => {
        const doc = editor.getJSON();
        const templateString = serializeTemplateSimple(doc, boardLines);
        const lineCount = templateString.split("\n").length;
        setEditorLineCount(lineCount);
        if (onLineCountChange) {
          onLineCountChange(lineCount);
        }
        scheduleMeasureRef.current?.();
      },
      onTransaction: ({ editor }) => {
        setEmptyState(isEmptyTemplateDoc(editor.state.doc));
      },
      onBlur: () => reportTouched(null, false),
      onFocus: ({ editor }) => {
        reportTouched(editor.state, true);
        // F6-3: blank rows are real lines; focus keeps the caret where a click put it.
        onFocus?.();
      },
    });

    // ProseMirror keeps the caret this far inside the scroll area when it
    // scrolls it into view, so a line is never typed under the docked header,
    // preview or toolbar.
    const scrollTop = scrollMargin?.top;
    const scrollBottom = scrollMargin?.bottom;
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const margin = { top: scrollTop ?? 5, bottom: scrollBottom ?? 5, left: 5, right: 5 };
      editor.setOptions({
        editorProps: { ...editor.options.editorProps, scrollMargin: margin, scrollThreshold: margin },
      });
    }, [editor, scrollTop, scrollBottom]);

    // Store editor reference for use in handlers
    useEffect(() => {
      if (editor) {
        editorRef.current = editor;
      }
    }, [editor]);

    // Draw-mode stroke history bookkeeping. Each applyStroke records the
    // prosemirror-history undo depth its event occupies; watching every
    // transaction then lets any undo/redo path (imperative handle, keyboard,
    // toolbar) report through onDrawHistoryEvent whether the step crossed
    // was a stroke, so the host can restore/re-force per-row alignment/wrap
    // metadata that lives outside the ProseMirror document. If the history
    // depth cap prunes old events, recorded depths can go stale — stale
    // entries are dropped defensively below, degrading to stroke:false (no
    // metadata restore) rather than misreporting a typing undo as a stroke.
    const strokeDepthsRef = useRef<{ done: number[]; undone: number[] }>({ done: [], undone: [] });
    const pendingStrokeRef = useRef(false);
    const onDrawHistoryEventRef = useRef(onDrawHistoryEvent);
    useEffect(() => {
      onDrawHistoryEventRef.current = onDrawHistoryEvent;
    }, [onDrawHistoryEvent]);

    useEffect(() => {
      if (!editor) return;
      const onTransaction = ({ transaction }: { transaction: Transaction }) => {
        if (!transaction.docChanged) return;
        const stacks = strokeDepthsRef.current;
        // prosemirror-history stamps undo/redo transactions with its plugin
        // meta (key "history$"); shape-check defensively so a future rename
        // degrades to "normal doc change" instead of throwing.
        const meta = transaction.getMeta("history$") as { redo?: unknown } | undefined;
        const depthAfter = undoDepth(editor.state);
        if (meta && typeof meta === "object" && typeof meta.redo === "boolean") {
          if (meta.redo) {
            // The event restored by this redo now sits at depthAfter.
            while (stacks.undone.length > 0 && stacks.undone[stacks.undone.length - 1] > depthAfter) {
              stacks.undone.pop();
            }
            const stroke = stacks.undone[stacks.undone.length - 1] === depthAfter;
            if (stroke) stacks.done.push(stacks.undone.pop()!);
            onDrawHistoryEventRef.current?.({ action: "redo", stroke });
          } else {
            // The event removed by this undo sat at depthAfter + 1.
            const depthBefore = depthAfter + 1;
            while (stacks.done.length > 0 && stacks.done[stacks.done.length - 1] > depthBefore) {
              stacks.done.pop();
            }
            const stroke = stacks.done[stacks.done.length - 1] === depthBefore;
            if (stroke) stacks.undone.push(stacks.done.pop()!);
            onDrawHistoryEventRef.current?.({ action: "undo", stroke });
          }
        } else {
          // A regular doc change clears prosemirror-history's redo stack,
          // and no recorded stroke can share a depth with the new event.
          stacks.undone.length = 0;
          while (stacks.done.length > 0 && stacks.done[stacks.done.length - 1] >= depthAfter) {
            stacks.done.pop();
          }
          if (pendingStrokeRef.current) {
            pendingStrokeRef.current = false;
            stacks.done.push(depthAfter);
          }
        }
      };
      editor.on("transaction", onTransaction);
      return () => {
        editor.off("transaction", onTransaction);
      };
    }, [editor]);

    // X-1: Wrap line N, Wrap all that fit and the toolbar's wrap toggle share
    // one plan (wrapPlan): a wrap that needs rows inserts blank rows under the
    // line and drops as many lower down, as ONE history event. Its row
    // metadata (alignment, wrap) lives with the host, so the editor keeps the
    // before/after per event and sets it back through onLineAlignmentChange /
    // onLineWrapChange when an undo or redo crosses it.
    const rowMetaHandlersRef = useRef({ onLineAlignmentChange, onLineWrapChange });
    useEffect(() => {
      rowMetaHandlersRef.current = { onLineAlignmentChange, onLineWrapChange };
    }, [onLineAlignmentChange, onLineWrapChange]);
    const setRowMeta = useCallback((meta: TemplateRowsState<LineAlignment>) => {
      // After the host's own change callback, whose row splicing would win otherwise.
      queueMicrotask(() => {
        const { onLineAlignmentChange: align, onLineWrapChange: wrap } = rowMetaHandlersRef.current;
        meta.alignments.forEach((alignment, i) => align?.(i, alignment));
        meta.wraps.forEach((on, i) => wrap?.(i, on));
      });
    }, []);
    const wrapStepsRef = useRef<{ done: WrapStep[]; undone: WrapStep[] }>({ done: [], undone: [] });
    const pendingWrapRef = useRef<Omit<WrapStep, "depth"> | null>(null);

    useEffect(() => {
      if (!editor) return;
      const onTransaction = ({ transaction }: { transaction: Transaction }) => {
        if (!transaction.docChanged) return;
        const steps = wrapStepsRef.current;
        const meta = transaction.getMeta("history$") as { redo?: unknown } | undefined;
        const depthAfter = undoDepth(editor.state);
        if (meta && typeof meta === "object" && typeof meta.redo === "boolean") {
          if (meta.redo) {
            while (steps.undone.length > 0 && steps.undone[steps.undone.length - 1].depth > depthAfter) {
              steps.undone.pop();
            }
            const step = steps.undone[steps.undone.length - 1];
            if (step?.depth === depthAfter) {
              steps.done.push(steps.undone.pop()!);
              setRowMeta(step.after);
            }
          } else {
            const depthBefore = depthAfter + 1;
            while (steps.done.length > 0 && steps.done[steps.done.length - 1].depth > depthBefore) steps.done.pop();
            const step = steps.done[steps.done.length - 1];
            if (step?.depth === depthBefore) {
              steps.undone.push(steps.done.pop()!);
              setRowMeta(step.before);
            }
          }
        } else {
          steps.undone.length = 0;
          while (steps.done.length > 0 && steps.done[steps.done.length - 1].depth >= depthAfter) steps.done.pop();
          const pending = pendingWrapRef.current;
          if (pending) {
            pendingWrapRef.current = null;
            steps.done.push({ ...pending, depth: depthAfter });
          }
        }
      };
      editor.on("transaction", onTransaction);
      return () => {
        editor.off("transaction", onTransaction);
      };
    }, [editor, setRowMeta]);

    const readRows = (): TemplateRowsState<LineAlignment> => {
      const ed = editorRef.current;
      const lines =
        ed && !ed.isDestroyed
          ? serializeTemplateSimple(ed.getJSON(), boardLines).split("\n")
          : (value ?? "").split("\n");
      return { lines, alignments: [...effectiveAlignments], wraps: [...effectiveWrapEnabled] };
    };
    const wrapLines = useWrapLines<LineAlignment>({
      rows: boardLines,
      cols: boardWidth,
      boardName,
      read: readRows,
      blankAlignment: "left",
      replaceRows: (after) => {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed) return false;
        pendingWrapRef.current = { before: readRows(), after };
        // Its own history event on both sides, as Import from board does.
        ed.chain()
          .command(({ tr }) => {
            closeHistory(tr);
            return true;
          })
          .setContent(parseTemplateSimple(after.lines.join("\n"), boardLines), {
            emitUpdate: true,
            parseOptions: { preserveWhitespace: true },
          })
          .run();
        ed.view.dispatch(closeHistory(ed.view.state.tr));
        pendingWrapRef.current = null;
        setRowMeta(after);
        return true;
      },
      applyRows: setRowMeta,
      undo: () => {
        const ed = editorRef.current;
        if (ed && !ed.isDestroyed) ed.chain().undo().run();
      },
    });
    // Z-5 (464:75980): typing that makes a wrapped plain-text line need another
    // row runs the same plan as Wrap: a blank row under it, the lines below
    // pushed down, merged into the typing's undo step. A full board changes
    // nothing here (the "Wrap cut short" card offers the wrap).
    const rerunWrapRef = useRef<((edit: Transaction) => void) | null>(null);
    useEffect(() => {
      rerunWrapRef.current = (edit) => {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed) return;
        const rows = readRows();
        const line = caretPosition(ed.state).line;
        const text = rows.lines[line - 1] ?? "";
        if (!rows.wraps[line - 1] || text.includes("{{") || !text.trim()) return;
        const plan = wrapPlan(rows.lines, rows.wraps, line, boardLines, boardWidth);
        if (plan.insert === 0 || !plan.fits) return;
        const { state: after } = applyWrapPlans(rows, [line], boardLines, boardWidth, "left" as LineAlignment);
        const paragraph = ed.state.doc.firstChild;
        const next = ed.schema.nodeFromJSON(parseTemplateSimple(after.lines.join("\n"), boardLines)).firstChild;
        if (!paragraph || !next) return;
        // Everything from the end of the caret's line on is replaced; the text
        // before it (and the caret) stays where it is.
        const lineEnd = (node: PMNode) => {
          let at = -1;
          let k = 0;
          node.forEach((child, offset) => {
            if (at < 0 && child.type.name === "hardBreak" && ++k === line) at = offset;
          });
          return at;
        };
        const from = lineEnd(paragraph);
        const to = lineEnd(next);
        if (from < 0 || to < 0) return;
        const tr = ed.state.tr
          .replaceWith(1 + from, 1 + paragraph.content.size, next.content.cut(to))
          .setMeta(WRAP_RERUN, true)
          .setMeta("appendedTransaction", edit);
        pendingWrapRef.current = { before: rows, after };
        ed.view.dispatch(tr);
        pendingWrapRef.current = null;
        setRowMeta(after);
      };
    });
    const wrapLinesRef = useRef(wrapLines);
    useEffect(() => {
      wrapLinesRef.current = wrapLines;
    });
    // X-1: the cut text is underlined where it is typed, on lines that do not wrap.
    const wrapsKey = effectiveWrapEnabled.map((on) => (on ? 1 : 0)).join("");
    const cutLinesKey = (cutLines ?? []).join(",");
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const wraps = Array.from(wrapsKey, (on) => on === "1");
      const lines = cutLinesKey ? cutLinesKey.split(",").map(Number) : [];
      editor.view.dispatch(setOverflowCut(editor.state.tr, { width: boardWidth, wraps, cutLines: lines }));
    }, [editor, boardWidth, wrapsKey, cutLinesKey]);

    // Imperative paint API used by draw mode. Each stroke is applied as a
    // single row-scoped ProseMirror transaction (see buildStrokeTransaction)
    // so it lands as ONE undo step regardless of how many cells the stroke
    // touched, only rebuilds the painted rows, and leaves the caret alone
    // when it sits outside them.
    useImperativeHandle(
      ref,
      () => ({
        applyStroke(paints: StrokePaint[], brush: DrawBrush): number[] {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return [];

          const cell = brushToCell(brush);
          const lines = serializeTemplateSimple(ed.getJSON(), boardLines).split("\n");
          const byRow = new Map<number, CellPaint[]>();
          for (const p of paints) {
            if (p.row < 0 || p.row >= boardLines || p.col < 0 || p.col >= boardWidth) continue;
            const arr = byRow.get(p.row) ?? [];
            arr.push({ col: p.col, cell });
            byRow.set(p.row, arr);
          }
          if (byRow.size === 0) return [];

          const tr = buildStrokeTransaction(ed.state, lines, byRow, boardWidth);
          if (!tr) return [];

          const { view } = ed;
          pendingStrokeRef.current = true;
          view.dispatch(closeHistory(tr));
          // Seal the stroke's history group on the trailing side too, so a
          // fast follow-up edit can't merge into it and the stroke stays
          // exactly one undo step.
          view.dispatch(closeHistory(view.state.tr));

          return [...byRow.keys()].sort((a, b) => a - b);
        },
        undo() {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return;
          ed.chain().undo().run();
        },
        redo() {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return;
          ed.chain().redo().run();
        },
        deletePastLines(): boolean {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return false;
          const tr = deletePastBoardTransaction(ed.state, boardLinesRef.current);
          if (!tr) return false;
          ed.view.dispatch(closeHistory(tr));
          ed.view.dispatch(closeHistory(ed.state.tr));
          return true;
        },
        wrapLines(lines: number[], measure?: MeasuredWidth): boolean {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed || lines.length === 0) return false;
          wrapLinesRef.current(lines, measure);
          return true;
        },
        replaceTemplate(text: string): boolean {
          const ed = editorRef.current;
          if (!ed || ed.isDestroyed) return false;
          // Its own history event on both sides, so ⌘Z restores the old rows in one
          // step even straight after typing, or on a page nobody has edited yet.
          pendingStrokeRef.current = true;
          ed.chain()
            .command(({ tr }) => {
              closeHistory(tr);
              return true;
            })
            .setContent(parseTemplateSimple(text, boardLines), {
              emitUpdate: true,
              parseOptions: { preserveWhitespace: true },
            })
            .run();
          const { view } = ed;
          view.dispatch(closeHistory(view.state.tr));
          // A replace that changed nothing recorded no step.
          pendingStrokeRef.current = false;
          return true;
        },
      }),
      [boardLines, boardWidth],
    );

    // Measure actual pixel height of each board line so the gutter stays in sync
    // even when a line's content wraps to multiple visual rows.
    const measureLineHeights = useCallback(() => {
      if (!editor || editor.isDestroyed) return;
      try {
        const { state, view } = editor;
        if (!view.dom.isConnected) return;

        const hardBreakPositions: number[] = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name === "hardBreak") hardBreakPositions.push(pos);
        });

        const lineStartYs: number[] = [];
        try {
          lineStartYs.push(view.coordsAtPos(1).top);
        } catch {
          return;
        }

        for (const brPos of hardBreakPositions) {
          try {
            lineStartYs.push(view.coordsAtPos(brPos + 1).top);
          } catch {
            return;
          }
        }

        // A line a wrap above collapses (BoardWrap hides its break) has no
        // row of its own: 0, and it is not measured through. A line runs to
        // the start of the next line that is not collapsed (FABLE-2685 M1).
        const collapsed = collapsedRowsRef.current;
        const heights: number[] = [];
        for (let i = 0; i < lineStartYs.length; i++) {
          if (collapsed.has(i)) {
            heights.push(0);
            continue;
          }
          let next = i + 1;
          while (next < lineStartYs.length && collapsed.has(next)) next++;
          if (next < lineStartYs.length) {
            heights.push(Math.max(Math.round(lineStartYs[next] - lineStartYs[i]), 24));
          } else {
            const p = view.dom.querySelector("p");
            const endY = p ? p.getBoundingClientRect().bottom : lineStartYs[i] + 24;
            heights.push(Math.max(Math.round(endY - lineStartYs[i]), 24));
          }
        }

        while (heights.length < boardLines) heights.push(24);
        setLineHeights(heights);
        const tiles = rowTileCounts(editor.getJSON());
        setRowTiles((current) =>
          current.length === tiles.length && current.every((n, i) => n === tiles[i]) ? current : tiles,
        );
      } catch {
        // ignore transient measurement errors
      }
    }, [editor, boardLines]);

    const scheduleMeasure = useCallback(() => {
      if (measureScheduledRef.current) return;
      measureScheduledRef.current = true;
      requestAnimationFrame(() => {
        measureScheduledRef.current = false;
        measureLineHeights();
      });
    }, [measureLineHeights]);

    // Keep the ref current so onUpdate/onCreate can call it
    useEffect(() => {
      scheduleMeasureRef.current = scheduleMeasure;
    }, [scheduleMeasure]);

    // Strokes rewrite rows while drawing; measure again on the way in and out.
    useEffect(() => {
      scheduleMeasure();
    }, [drawMode, scheduleMeasure]);

    // Re-measure when the editor container is resized (e.g. window resize)
    useEffect(() => {
      if (!editor) return;
      const obs = new ResizeObserver(scheduleMeasure);
      obs.observe(editor.view.dom);
      scheduleMeasure();
      return () => obs.disconnect();
    }, [editor, scheduleMeasure]);

    // Add DOM-level drop handler to ensure we catch drops
    useEffect(() => {
      if (!editor) return;

      const editorElement = editor.view.dom;

      const handleDrop = (event: DragEvent) => {
        // Only handle if we have drag state (dragging a custom node)
        if (!dragStateRef.current) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();

        const { from, to } = dragStateRef.current;

        // Get drop position using editor's view
        const dropPos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });

        if (dropPos && dropPos.pos !== null) {
          try {
            const $dropPos = editor.state.doc.resolve(dropPos.pos);

            // Don't drop on itself
            if (dropPos.pos >= from && dropPos.pos <= to) {
              dragStateRef.current = null;
              return;
            }

            // Get the node being dragged
            const draggedNode = editor.state.doc.nodeAt(from);
            if (!draggedNode) {
              dragStateRef.current = null;
              return;
            }

            // Calculate insert position
            let insertPos = $dropPos.pos;

            // If dropping at the start of a node, insert before it
            if ($dropPos.parentOffset === 0 && $dropPos.depth > 0) {
              insertPos = $dropPos.before($dropPos.depth);
            }

            // Adjust position if dropping after the dragged content
            if (insertPos > to) {
              insertPos -= to - from;
            }

            // Create transaction to move the node
            const tr = editor.state.tr;

            // Delete from original position
            tr.delete(from, to);

            // Adjust insert position after deletion
            const adjustedInsertPos = insertPos > from ? insertPos - (to - from) : insertPos;

            // Ensure we're inserting at a valid position
            if (adjustedInsertPos >= 0 && adjustedInsertPos <= tr.doc.content.size) {
              // Insert the node at the new position
              tr.insert(adjustedInsertPos, draggedNode);

              // Set cursor after the moved node
              const cursorPos = adjustedInsertPos + draggedNode.nodeSize;
              if (cursorPos <= tr.doc.content.size) {
                tr.setSelection(TextSelection.create(tr.doc, cursorPos));
              }

              editor.view.dispatch(tr);
              dragStateRef.current = null;
            }
          } catch (error) {
            console.warn("Error handling DOM drop:", error);
            dragStateRef.current = null;
          }
        }
      };

      const handleDragOver = (event: DragEvent) => {
        // Allow drop by preventing default
        if (dragStateRef.current) {
          event.preventDefault();
          event.dataTransfer!.dropEffect = "move";
        }
      };

      editorElement.addEventListener("drop", handleDrop);
      editorElement.addEventListener("dragover", handleDragOver);

      return () => {
        editorElement.removeEventListener("drop", handleDrop);
        editorElement.removeEventListener("dragover", handleDragOver);
      };
    }, [editor]);

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;

      // Only sync content when the editor is NOT focused (e.g. tab switch,
      // draft restore). Skipping while focused prevents setContent from
      // clobbering the cursor during active typing.
      if (!editor.isFocused) {
        const currentSerialized = serializeTemplateSimple(editor.getJSON(), boardLines);
        // A value the doc already holds, spelled another way ({blue} for {{blue}}:
        // a loaded page, or the host restoring its rows after an undo), is no change.
        if (
          value !== currentSerialized &&
          serializeTemplateSimple(parseTemplateSimple(value || "", boardLines), boardLines) !== currentSerialized
        ) {
          // Defer setContent outside the React lifecycle so TipTap's internal
          // flushSync (in ReactRenderer for NodeViews) doesn't fire inside a
          // useEffect, which React 19 forbids.
          queueMicrotask(() => {
            if (!editor || editor.isDestroyed) return;
            // TipTap v3 signature: setContent(content, options). The v2
            // three-argument form silently dropped both `emitUpdate: false`
            // and `parseOptions`, echoing this sync back out as an edit.
            // While the user has not edited, filling the template in (a new
            // page's rows, a loaded page) is not an undo step: Undo stays
            // disabled and cannot rewind the page to blank (BB-E-24).
            const pristine = undoDepth(editor.state) === 0 && redoDepth(editor.state) === 0;
            editor
              .chain()
              .command(({ tr }) => {
                if (pristine) tr.setMeta("addToHistory", false);
                return true;
              })
              .setContent(parseTemplateSimple(value || "", boardLines), {
                emitUpdate: false,
                parseOptions: { preserveWhitespace: true },
              })
              // An empty template's caret waits on row 1, not after the padding (W-4).
              .command(({ tr }) => {
                if (isEmptyTemplateDoc(tr.doc)) tr.setSelection(TextSelection.atStart(tr.doc));
                return true;
              })
              .run();
          });
        }
      }

      const lineCount = (value || "").split("\n").length;
      setEditorLineCount(lineCount);
      if (onLineCountChange) {
        onLineCountChange(lineCount);
      }
      scheduleMeasureRef.current?.();
    }, [value, editor, boardLines, onLineCountChange, setEditorLineCount]);

    // No need to enforce paragraph count - we use line breaks now

    // Alignment is now handled at serialization level, not in editor

    // Wrap is now handled at serialization level, not in editor

    // Get current line index from cursor position (counting hardBreaks)
    const getCurrentLineIndex = useCallback((): number | null => {
      try {
        if (!editor || !editor.state || !editor.state.selection) return null;
        const { state } = editor;
        const { selection } = state;
        if (!selection || !selection.$from) return null;
        const { $from } = selection;

        // Count hard breaks before cursor to determine line index
        let lineIndex = 0;
        if (state.doc) {
          state.doc.nodesBetween(0, $from.pos, (node) => {
            if (node && node.type && node.type.name === "hardBreak") {
              lineIndex++;
            }
          });
        }

        return lineIndex;
      } catch (error) {
        console.warn("Error in getCurrentLineIndex:", error);
        return null;
      }
    }, [editor]);

    // Handle alignment button clicks
    const handleAlignmentClick = useCallback(
      (alignment: LineAlignment) => {
        if (!editor) return;

        try {
          if (!editor.state || !editor.state.selection) return;
          const { state } = editor;
          const { selection } = state;
          if (!selection || !selection.$from) return;

          // Count hard breaks before $from to get starting line index
          let fromLine = 0;
          state.doc.nodesBetween(0, selection.$from.pos, (node) => {
            if (node && node.type && node.type.name === "hardBreak") {
              fromLine++;
            }
          });

          // Count hard breaks between $from and $to to get ending line index
          let toLine = fromLine;
          if (!selection.empty) {
            state.doc.nodesBetween(selection.$from.pos, selection.$to.pos, (node) => {
              if (node && node.type && node.type.name === "hardBreak") {
                toLine++;
              }
            });
          }

          if (fromLine < 0 || fromLine >= boardLines) return;
          const clampedToLine = Math.min(toLine, boardLines - 1);

          // Notify parent of alignment change for each selected line
          if (onLineAlignmentChange) {
            for (let i = fromLine; i <= clampedToLine; i++) {
              onLineAlignmentChange(i, alignment);
            }
          }
        } catch (error) {
          console.warn("Error in handleAlignmentClick:", error);
        }
      },
      [editor, boardLines, onLineAlignmentChange],
    );

    // Handle wrap toggle
    const handleWrapClick = useCallback(() => {
      if (!editor) return;

      const lineIndex = getCurrentLineIndex();
      if (lineIndex === null || lineIndex < 0 || lineIndex >= boardLines) {
        return; // Can't apply wrap if no line is selected
      }

      // Get current wrap state and toggle it
      const currentWrap = effectiveWrapEnabled[lineIndex] || false;
      const newWrap = !currentWrap;

      // Turning wrap on goes through the wrap plan (X-1), the same plan and
      // gate as the overflow card's Wrap line N: it never covers the text below.
      if (newWrap && onLineWrapChange) {
        const caretAt = editor.state.selection.from;
        wrapLinesRef.current([lineIndex + 1]);
        // The wrapped line keeps its place: rows are only inserted under it.
        const size = editor.state.doc.content.size;
        if (editor.state.selection.from !== caretAt) editor.commands.setTextSelection(Math.min(caretAt, size - 1));
      } else if (onLineWrapChange) {
        // A "Line N wrapped" toast no longer describes the template.
        if (!newWrap) wrapLinesRef.current.dismiss();
        onLineWrapChange(lineIndex, newWrap);
      }
      // Depend on the actual values read above (boardLines for the bounds
      // check, effectiveWrapEnabled for the current-state read) rather than
      // the raw lineWrapEnabled prop, which this callback doesn't reference
      // directly and which is stale once the fallback branch of
      // effectiveWrapEnabled (undefined lineWrapEnabled) is in play.
    }, [editor, getCurrentLineIndex, onLineWrapChange, boardLines, effectiveWrapEnabled]);

    // Safely get current line index - use useMemo to prevent calculation during problematic renders
    // MUST be called before any early returns to maintain hook order.
    //
    // TipTap's `editor` instance keeps a stable reference across selection
    // changes (it mutates `editor.state` in place rather than being replaced),
    // so `editor` alone in the dependency array would never pick up a cursor
    // move; `editor?.state?.selection?.$from?.pos` is what actually needs to
    // trigger a recompute. eslint-plugin-react-hooks only allows "extra"
    // dependencies like this for useEffect (where it can't prove they're
    // unnecessary), not for useMemo/useCallback — so it always flags this one
    // as unnecessary, even though removing it would leave currentLineIndex
    // frozen after the very first cursor position (a real regression, not a
    // lint nit).
    const currentLineIndex = useMemo(() => {
      try {
        if (!editor?.state?.selection?.$from) {
          return null;
        }
        if (!editor.state.doc) {
          return null;
        }

        let lineIndex = 0;
        editor.state.doc.nodesBetween(0, editor.state.selection.$from.pos, (node) => {
          if (node && node.type && node.type.name === "hardBreak") {
            lineIndex++;
          }
        });
        return lineIndex;
      } catch (error) {
        console.warn("Error getting current line index:", error);
        return null;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editor, editor?.state?.selection?.$from?.pos]);

    // Y-4: the rows area's width decides the cell pitch and the gutter; the
    // probe gives the template font's own advance, so letter spacing tops it up
    // to exactly one cell per character.
    useLayoutEffect(() => {
      const area = rowsAreaRef.current;
      if (!editor || !area) return;
      const measure = () => {
        const style = getComputedStyle(area);
        const width = area.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
        const advance = (advanceProbeRef.current?.getBoundingClientRect().width ?? 0) / 10;
        const label = Math.ceil(bandLabelProbeRef.current?.getBoundingClientRect().width ?? 0);
        // Same numbers, same state: a resize that changes nothing renders nothing.
        setAreaMetrics((current) =>
          current.width === width && current.advance === advance && current.label === label
            ? current
            : { width, advance, label },
        );
      };
      measure();
      updateRowsClip();
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => {
        measure();
        updateRowsClip();
      });
      observer.observe(area);
      // A new longest label resizes the probe, so the lane follows it.
      if (bandLabelProbeRef.current) observer.observe(bandLabelProbeRef.current);
      const text = area.querySelector(".ProseMirror");
      if (text) observer.observe(text);
      return () => observer.disconnect();
    }, [editor, updateRowsClip]);

    const templateLines = useMemo(() => (value || "").split("\n"), [value]);
    const showBands = !!rowBands;
    const bands = useMemo(
      () => (showBands ? deriveRowBands(templateLines, boardLines) : []),
      [showBands, templateLines, boardLines],
    );
    // Every label, measured (FABLE-2689 Must-fix 6): two names of one length can
    // differ in width (`date_time` 46 px, `countdown` 51 px).
    const bandLabels = useMemo(() => [...new Set(bands.map((band) => bandLabel(band, tComplex)))], [bands, tComplex]);
    const lastRowHintText =
      lastRowHint === null
        ? null
        : boardName
          ? tCard("lastRow", { row: lastRowHint, board: boardName })
          : tCard("lastRowNoBoard", { row: lastRowHint });
    const grid = templateGrid({
      width: Math.floor(areaMetrics.width),
      cols: boardWidth,
      bands: bands.length > 0,
      labelWidth: areaMetrics.label,
    });
    // A grid needs the font's advance; before it is measured the text keeps its own spacing.
    const pitch = grid.pitch !== null && areaMetrics.advance > 0 ? grid.pitch : null;
    const rulerHeight = pitch !== null ? 16 : 0;

    // Y-7: a wrapping line draws its board rows (boardWrapRows): plain text
    // broken where the board breaks it, the blank lines it fills at no height;
    // a line with variables shows the preview's rest in the rows it flows into.
    const wrapsKeyForRows = effectiveWrapEnabled.map((on) => (on ? 1 : 0)).join("");
    const previewKey = (previewRows ?? []).join("\n");
    // FABLE-2687 M4: the values the chips show today, so a break at a chip's
    // edge breaks the source there instead of printing the value twice.
    const partValuesKey = JSON.stringify(
      Object.fromEntries(
        templateLines.flatMap((line) =>
          [...line.matchAll(/\{\{([\s\S]*?)\}\}/g)].flatMap(([, body]) => {
            const formula = body.trim().startsWith("=");
            const hint = formula
              ? ideBridge?.hint(body.trim().slice(1).trim())
              : body.includes("|")
                ? undefined
                : ideBridge?.variableHint?.(body.trim());
            return hint?.value.kind === "value" ? [[body, hint.value.text]] : [];
          }),
        ),
      ),
    );
    const wrapLayout = useMemo(
      () => {
        const values = JSON.parse(partValuesKey) as Record<string, string>;
        return boardWrapRows(
          templateLines,
          Array.from(wrapsKeyForRows, (on) => on === "1"),
          boardWidth,
          previewRows ? previewKey.split("\n") : null,
          (body) => values[body],
        );
      },
      // previewKey and partValuesKey stand for previewRows' and the values' contents.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [templateLines, wrapsKeyForRows, boardWidth, previewKey, !!previewRows, partValuesKey],
    );
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      // Only a real change is dispatched: wrapLayout is rebuilt on every
      // keystroke, and a transaction per key from a passive effect queued a
      // render per key through onTransaction ("Maximum update depth", #185).
      const settings = { cols: boardWidth, layout: wrapLayout };
      if (sameBoardWrap(boardWrapSettings(editor.state), settings)) return;
      editor.view.dispatch(setBoardWrap(editor.state.tr, settings));
      // The decorations move rows without changing the doc or the editor's
      // height (a wrap into blank rows already there): measure again, or the
      // gutter keeps the old rows (FABLE-2685 M1).
      scheduleMeasure();
    }, [editor, boardWidth, wrapLayout, scheduleMeasure]);
    const continuationRows = new Set(wrapLayout.continuation);
    const collapsedRows = useMemo(() => new Set(wrapLayout.collapsed), [wrapLayout]);
    useLayoutEffect(() => {
      collapsedRowsRef.current = collapsedRows;
    }, [collapsedRows]);
    // The rows a collapsed line fills are drawn by the line above: no height of their own.
    const lineHeights = measuredHeights.map((height, i) => (collapsedRows.has(i) ? 0 : height));
    const activeLineTop =
      activeLine !== null && activeLine >= 1 && !drawMode
        ? lineHeights.slice(0, activeLine - 1).reduce((sum, height) => sum + height, 0)
        : null;

    const currentAlignment =
      currentLineIndex !== null && currentLineIndex >= 0 && currentLineIndex < boardLines
        ? effectiveAlignments[currentLineIndex] || "left"
        : "left";

    // The first render has no editor yet: draw the loaded card's box (title,
    // meta line, rows) so its height never changes when the editor arrives.
    if (!editor) {
      return (
        <TemplateCardPlaceholder
          boardLines={boardLines}
          cardTitle={cardTitle}
          roundedTop={!showToolbar}
          className={className}
        />
      );
    }
    const currentWrapEnabled =
      currentLineIndex !== null && currentLineIndex >= 0 && currentLineIndex < boardLines
        ? effectiveWrapEnabled[currentLineIndex] || false
        : false;

    // The caption counts rows up to the last with content: blank padding rows
    // on a smaller board are not over its limit (BB-E-18). The gutter still
    // numbers every row.
    const usedLines = usedLineCount((value || "").split("\n"));
    const isOverLineLimit = usedLines > boardLines;
    // Every row the editor holds, blank ones included: rows past the board's
    // height are tinted and counted ("7 > 6 rows") but only warn when they
    // hold content (BB-E-18, UX-3-4).
    const totalRows = Math.max(editorLineCount, boardLines);
    const rowsPastBoard = totalRows - boardLines;
    // A soft-wrapped row (a second visual line) and what its glyph says (W4-A).
    // A line the board wraps is drawn as its board rows; it soft-wraps only
    // when it is taller than those (chips wider than the card), and then it
    // keeps the glyph (FABLE-2685 M2).
    const boardRowsOf = (i: number) => (collapsedRows.has(i + 1) ? (wrapLayout.rows[i] ?? 1) : 1);
    const softWraps = (i: number) => (lineHeights[i] ?? 24) >= boardRowsOf(i) * 24 + 16;
    const wrappedRows = lineHeights.flatMap((_, i) => (i < totalRows && softWraps(i) ? [i] : []));
    // Z-1: a line with variables is "longer" only when it measures past the
    // board today (the preview's row), not at a guessed 10 per chip.
    const nowWidth = measuredNowWidth(templateLines, previewRows, previewLineReports, boardWidth);
    const boardCuts = (i: number) => {
      const today =
        (templateLines[i] ?? "").includes("{{") && (previewRows || previewLineReports) ? nowWidth(i + 1) : undefined;
      return today !== undefined ? today > boardWidth : (rowTiles[i] ?? 0) > boardWidth;
    };
    const wrapNote = (i: number) =>
      tCard(boardCuts(i) ? "wrapsLonger" : "wrapsFits", { cols: boardWidth, line: i + 1 });
    const pastBoardTop = lineHeights.slice(0, boardLines).reduce((sum, height) => sum + height, 0);
    const pastBoardHeight = Array.from({ length: rowsPastBoard }, (_, i) => lineHeights[boardLines + i] ?? 24).reduce(
      (sum, height) => sum + height,
      0,
    );

    // Y-7: with wrapped lines the count says lines and the board rows they take.
    const lineCountText =
      continuationRows.size > 0
        ? tCard("linesRows", {
            lines: usedLines - wrapLayout.continuation.filter((row) => row < usedLines).length,
            rows: usedLines,
            max: boardLines,
          })
        : tCard("lines", { used: usedLines, max: boardLines });

    return (
      // A flex column: when the host gives the editor a height (the card filling
      // its column down to the IDE row, UX-3-1), the card stretches to it.
      <EditorTileColors value={tileColors}>
        <Box data-slot="template-editor" className={cn("relative flex h-full min-h-0 flex-col", className)}>
          {/* Toolbar */}
          {showToolbar && (
            <TemplateEditorToolbar
              editor={editor}
              currentAlignment={currentAlignment}
              currentWrapEnabled={currentWrapEnabled}
              onAlignmentChange={(alignment) => {
                handleAlignmentClick(alignment);
              }}
              onWrapToggle={() => {
                handleWrapClick();
              }}
              deviceType={deviceType}
              code62Glyph={code62Glyph}
              onSyncFromBoard={onSyncFromBoard}
              syncFromBoardPending={syncFromBoardPending}
              drawMode={drawMode}
              onDrawModeToggle={onDrawModeToggle}
              drawBrush={drawBrush}
              onDrawBrushChange={onDrawBrushChange}
              trailing={toolbarTrailing}
              moreContent={toolbarMoreContent}
              container={toolbarContainer}
            />
          )}

          {/* Editor container - styled like a single textarea. While drawing it
          keeps its rect (X-6, Figma 437:72076), dimmed and inert: the board is
          where you paint, strokes still land in the live ProseMirror doc, and
          nothing in the workspace moves on the way in or out. */}
          <Box
            data-slot="template-card-frame"
            inert={drawMode}
            className={cn("flex min-h-0 flex-1 flex-col", drawMode && "opacity-50")}
          >
            <Box
              data-slot="template-card"
              className={cn(
                "border bg-background relative flex flex-1 flex-col rounded-md transition-[color,box-shadow]",
                // The field's focus ring, as the kit's Input and Textarea draw it (BB-E-16).
                "focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
                showToolbar ? "rounded-t-none" : "",
                isOverLineLimit && "border-warning",
              )}
            >
              {/* The card header (Figma 184:159319): the host's title on the left,
                the line count and the caret on the right, Word's status-bar
                grammar; no caption explains the card (UX-3-2). */}
              <Flex
                data-slot="template-card-header"
                align="center"
                justify={cardTitle ? "between" : "end"}
                gap="3"
                // A size container: the card's Names | Values steps aside on a squeezed card (Z-2).
                className="@container/card-header min-h-8 px-3 pt-2"
              >
                {cardTitle}
                {/* A drop order, not an ellipsis (W-7): squeezed, the line count goes
                  first, then the rows past the board; the caret stays. The row is
                  reversed and `order` puts the parts to drop last, so they wrap onto
                  a second line the fixed height clips; the reading order is unchanged. */}
                <Text
                  as="p"
                  size="xs"
                  data-testid="template-card-meta"
                  className="flex h-4 min-w-0 flex-1 flex-row-reverse flex-wrap overflow-hidden whitespace-pre font-mono leading-4 tabular-nums text-muted-foreground"
                >
                  {/* Separators trail the part before the caret, so a dropped part takes its
                    own; phones have no caret, so there the rows-past part leads with one. */}
                  {/* F6-3: Enter at the end of the last row says so for 4 s, politely: in the
                    card's last row when it has one (FABLE-2689 Must-fix 3), else here. */}
                  {!ideBridge && (
                    <Text
                      as="span"
                      size="xs"
                      aria-live="polite"
                      data-testid="template-last-row-hint"
                      className={cn("order-3 font-sans font-medium text-warning", lastRowHint === null && "hidden")}
                    >
                      {lastRowHintText}
                      {lastRowHint !== null && (
                        <Text as="span" size="xs" className="max-md:hidden">
                          {" · "}
                        </Text>
                      )}
                    </Text>
                  )}
                  {/* F7-3: with the card's last row (the page editor) the count is there. */}
                  {!ideBridge && (
                    <Text
                      as="span"
                      size="xs"
                      data-testid="template-line-count"
                      className={cn("order-3", lastRowHint !== null && "hidden")}
                    >
                      <Text as="span" size="xs" className={cn(isOverLineLimit && "text-warning font-medium")}>
                        {lineCountText}
                      </Text>
                      <Text as="span" size="xs" className={rowsPastBoard > 0 ? undefined : "max-md:hidden"}>
                        {" · "}
                      </Text>
                    </Text>
                  )}
                  {rowsPastBoard > 0 && (
                    <Text as="span" size="xs" className="order-2">
                      <Text
                        as="span"
                        size="xs"
                        data-testid="template-rows-past-board"
                        className={cn(isOverLineLimit ? "text-warning font-medium" : "text-foreground")}
                      >
                        {tCard("rowsPastBoard", { rows: totalRows, max: boardLines })}
                      </Text>
                      <Text as="span" size="xs" className="max-md:hidden">
                        {" · "}
                      </Text>
                    </Text>
                  )}
                  {/* A keyboard readout: phones (57:64661) draw the count alone. */}
                  <Text as="span" size="xs" data-testid="template-caret" className="order-1 max-md:hidden">
                    {tCard("caret", { line: caret.line, column: caret.column })}
                  </Text>
                </Text>
              </Flex>
              <Box
                ref={rowsAreaRef}
                data-slot="template-rows-area"
                // With a footer the quiet area is the footer's, right under the rows (W-9).
                className={cn("relative cursor-text", cardFooter ? "flex-none" : "flex-1")}
                style={{
                  padding: "0.75rem",
                  paddingTop: "0.5rem",
                  // The caption sits 0.5rem up from the card's edge and is 1rem tall.
                  paddingBottom: reserveCaptionLine ? "1.75rem" : undefined,
                  minHeight: `calc(${boardLines * 1.5 + 1.25}rem + ${rulerHeight}px)`,
                }}
                // The card fills its column (UX-3-1): a click in the empty stretch under
                // the last row puts the caret at the end, as Docs and VS Code do.
                onMouseDown={(event) => {
                  if (event.button !== 0 || event.defaultPrevented || event.target !== event.currentTarget || !editor)
                    return;
                  const rows = event.currentTarget.querySelector('[data-slot="template-rows"]');
                  if (!rows || event.clientY <= rows.getBoundingClientRect().bottom) return;
                  event.preventDefault();
                  // Synchronously: keys typed in the frame focus() waits would be lost.
                  // The end of the last line with content, as Ctrl+End (F6-3).
                  editor.view.focus();
                  editor.commands.setTextSelection(lastContentEnd(editor.state.doc));
                }}
              >
                {/* Rows past the board's height (UX-3-4): tinted so a row made by Enter
                  on the last line reads as off the board. Blank ones get the quiet
                  muted tint, content the warning tint (BB-E-18: nothing to warn about). */}
                {rowsPastBoard > 0 && (
                  <Box
                    aria-hidden="true"
                    data-testid="template-overflow-rows"
                    className={cn(
                      "pointer-events-none absolute inset-x-1.5 rounded-sm",
                      isOverLineLimit ? "bg-tint-warning" : "bg-muted",
                    )}
                    style={{
                      top: `calc(0.5rem + ${rulerHeight + pastBoardTop}px)`,
                      height: `${pastBoardHeight}px`,
                    }}
                  />
                )}
                {activeLineTop !== null && activeLine !== null && (
                  <Box
                    aria-hidden="true"
                    data-testid="template-active-line"
                    className="pointer-events-none absolute inset-x-1.5 rounded-sm bg-tint-selected"
                    style={{
                      top: `calc(0.5rem + ${rulerHeight + activeLineTop}px)`,
                      height: `${lineHeights[activeLine - 1] ?? 24}px`,
                    }}
                  />
                )}
                {/* Y-4: a board wider than 22 columns gets a ruler over its cells,
                  1 · 10 · 20 · 30 · 34 (07c 445:69216). */}
                {pitch !== null && (
                  // Clipped to the text column and moved with its sideways scroll.
                  <Box
                    aria-hidden="true"
                    // W8-B (#2691): the row a host caption (Draw) can sit in.
                    data-slot="template-ruler"
                    className="relative h-4 select-none overflow-hidden"
                    style={{
                      marginLeft: grid.gutter + GUTTER_GAP,
                      maskImage: clipMask({ ...rowsClip, right: false }),
                      WebkitMaskImage: clipMask({ ...rowsClip, right: false }),
                    }}
                  >
                    {/* While the board's right edge is out of view, its last column is pinned. */}
                    {rowsClip.right && (
                      <Text
                        as="span"
                        data-testid="template-ruler-end"
                        className="absolute right-0 z-10 bg-background pl-1 font-mono text-[10px] leading-4 text-muted-foreground"
                      >
                        {`${boardWidth} ›`}
                      </Text>
                    )}
                    <Box
                      data-testid="template-ruler"
                      className="absolute inset-y-0 left-0 font-mono text-[10px] leading-4 tabular-nums text-muted-foreground"
                      style={{ width: boardWidth * pitch, transform: `translateX(${-rowsScrollLeft}px)` }}
                    >
                      {rulerColumns(boardWidth).map((column) => (
                        <Text
                          as="span"
                          key={column}
                          className="absolute -translate-x-1/2 text-[10px] text-muted-foreground"
                          style={{ left: (column - 0.5) * pitch }}
                        >
                          {column}
                        </Text>
                      ))}
                    </Box>
                  </Box>
                )}
                {/* Positioned, so it paints over the active-line band. */}
                <Flex gap="2" className="relative" style={{ minHeight: `${boardLines * 1.5}rem` }}>
                  {/* The gutter lives inside the card (Y-4): line numbers, then the data bands. */}
                  <Flex data-slot="template-gutter" className="shrink-0" style={{ width: grid.gutter }}>
                    {/* Every band label in the lane's type, one per line: the probe is as
                      wide as the widest (F6-8, FABLE-2689 Must-fix 6). */}
                    <Text
                      as="span"
                      ref={bandLabelProbeRef}
                      aria-hidden="true"
                      data-slot="band-label-probe"
                      className={cn(
                        "pointer-events-none invisible absolute left-0 top-0 flex flex-col whitespace-pre",
                        BAND_LABEL_FONT,
                      )}
                    >
                      {bandLabels.map((label) => (
                        <Text as="span" key={label} className={BAND_LABEL_FONT}>
                          {label}
                        </Text>
                      ))}
                    </Text>
                    <Box
                      data-slot="template-line-numbers"
                      className="select-none shrink-0 text-right"
                      style={{
                        fontSize: "0.75rem",
                        lineHeight: "1.5rem",
                        width: GUTTER_NUMBERS,
                      }}
                      aria-hidden="true"
                    >
                      {Array.from({ length: totalRows }, (_, i) => (
                        <Box
                          key={i}
                          data-past-board={i >= boardLines || undefined}
                          style={{
                            position: "relative",
                            height: `${lineHeights[i] ?? 24}px`,
                            overflow: "hidden",
                            lineHeight: "1.5rem",
                            // Muted, not faded: 40 % opacity failed AA contrast (axe, 2.9).
                            color:
                              // F6-3: a line past the board with content has a red number; blank padding stays muted (BB-E-18).
                              i >= boardLines && isOverLineLimit
                                ? "var(--destructive)"
                                : i === currentLineIndex
                                  ? "var(--foreground)"
                                  : "var(--muted-foreground)",
                          }}
                        >
                          {/* Y-7: a row a wrapped line flows into is its line's, not a line: no
                            number, a 2 px tie to the line above. */}
                          {continuationRows.has(i) ? (
                            (lineHeights[i] ?? 24) > 0 && (
                              <Box
                                data-slot="template-row-tie"
                                className="ml-auto mr-1 h-full w-0.5 rounded-b-sm bg-muted-foreground/50"
                              />
                            )
                          ) : (
                            <Text as="span" className="block text-xs leading-6" style={{ color: "inherit" }}>
                              {i + 1}
                            </Text>
                          )}
                          {/* A plain line broken into its board rows ties them under its number. */}
                          {wrapLayout.rows[i] !== undefined && collapsedRows.has(i + 1) && (
                            // Out of flow, so a soft-wrap glyph under the number still shows.
                            <Box
                              data-slot="template-row-tie"
                              className="absolute bottom-1 right-1 top-6 w-0.5 rounded-b-sm bg-muted-foreground/50"
                            />
                          )}
                          {/* A row that soft-wraps carries the wrap glyph on its next visual line (W-6);
                            never a line that wraps on the board (Y-7). */}
                          {/* A chip makes a row a pixel or two taller; only a second visual line counts. */}
                          {softWraps(i) && (
                            // The wrap is the screen's, not the board's: say which rows still fit (W4-A, FABLE-2660).
                            <Box
                              data-testid="template-row-wraps"
                              title={wrapNote(i)}
                              className="cursor-help text-muted-foreground"
                            >
                              ↪
                            </Box>
                          )}
                        </Box>
                      ))}
                    </Box>
                    {grid.lane !== "none" && (
                      <TemplateBandLane
                        bands={bands}
                        lane={grid.lane}
                        lineHeights={lineHeights}
                        state={{ lines: templateLines, alignments: effectiveAlignments, wraps: effectiveWrapEnabled }}
                        rows={boardLines}
                        onChange={(next) => rowBands?.onChange(next)}
                        label={tComplex}
                      />
                    )}
                  </Flex>

                  {/* Editor content */}
                  {/* A long row soft-wraps at the card's width (W-6, Docs), so the other
                    rows never scroll out of view; the scroller only guards a chip wider
                    than the card. Nothing runs under the preview (BB-E-8). */}
                  <Box
                    ref={rowsRef}
                    data-slot="template-rows"
                    data-clipped={
                      [rowsClip.left && "left", rowsClip.right && "right"].filter(Boolean).join(" ") || undefined
                    }
                    onScroll={updateRowsClip}
                    data-cell-grid={pitch !== null || undefined}
                    className="relative -m-[3px] min-w-0 flex-1 overflow-x-auto overflow-y-hidden p-[3px]"
                    style={
                      pitch !== null
                        ? ({
                            maskImage: clipMask(rowsClip),
                            WebkitMaskImage: clipMask(rowsClip),
                            "--template-pitch": `${pitch}px`,
                            "--template-tile": `${pitch - 2}px`,
                            "--template-tile-h": `${Math.min(pitch - 2, 16)}px`,
                            "--template-letter-spacing": `${pitch - areaMetrics.advance}px`,
                            // A row that fits the board never soft-wraps: under columns × 10 px
                            // the card scrolls sideways instead (445:72720).
                            "--template-board-width": `${boardWidth * pitch + 1}px`,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {/* The board's right edge, a hairline under the ruler's last column (Y-4);
                      in the scroller, so it moves with the text. */}
                    {pitch !== null && (
                      <Box
                        aria-hidden="true"
                        data-testid="template-board-edge"
                        className="pointer-events-none absolute inset-y-0 w-px bg-border"
                        style={{ left: 3 + boardWidth * pitch }}
                      />
                    )}
                    {/* The template font's advance, measured: ten characters at its size (Y-4). */}
                    <Text
                      as="span"
                      ref={advanceProbeRef}
                      aria-hidden="true"
                      className="pointer-events-none invisible absolute left-0 top-0 whitespace-pre"
                      style={{
                        fontFamily: '"Courier New", "Courier", monospace',
                        fontSize: "0.875rem",
                        letterSpacing: 0,
                      }}
                    >
                      MMMMMMMMMM
                    </Text>
                    {/* The empty template's prompt, on row 1 inside the grid (W-4, 306:28127). */}
                    {empty && (
                      <Text
                        aria-hidden
                        data-testid="template-placeholder"
                        className="pointer-events-none absolute inset-x-[3px] top-[3px] truncate font-mono text-sm leading-6 text-muted-foreground"
                      >
                        {placeholder}
                      </Text>
                    )}
                    <EditorContent editor={editor} />
                    {/* The gutter is hidden from screen readers; its wrap glyphs are said here (W4-A). */}
                    <Text className="sr-only" data-testid="template-row-wrap-notes">
                      {wrappedRows.map((i) => tCard("wrapsRow", { row: i + 1, note: wrapNote(i) })).join(" ")}
                    </Text>
                  </Box>
                </Flex>
                {/* F6-3 (471:78182): lines past the board are drawn under "End of
                  Kitchen · 6 rows", dimmed, with red numbers. */}
                {rowsPastBoard > 0 && (
                  <Box
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5"
                    style={{ top: `calc(0.5rem + ${rulerHeight + pastBoardTop}px)`, height: `${pastBoardHeight}px` }}
                  >
                    <Box className="absolute inset-0 bg-background/45" />
                    <Flex
                      align="center"
                      gap="2"
                      data-testid="template-end-of-board"
                      className="absolute inset-x-0 top-0 h-3 -translate-y-1/2 text-[10px] leading-none text-destructive"
                    >
                      <Box className="h-px w-6 shrink-0 bg-destructive" />
                      <Text
                        as="span"
                        size="xs"
                        className="shrink-0 bg-background px-1 font-mono text-[10px] text-destructive"
                      >
                        {boardName
                          ? tCard("endOfBoard", { board: boardName, rows: boardLines })
                          : tCard("endOfBoardNoBoard", { rows: boardLines })}
                      </Text>
                      <Box className="h-px flex-1 bg-destructive" />
                    </Flex>
                  </Box>
                )}
              </Box>
              {/* The card's quiet area under the rows (W-9): the host's footer, e.g. a new
                page's "Or start from" row (306:28127 draws it inside the card). */}
              {cardFooter && (
                <Box
                  data-slot="template-card-footer"
                  className="flex-1 cursor-text px-3 pb-3"
                  // Its empty stretch behaves as the rows area's: a click starts typing,
                  // on row 1 of an empty template, else at the end (Docs, VS Code).
                  onMouseDown={(event) => {
                    // Anywhere but on the footer's own controls (its label line and the
                    // space beside the buttons are quiet area too; FABLE-2677).
                    if (
                      event.button !== 0 ||
                      !editor ||
                      (event.target as Element).closest("button, a, input, select, textarea, [role=button]")
                    )
                      return;
                    event.preventDefault();
                    editor.view.focus();
                    editor.commands.setTextSelection(lastContentEnd(editor.state.doc));
                  }}
                >
                  {cardFooter}
                </Box>
              )}
              {/* F6-1: the chip the caret touches, read in the card's last row (page editor only). */}
              {ideBridge && (
                <ChipReadout
                  chip={touched}
                  hint={lastRowHintText}
                  count={
                    <Text
                      as="span"
                      tone="muted"
                      data-testid="template-line-count"
                      className={cn("text-[11px]", isOverLineLimit && "text-warning font-medium")}
                    >
                      {lineCountText}
                    </Text>
                  }
                />
              )}
            </Box>

            {/* Alignment controls - only show if toolbar is hidden */}
            {!showToolbar && showAlignmentControls && (
              <TooltipProvider>
                <Flex align="center" gap="2" className="mt-2">
                  <Text as="span" size="xs" tone="muted">
                    {t("alignment")}
                  </Text>
                  <Flex className="rounded-md border overflow-hidden">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => handleAlignmentClick("left")}
                          className={cn(
                            "px-3 py-1.5 text-xs transition-colors",
                            currentAlignment === "left"
                              ? "bg-primary text-primary-foreground"
                              : "hover:bg-muted text-muted-foreground",
                          )}
                        >
                          <AlignLeft className="w-4 h-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{t("alignLeft")}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => handleAlignmentClick("center")}
                          className={cn(
                            "px-3 py-1.5 text-xs border-x transition-colors",
                            currentAlignment === "center"
                              ? "bg-primary text-primary-foreground border-primary"
                              : "hover:bg-muted text-muted-foreground",
                          )}
                        >
                          <AlignCenter className="w-4 h-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{t("alignCenter")}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => handleAlignmentClick("right")}
                          className={cn(
                            "px-3 py-1.5 text-xs transition-colors",
                            currentAlignment === "right"
                              ? "bg-primary text-primary-foreground"
                              : "hover:bg-muted text-muted-foreground",
                          )}
                        >
                          <AlignRight className="w-4 h-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>{t("alignRight")}</TooltipContent>
                    </Tooltip>
                  </Flex>
                  {currentLineIndex !== null && (
                    <Text as="span" size="xs" tone="muted">
                      {t("currentLine", { line: currentLineIndex + 1 })}
                    </Text>
                  )}
                </Flex>
              </TooltipProvider>
            )}
          </Box>

          {/* Placeholder styling */}
          {/* Plain global <style>. The `jsx`/`global` attributes here were a
            styled-jsx (Next.js) leftover: with no styled-jsx compiler in the
            React Router build they reached the DOM as unknown attributes and
            React logged a warning on every render. */}
          <style>{`
          /* Ensure ProseMirror container looks like a single textarea */
          .ProseMirror {
            margin: 0;
            padding: 0;
            width: 100%;
            max-width: 100%;
            overflow: visible;
            outline: none;
          }

          /* The rows: one board row each, soft-wrapped at the card's width (W-6);
             spaces are kept as typed, so columns line up. */
          .ProseMirror > p {
            margin: 0;
            padding: 0;
            text-transform: uppercase;
            font-family: "Courier New", "Courier", monospace;
            font-size: 0.875rem;
            letter-spacing: 0;
            line-height: 1.5rem;
            white-space: break-spaces;
            overflow-wrap: anywhere;
            display: block;
          }

          /* Y-4: on a board wider than 22 columns each character takes one
             cell of the board's pitch, and a colour tile fills its cell less
             a pixel each side, so column 34 here is column 34 on the board. */
          [data-cell-grid] .ProseMirror {
            min-width: var(--template-board-width);
          }
          [data-cell-grid] .ProseMirror > p {
            letter-spacing: var(--template-letter-spacing);
          }
          /* A chip keeps its own text spacing. */
          [data-cell-grid] .ProseMirror .react-renderer {
            letter-spacing: normal;
          }

          /* Hard breaks create line breaks naturally */
          .ProseMirror br {
            display: block;
            content: "";
            margin: 0;
            padding: 0;
            line-height: 0;
          }

          /* Prevent any extra spacing around hard breaks */
          .ProseMirror br::before,
          .ProseMirror br::after {
            content: none;
          }

          /* Empty paragraph minimum height */
          .ProseMirror > p:empty {
            min-height: 1.5rem;
          }

          /* Cursor styling */
          .ProseMirror {
            caret-color: var(--primary);
          }

          .ProseMirror:focus {
            outline: none;
          }

          /* Inline nodes - keep them truly inline, no wrapping */
          .ProseMirror [data-type="variable"],
          .ProseMirror [data-type="color-tile"],
          .ProseMirror [data-type="fill-space"],
          .ProseMirror [data-type="wrapped-text"] {
            display: inline-block !important;
            vertical-align: middle;
            white-space: nowrap;
          }

          /* Node view wrappers - prevent wrapping */
          .ProseMirror [data-node-view-wrapper] {
            display: inline-block !important;
            vertical-align: middle;
            white-space: nowrap;
          }

          /* A chip's React renderer span is contenteditable=false, which
             ProseMirror's own CSS sets to white-space: normal; that reopened
             a break between tiles, so a row of colour tiles wrapped (BB-E-8). */
          .ProseMirror .react-renderer {
            white-space: nowrap;
          }

          /* All inline nodes must not exceed line height */
          .ProseMirror [data-type="variable"],
          .ProseMirror [data-type="color-tile"],
          .ProseMirror [data-type="fill-space"],
          .ProseMirror [data-type="wrapped-text"] {
            max-height: 1.4rem !important;
            height: auto !important;
            line-height: 1.4rem;
            vertical-align: middle;
          }

          /* Text should be monospace and equal width - each character is exactly 1ch */
          .ProseMirror {
            font-family: "Courier New", "Courier", monospace;
            font-variant-numeric: tabular-nums;
          }

          /* Don't transform node views (they handle their own display) */
          .ProseMirror [data-type="variable"],
          .ProseMirror [data-type="color-tile"],
          .ProseMirror [data-type="fill-space"],
          .ProseMirror [data-type="wrapped-text"] {
            text-transform: none;
          }

          /* Enable dragging for nodes with data-drag-handle */
          .ProseMirror [data-drag-handle] {
            cursor: grab;
          }

          .ProseMirror [data-drag-handle]:active {
            cursor: grabbing;
          }

          /* Ensure no weird spacing around inline nodes */
          .ProseMirror [data-type="variable"]::before,
          .ProseMirror [data-type="variable"]::after,
          .ProseMirror [data-type="color-tile"]::before,
          .ProseMirror [data-type="color-tile"]::after {
            content: none;
          }

          /* Range-selection highlight for inline atom nodes (color tiles,
           variables, fill-space).  onSelectionUpdate adds this
           class to any atom node DOM element inside the selection range,
           giving shift+arrow and click-drag a visible highlight without
           needing user-select: all (which made Safari treat clicks on a
           tag as selecting the entire line). */
          .ProseMirror .selected-inline {
            outline: 2px solid var(--primary);
            outline-offset: 1px;
            border-radius: 3px;
          }
        `}</style>
        </Box>
      </EditorTileColors>
    );
  },
);
