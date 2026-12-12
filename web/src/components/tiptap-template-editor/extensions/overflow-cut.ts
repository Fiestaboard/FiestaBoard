/**
 * OverflowCut Extension (X-1)
 *
 * Underlines, in red, the characters of a template line that run past the
 * board's width, so the text the H4 card quotes ("…LONG FOR THE KITCHEN"
 * won't show) is marked where it is typed (Figma 432:54403). Only lines whose
 * length the editor knows are marked: plain text and colour tiles. A line
 * with a variable or formula renders on the hub, and a line that wraps is not
 * cut. Only the lines the hub measured past the width are marked (Y-1). The board width and each line's wrap come from the host through a
 * plugin meta (setOverflowCut), not through the document.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface OverflowCutSettings {
  width: number;
  wraps: readonly boolean[];
  /**
   * One-based lines the hub measured past the board's width (the H4 card's
   * lines). Only these are marked: the board, not a count of characters,
   * says what is cut (FABLE-WALK-4 Y-1).
   */
  cutLines: readonly number[];
}

const overflowCutKey = new PluginKey<OverflowCutSettings>("overflowCut");

const CURSOR_ANCHOR = "​";
/** Atoms of one known column; anything else inline (a variable, a formula) has a length only the hub knows. */
const ONE_COLUMN_ATOMS = new Set(["colorTile"]);

const CUT_ATTRS = {
  class: "text-destructive underline decoration-destructive decoration-2 underline-offset-4",
  // Inline, over any span rule: the cut text soft-wraps with the rest of its row (Den TV, FABLE-2680).
  style: "white-space: inherit",
  "data-slot": "overflow-cut",
};

function cutDecorations(doc: PMNode, { width, wraps, cutLines }: OverflowCutSettings): DecorationSet {
  const paragraph = doc.firstChild;
  if (!paragraph || width <= 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  let line = 0;
  let column = 0;
  let unknown = false;
  let start: number | null = null;
  let end = 0;
  const listed = new Set(cutLines);
  const close = () => {
    if (start !== null && !unknown && !wraps[line] && listed.has(line + 1)) {
      decorations.push(Decoration.inline(start, end, CUT_ATTRS));
    }
    start = null;
  };
  paragraph.forEach((child, offset) => {
    const pos = 1 + offset;
    if (child.type.name === "hardBreak") {
      close();
      line++;
      column = 0;
      unknown = false;
      return;
    }
    if (child.isText) {
      const text = child.text ?? "";
      // Syntax still being typed (`{{date_time.year}}` before it is a chip, a
      // `{red}` code): its board width is not its characters, so no mark.
      if (text.includes("{")) unknown = true;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === CURSOR_ANCHOR) continue;
        // The cut starts at its first character past the width, not at a space.
        if (column >= width && (start !== null || text[i] !== " ")) {
          if (start === null) start = pos + i;
          end = pos + i + 1;
        }
        column++;
      }
      return;
    }
    if (ONE_COLUMN_ATOMS.has(child.type.name)) {
      if (column >= width) {
        if (start === null) start = pos;
        end = pos + child.nodeSize;
      }
      column++;
      return;
    }
    unknown = true;
  });
  close();
  return DecorationSet.create(doc, decorations);
}

/** Tell the editor the board's width and which lines wrap. */
export function setOverflowCut(tr: Transaction, settings: OverflowCutSettings): Transaction {
  return tr.setMeta(overflowCutKey, settings).setMeta("addToHistory", false);
}

export const OverflowCut = Extension.create({
  name: "overflowCut",

  addProseMirrorPlugins() {
    return [
      new Plugin<OverflowCutSettings>({
        key: overflowCutKey,
        state: {
          init: () => ({ width: 0, wraps: [], cutLines: [] }),
          apply: (tr, value) => (tr.getMeta(overflowCutKey) as OverflowCutSettings | undefined) ?? value,
        },
        props: {
          decorations(state: EditorState) {
            const settings = overflowCutKey.getState(state);
            return settings ? cutDecorations(state.doc, settings) : DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
