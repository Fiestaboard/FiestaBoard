/**
 * The template field's row model on its one paragraph of hardBreak-separated
 * rows: whether it is empty (the placeholder, W-4), and the board's rows as
 * real lines (FABLE-WALK-6 F6-3, 07c 471:78182): Enter as a fixed grid, Ctrl+End
 * to the last line with content, and the rows kept when an edit joins lines.
 */
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";

const CARET_ANCHOR = /\u200B/g;
const OBJECT = "\ufffc";

/** No text (caret anchors aside) and no chips: only blank rows. */
export function isEmptyTemplateDoc(doc: PMNode): boolean {
  let empty = true;
  doc.descendants((node) => {
    if (!empty) return false;
    if (node.isText) empty = (node.text ?? "").replace(CARET_ANCHOR, "") === "";
    else if (node.isInline && node.type.name !== "hardBreak") empty = false;
    return empty;
  });
  return empty;
}

/**
 * Enter: a hardBreak at the selection. When that makes more rows than the
 * board has and the last row is a blank one below the caret, the blank row
 * comes off the end, so typing down an empty or padded board never makes a
 * row past it (`7 > 6 rows` on the first Enter of a new page). Enter on the
 * last row still makes a row past the board (UX-3-4).
 */
export function enterTransaction(state: EditorState, boardLines: number): Transaction | null {
  const hardBreak = state.schema.nodes.hardBreak;
  if (!hardBreak) return null;
  const tr = state.tr.replaceSelectionWith(hardBreak.create());
  const paragraph = tr.doc.firstChild;
  if (!paragraph) return tr.scrollIntoView();
  const breaks: number[] = [];
  paragraph.forEach((child, offset) => {
    if (child.type === hardBreak) breaks.push(offset + 1);
  });
  const last = breaks[breaks.length - 1];
  if (breaks.length + 1 > boardLines && last !== undefined && last >= tr.selection.from) {
    const end = paragraph.content.size + 1;
    const tail = tr.doc.textBetween(last + 1, end, undefined, "￼").replace(CARET_ANCHOR, "");
    if (tail === "") tr.delete(last, end);
  }
  return tr.scrollIntoView();
}

/** Each line of the one paragraph: where its content starts and ends (absolute positions). */
export function templateLineSpans(doc: PMNode): { from: number; to: number }[] {
  const paragraph = doc.firstChild;
  if (!paragraph) return [{ from: 1, to: 1 }];
  const spans: { from: number; to: number }[] = [];
  let from = 1;
  paragraph.forEach((child, offset) => {
    if (child.type.name !== "hardBreak") return;
    spans.push({ from, to: 1 + offset });
    from = 1 + offset + child.nodeSize;
  });
  spans.push({ from, to: 1 + paragraph.content.size });
  return spans;
}

/** The text between two positions, without caret anchors (atoms count as one character). */
function visible(doc: PMNode, from: number, to: number): string {
  return doc.textBetween(from, to, undefined, OBJECT).replace(CARET_ANCHOR, "");
}

/** The caret's line index (0-based) and whether only caret anchors follow it on that line. */
function caretLine(state: EditorState): { index: number; atEnd: boolean; spans: { from: number; to: number }[] } {
  const spans = templateLineSpans(state.doc);
  const head = state.selection.head;
  const index = Math.max(
    0,
    spans.findIndex((span) => head >= span.from && head <= span.to),
  );
  return { index, atEnd: visible(state.doc, head, spans[index].to) === "", spans };
}

/** Where the caret goes in a line: after its leading caret anchors, before its first character. */
function lineStart(doc: PMNode, span: { from: number; to: number }): number {
  let pos = span.from;
  while (pos < span.to && doc.textBetween(pos, pos + 1, undefined, OBJECT) === "​") pos++;
  return pos;
}

/** The end of a line: before its trailing caret anchors. */
function lineEnd(doc: PMNode, span: { from: number; to: number }): number {
  let pos = span.to;
  while (pos > span.from && doc.textBetween(pos - 1, pos, undefined, OBJECT) === "​") pos--;
  return pos;
}

/** Ctrl/⌘+Home: the start of line 1, after its caret anchors. */
export function templateStart(doc: PMNode): number {
  return lineStart(doc, templateLineSpans(doc)[0]);
}

/**
 * Ctrl/⌘+End (FABLE-WALK-6 F6-3, 07c 471:78182): the end of the last line
 * with text or a tile; on an empty template, the start of line 1. The blank
 * rows a board template always holds do not count.
 */
export function lastContentEnd(doc: PMNode): number {
  const spans = templateLineSpans(doc);
  for (let i = spans.length - 1; i >= 0; i--) {
    if (visible(doc, spans[i].from, spans[i].to) !== "") return lineEnd(doc, spans[i]);
  }
  return lineStart(doc, spans[0]);
}

/**
 * Enter before it changes anything (F6-3): at the end of a line with a blank
 * row under it the caret moves into that row and no line is added; at the end
 * of the board's last row, when nothing is under it, Enter adds nothing.
 */
export function enterIntent(
  state: EditorState,
  boardLines: number,
): { kind: "move"; to: number } | { kind: "lastRow"; row: number } | { kind: "break" } {
  if (!state.selection.empty) return { kind: "break" };
  const { index, atEnd, spans } = caretLine(state);
  if (!atEnd) return { kind: "break" };
  const next = spans[index + 1];
  if (next && visible(state.doc, next.from, next.to) === "") return { kind: "move", to: lineStart(state.doc, next) };
  // At the end of the board's last row, or of a line past it, Enter adds nothing
  // and the hint names the board's last row (FABLE-2689 Must-fix 3).
  if (!next && index + 1 >= boardLines) return { kind: "lastRow", row: boardLines };
  return { kind: "break" };
}

/**
 * A board template always holds the board's rows (F6-3), and no blank rows
 * past them: after an edit, fewer lines than the board get blank rows back at
 * the bottom (Backspace joining two, a select-all delete), and blank rows after
 * `max(board rows, last line with content)` come off (a paste that pushed the
 * padding down; FABLE-2689 Must-fix 4). The caret stays where the edit left it
 * (Must-fix 1). Null when the template already is its rows.
 */
export function padToBoardRows(state: EditorState, boardLines: number): Transaction | null {
  const hardBreak = state.schema.nodes.hardBreak;
  const paragraph = state.doc.firstChild;
  if (!hardBreak || !paragraph) return null;
  const spans = templateLineSpans(state.doc);
  let lastContent = -1;
  for (let i = spans.length - 1; i >= 0; i--) {
    if (visible(state.doc, spans[i].from, spans[i].to) !== "") {
      lastContent = i;
      break;
    }
  }
  const keep = Math.max(boardLines, lastContent + 1);
  const { anchor, head } = state.selection;
  if (spans.length > keep) {
    // From the end of the last kept line: its break and every blank row after it.
    const tr = state.tr.delete(spans[keep - 1].to, 1 + paragraph.content.size);
    return tr;
  }
  if (spans.length >= boardLines) return null;
  const tr = state.tr;
  let at = 1 + paragraph.content.size;
  for (let i = spans.length; i < boardLines; i++) {
    tr.insert(at, [hardBreak.create(), state.schema.text("\u200B\u200B")]);
    at += 3;
  }
  // The rows go in after the caret, never in front of it.
  return state.selection instanceof TextSelection ? tr.setSelection(TextSelection.create(tr.doc, anchor, head)) : tr;
}

/**
 * `Delete lines 7–8` (F6-3, FABLE-2689 Must-fix 2): everything after the
 * board's last row, as one transaction. Null when nothing is past it.
 */
export function deletePastBoardTransaction(state: EditorState, boardLines: number): Transaction | null {
  const paragraph = state.doc.firstChild;
  const spans = templateLineSpans(state.doc);
  if (!paragraph || spans.length <= boardLines) return null;
  return state.tr.delete(spans[boardLines - 1].to, 1 + paragraph.content.size).scrollIntoView();
}
