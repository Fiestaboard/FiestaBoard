/**
 * TouchedChip Extension (FABLE-WALK-6 F6-1, 07c 470:78167; was Z-2's caret line)
 *
 * The caret's line never re-lays itself: every chip keeps the width and height
 * it has on any other line. The one chip the caret touches (the chip right
 * after the caret, else the one right before it) gets `data-chip-touched`,
 * which draws a 1.5 px inside outline and adds no width or height; the card's
 * last row reads its name and value. Decorations only: a caret move dispatches
 * nothing and sets no React state here.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

const CHIPS = new Set(["variable", "formula"]);
const ATTRS = { "data-chip-touched": "" };
/** The zero-width cursor anchors around atoms are not text the caret stands on. */
const ANCHORS = /^​*$/;
const OBJ = "￼";

/** The chip the caret touches: right after it, else right before it, on the same line. */
export function touchedChipAt(doc: PMNode, head: number): { pos: number; node: PMNode } | null {
  const paragraph = doc.firstChild;
  if (!paragraph) return null;
  const between = (from: number, to: number) => ANCHORS.test(doc.textBetween(from, to, undefined, OBJ));
  let after: { pos: number; node: PMNode } | null = null;
  let before: { pos: number; node: PMNode } | null = null;
  paragraph.forEach((child, offset) => {
    const pos = 1 + offset;
    if (!CHIPS.has(child.type.name)) return;
    const end = pos + child.nodeSize;
    if (!after && pos >= head && between(head, pos)) after = { pos, node: child };
    if (end <= head && between(end, head)) before = { pos, node: child };
  });
  return after ?? before;
}

/** The touched chip as a node decoration. */
export function touchedChipDecorations(doc: PMNode, head: number): DecorationSet {
  const chip = touchedChipAt(doc, head);
  if (!chip) return DecorationSet.empty;
  return DecorationSet.create(doc, [Decoration.node(chip.pos, chip.pos + chip.node.nodeSize, ATTRS)]);
}

const touchedChipKey = new PluginKey<boolean>("touchedChip");

/**
 * Only while the template has focus (FABLE-2687 S1): an unfocused template
 * marks no chip. The focus state changes on focus and blur only, never per key.
 */
export const TouchedChip = Extension.create({
  name: "touchedChip",

  addProseMirrorPlugins() {
    const setFocus = (view: EditorView, focused: boolean) => {
      if (touchedChipKey.getState(view.state) === focused) return false;
      view.dispatch(view.state.tr.setMeta(touchedChipKey, focused).setMeta("addToHistory", false));
      return false;
    };
    return [
      new Plugin<boolean>({
        key: touchedChipKey,
        state: {
          init: () => false,
          apply: (tr, focused) => (tr.getMeta(touchedChipKey) as boolean | undefined) ?? focused,
        },
        props: {
          decorations: (state: EditorState) =>
            touchedChipKey.getState(state) && state.selection.empty
              ? touchedChipDecorations(state.doc, state.selection.head)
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
