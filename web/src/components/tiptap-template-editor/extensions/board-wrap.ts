/**
 * BoardWrap Extension (FABLE-WALK-4 Y-7, 07c 451:73581)
 *
 * A wrapping line draws the board rows it takes. A plain-text line is broken
 * where the board's word wrap breaks it (a block widget before each moved
 * word), and the blank lines it flows into are drawn at no height (their line
 * breaks hidden), so the template shows the same rows as the board. A line
 * with variables or a formula keeps its rows; the blank ones it flows into
 * show the preview's text there, read-only. Which lines do what comes from the
 * host (boardWrapRows) through a plugin meta (setBoardWrap), not the document.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

import { boardBreaks, type WrapRows } from "@/lib/complex-editing";

export interface BoardWrapSettings {
  cols: number;
  layout: WrapRows;
}

const boardWrapKey = new PluginKey<BoardWrapSettings>("boardWrap");

const CURSOR_ANCHOR = "​";
const EMPTY: BoardWrapSettings = {
  cols: 0,
  layout: { rows: {}, continuation: [], collapsed: [], values: {}, breaks: {} },
};

interface Line {
  /** Each board tile on the line and the document position that draws it. */
  cells: { char: string; pos: number }[];
  /** Position where the line starts. */
  start: number;
  /** The hard break that ends it, if any. */
  breakPos: number | null;
}

function splitLines(paragraph: PMNode): Line[] {
  const lines: Line[] = [{ cells: [], start: 1, breakPos: null }];
  paragraph.forEach((child, offset) => {
    const pos = 1 + offset;
    const line = lines[lines.length - 1];
    if (child.type.name === "hardBreak") {
      line.breakPos = pos;
      lines.push({ cells: [], start: pos + 1, breakPos: null });
    } else if (child.isText) {
      const text = child.text ?? "";
      for (let i = 0; i < text.length; i++) {
        if (text[i] !== CURSOR_ANCHOR) line.cells.push({ char: text[i], pos: pos + i });
      }
    } else {
      line.cells.push({ char: "█", pos });
    }
  });
  return lines;
}

function breakWidget(): HTMLElement {
  const span = document.createElement("span");
  span.dataset.slot = "board-break";
  span.setAttribute("aria-hidden", "true");
  span.style.display = "block";
  span.style.height = "0";
  return span;
}

function valueWidget(text: string): HTMLElement {
  const span = document.createElement("span");
  span.dataset.slot = "board-continuation";
  span.setAttribute("contenteditable", "false");
  span.className = "text-muted-foreground";
  span.style.userSelect = "none";
  span.textContent = text;
  return span;
}

function wrapDecorations(doc: PMNode, { cols, layout }: BoardWrapSettings): DecorationSet {
  const paragraph = doc.firstChild;
  if (!paragraph || cols <= 0) return DecorationSet.empty;
  const lines = splitLines(paragraph);
  const decorations: Decoration[] = [];
  const collapsed = new Set(layout.collapsed);
  for (const [key, rows] of Object.entries(layout.rows)) {
    const index = Number(key);
    const line = lines[index];
    if (!line || !collapsed.has(index + 1)) continue;
    // Plain text: break where the board does, for the rows it has. A
    // variable line: where the board broke its own text (FABLE-2685 M2).
    const fromEnd = layout.breaks?.[index];
    const breaks = fromEnd
      ? fromEnd.map((n) => line.cells.length - n)
      : boardBreaks(
          line.cells.map((cell) => cell.char),
          cols,
        ).slice(0, rows - 1);
    for (const at of breaks) {
      const cell = line.cells[at];
      if (cell) decorations.push(Decoration.widget(cell.pos, breakWidget, { side: -1, key: `break-${cell.pos}` }));
    }
    // The blank lines it fills are drawn at no height: hide the breaks that end them
    // (or, at the end of the template, the ones before them).
    const last = index + rows - 1;
    const hide =
      lines[last]?.breakPos != null
        ? [...Array(rows - 1)].map((_, k) => index + 1 + k)
        : [...Array(rows - 1)].map((_, k) => index + k);
    for (const k of hide) {
      const at = lines[k]?.breakPos;
      if (at != null) decorations.push(Decoration.node(at, at + 1, { style: "display: none" }));
    }
  }
  for (const [key, text] of Object.entries(layout.values)) {
    const line = lines[Number(key)];
    if (line)
      decorations.push(
        Decoration.widget(line.start, () => valueWidget(text), { side: 1, key: `value-${key}-${text}` }),
      );
  }
  return DecorationSet.create(doc, decorations);
}

/** The 0-based template line a document position is on. */
function lineAt(lines: readonly Line[], pos: number): number {
  for (let k = lines.length - 1; k > 0; k--) if (pos >= lines[k].start) return k;
  return 0;
}

/**
 * Z-5 (464:75980): the blank lines a wrap fills are drawn at no height, so
 * the caret never stays in one. A move forward into one goes on to the next
 * numbered line; a move back goes to the end of the line that wraps into it.
 */
function caretOutOfCollapsedRows(
  oldState: EditorState,
  newState: EditorState,
  { layout }: BoardWrapSettings,
): Transaction | null {
  const { selection } = newState;
  const paragraph = newState.doc.firstChild;
  if (!selection.empty || !paragraph || layout.collapsed.length === 0) return null;
  const collapsed = new Set(layout.collapsed);
  const lines = splitLines(paragraph);
  const line = lineAt(lines, selection.head);
  if (!collapsed.has(line)) return null;
  const lineEnd = (k: number) => lines[k].breakPos ?? paragraph.content.size + 1;
  let target: number;
  let next = line;
  while (collapsed.has(next)) next++;
  const from = lineAt(lines, oldState.selection.head);
  if (selection.head >= oldState.selection.head && next < lines.length) {
    target = lines[next].start;
  } else if (next < lines.length && from > next) {
    // Up from below the numbered line under the wrap lands on that line, in
    // the column it came from where the line is that long (FABLE-2687 M2).
    target = Math.min(lines[next].start + (oldState.selection.head - lines[from].start), lineEnd(next));
  } else {
    let owner = line;
    while (owner > 0 && collapsed.has(owner)) owner--;
    target = lineEnd(owner);
  }
  return newState.tr.setSelection(TextSelection.create(newState.doc, target));
}

/** What the editor draws now (the plugin's settings). */
export function boardWrapSettings(state: EditorState): BoardWrapSettings | undefined {
  return boardWrapKey.getState(state);
}

/** Whether two settings draw the same rows. */
export function sameBoardWrap(a: BoardWrapSettings | undefined, b: BoardWrapSettings): boolean {
  return !!a && a.cols === b.cols && JSON.stringify(a.layout) === JSON.stringify(b.layout);
}

/** Tell the editor the board's width and how its wrapping lines draw. */
export function setBoardWrap(tr: Transaction, settings: BoardWrapSettings): Transaction {
  return tr.setMeta(boardWrapKey, settings).setMeta("addToHistory", false);
}

export const BoardWrap = Extension.create({
  name: "boardWrap",

  addProseMirrorPlugins() {
    return [
      new Plugin<BoardWrapSettings>({
        key: boardWrapKey,
        state: {
          init: () => EMPTY,
          apply: (tr, value) => (tr.getMeta(boardWrapKey) as BoardWrapSettings | undefined) ?? value,
        },
        appendTransaction(transactions, oldState, newState) {
          // Only a caret move: an edit redraws the rows first (its own plan, Z-5).
          if (transactions.some((tr) => tr.docChanged) || !transactions.some((tr) => tr.selectionSet)) return null;
          const settings = boardWrapKey.getState(newState);
          return settings ? caretOutOfCollapsedRows(oldState, newState, settings) : null;
        },
        props: {
          decorations(state: EditorState) {
            const settings = boardWrapKey.getState(state);
            return settings ? wrapDecorations(state.doc, settings) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
