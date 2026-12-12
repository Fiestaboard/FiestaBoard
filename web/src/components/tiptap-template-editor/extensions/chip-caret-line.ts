/**
 * ChipCaretLine Extension (FABLE-WALK-5 Z-2, 07c 461:75950)
 *
 * Marks the variable and formula chips on the caret's line
 * (`data-caret-line`): there a chip shows its name and `= value`; on every
 * other line it draws its value at the board's tile width. Decorations only:
 * a caret move dispatches nothing and sets no React state.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const CHIPS = new Set(["variable", "formula"]);
const ATTRS = { "data-caret-line": "" };

/** The chips on the line the selection head is on. */
export function caretLineChipDecorations(doc: PMNode, head: number): DecorationSet {
  const paragraph = doc.firstChild;
  if (!paragraph) return DecorationSet.empty;
  const lines: { pos: number; size: number }[][] = [[]];
  let caretLine = 0;
  paragraph.forEach((child, offset) => {
    const pos = 1 + offset;
    if (child.type.name === "hardBreak") {
      if (head > pos) caretLine = lines.length;
      lines.push([]);
    } else if (CHIPS.has(child.type.name)) {
      lines[lines.length - 1].push({ pos, size: child.nodeSize });
    }
  });
  const chips = lines[caretLine] ?? [];
  if (chips.length === 0) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    chips.map(({ pos, size }) => Decoration.node(pos, pos + size, ATTRS)),
  );
}

const chipCaretLineKey = new PluginKey("chipCaretLine");

export const ChipCaretLine = Extension.create({
  name: "chipCaretLine",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: chipCaretLineKey,
        props: {
          decorations: (state: EditorState) => caretLineChipDecorations(state.doc, state.selection.head),
        },
      }),
    ];
  },
});
