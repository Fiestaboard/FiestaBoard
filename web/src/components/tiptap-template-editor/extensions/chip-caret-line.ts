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
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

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

const chipCaretLineKey = new PluginKey<boolean>("chipCaretLine");

/**
 * Only while the template has focus (FABLE-2687 S1): an unfocused template
 * shows every chip as its value, not names on line 1 where nobody put a caret.
 * The focus state changes on focus and blur only, never per key.
 */
export const ChipCaretLine = Extension.create({
  name: "chipCaretLine",

  addProseMirrorPlugins() {
    const setFocus = (view: EditorView, focused: boolean) => {
      if (chipCaretLineKey.getState(view.state) === focused) return false;
      view.dispatch(view.state.tr.setMeta(chipCaretLineKey, focused).setMeta("addToHistory", false));
      return false;
    };
    return [
      new Plugin<boolean>({
        key: chipCaretLineKey,
        state: {
          init: () => false,
          apply: (tr, focused) => (tr.getMeta(chipCaretLineKey) as boolean | undefined) ?? focused,
        },
        props: {
          decorations: (state: EditorState) =>
            chipCaretLineKey.getState(state)
              ? caretLineChipDecorations(state.doc, state.selection.head)
              : DecorationSet.empty,
          handleDOMEvents: {
            focus: (view) => setFocus(view, true),
            blur: (view) => setFocus(view, false),
          },
        },
      }),
    ];
  },
});
