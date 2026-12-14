import { type BlockColorChoice, COLOR_SPAN_MARK, type ColorSpanAttrs } from "@fiestaboard/ui";
import {
  type PendingSpanAttrs,
  readPendingSpan,
  setPendingSpan,
} from "@fiestaboard/ui/components/editor/extensions/pending-span";
import type { Editor } from "@tiptap/core";

/*
 * The kit's toolbars (FiestaUI #455/#456) colour LED text this way; the app's
 * tablet tools (editor-tablet-tools.tsx) render their own picker, so they use
 * the same rules from here. The kit does not export its toolbar's helpers, only
 * the pending-span extension they sit on — keep this in step with
 * `applySpan` / `readActiveSpan` in the kit's template-editor-toolbar.tsx.
 */

const sameSpan = (a: PendingSpanAttrs | ColorSpanAttrs | null | undefined, b: ColorSpanAttrs) =>
  !!a && a !== "plain" && a.color === b.color && (a.background ?? null) === b.background;

/**
 * With text selected, toggles the span on it. With none, the colour waits for
 * the next typed text and is drawn pressed: picking the waiting colour again
 * drops it, and inside a span of that colour it ends the span for what is
 * typed next.
 */
export function applyColorSpan(editor: Editor, attrs: ColorSpanAttrs): void {
  const { state } = editor;
  if (!state.selection.empty) {
    editor.chain().focus().toggleMark(COLOR_SPAN_MARK, attrs).run();
    return;
  }
  const pending = readPendingSpan(state);
  const here = state.selection.$from.marks().find((mark) => mark.type.name === COLOR_SPAN_MARK);
  const inSame = sameSpan(here?.attrs as ColorSpanAttrs | undefined, attrs);
  const next: PendingSpanAttrs | null = sameSpan(pending, attrs)
    ? null
    : inSame
      ? pending === "plain"
        ? null
        : "plain"
      : attrs;
  editor
    .chain()
    .focus()
    .command(({ tr }) => {
      setPendingSpan(tr, next);
      return true;
    })
    .run();
}

/** The span the next typed text takes: a waiting one, or the one the caret or selection is in. */
function readActiveSpan(editor: Editor): ColorSpanAttrs | null {
  const pending = readPendingSpan(editor.state);
  if (pending === "plain") return null;
  if (pending) return pending;
  const attrs = editor.getAttributes(COLOR_SPAN_MARK) as Partial<ColorSpanAttrs>;
  return attrs.color ? { color: attrs.color, background: attrs.background ?? null } : null;
}

export function readActiveTextColor(editor: Editor | null): string | null {
  const active = editor ? readActiveSpan(editor) : null;
  return active && active.background === null ? active.color : null;
}

export function readActiveBlockColor(editor: Editor | null): BlockColorChoice | null {
  const active = editor ? readActiveSpan(editor) : null;
  return active && active.background !== null
    ? ({ color: active.color, background: active.background } as BlockColorChoice)
    : null;
}
