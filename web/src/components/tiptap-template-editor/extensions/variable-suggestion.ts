/**
 * `{{` in the template opens the variable list at the caret (FABLE-WALK-3
 * X-8, 07c 437:60907).
 *
 * A bare ProseMirror plugin, not a TipTap extension: the toolbar that owns the
 * picker registers it on the live editor (`editor.registerPlugin`), so the
 * editor's own extension list (TipTapTemplateEditor) stays untouched. It only
 * tracks the open token; the list and its keys are React
 * (`InlineVariableSuggestion`).
 */
import type { EditorState } from "@tiptap/pm/state";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

export interface VariableTrigger {
  /** Position of the first `{`. */
  from: number;
  /** The caret. */
  to: number;
  /** What follows `{{`, e.g. `ti`. */
  query: string;
}

export interface VariableSuggestionState {
  trigger: VariableTrigger | null;
  /** A token closed with Esc stays closed until the caret leaves it. */
  dismissedFrom: number | null;
}

export const variableSuggestionKey = new PluginKey<VariableSuggestionState>("variableSuggestion");

const DISMISS = "dismiss";
const OPEN_TOKEN = /\{\{([A-Za-z0-9_.]*)$/;

/** The open `{{query` directly before an empty selection, if there is one. */
export function findVariableTrigger(state: EditorState): VariableTrigger | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;
  // Inline atoms (chips) read as one placeholder character, so a chip right
  // before `{{` can never be mistaken for part of the token.
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
  const match = OPEN_TOKEN.exec(before);
  if (!match) return null;
  return { from: $from.pos - match[0].length, to: $from.pos, query: match[1] };
}

/** Esc: close the list for this token and keep the text as typed. */
export function dismissVariableSuggestion(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(variableSuggestionKey, DISMISS));
}

/** Whether the list is showing in this state. */
export function activeVariableTrigger(state: EditorState): VariableTrigger | null {
  const value = variableSuggestionKey.getState(state);
  if (!value?.trigger || value.trigger.from === value.dismissedFrom) return null;
  return value.trigger;
}

/**
 * Tracks the open token. Keys are not routed here: the template editor's own
 * `editorProps.handleKeyDown` (Enter → hard break) runs before any plugin, so
 * the list listens for its keys ahead of the editor (InlineVariableSuggestion).
 */
export function createVariableSuggestionPlugin() {
  return new Plugin<VariableSuggestionState>({
    key: variableSuggestionKey,
    state: {
      init: (_config, state) => ({ trigger: findVariableTrigger(state), dismissedFrom: null }),
      apply(tr, previous, _old, state) {
        const trigger = findVariableTrigger(state);
        if (tr.getMeta(variableSuggestionKey) === DISMISS && trigger) {
          return { trigger, dismissedFrom: trigger.from };
        }
        const dismissedFrom = trigger && trigger.from === previous.dismissedFrom ? previous.dismissedFrom : null;
        return { trigger, dismissedFrom };
      },
    },
  });
}
