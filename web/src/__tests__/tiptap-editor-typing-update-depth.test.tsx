/**
 * Typing a long line quickly must not trip React's "Maximum update depth
 * exceeded" guard (minified error #185).
 *
 * In the browser every keystroke is a discrete event, so TipTap's onUpdate
 * state changes render and commit synchronously, and the passive effects of
 * that sync commit are flushed synchronously too. The editor's `[value]`
 * effect used to call `setEditorLineCount` with the count onUpdate had just
 * set. React cannot bail that same-value update out eagerly (the fiber still
 * carries the lanes of the render that just finished), so each keystroke left
 * one more render queued on the root. React counts every commit that leaves
 * work behind as a nested update; when keystrokes arrive faster than the
 * scheduler can run that queued render (a fast typist, a script, a phone
 * keyboard's text replacement), the count passes 50 around the 51st
 * character and the next setState throws.
 *
 * `flushSync` per character reproduces the browser exactly: one sync commit
 * per keystroke, no scheduler task in between.
 */
import { render, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";

function Host() {
  const [value, setValue] = useState("");
  return <TipTapTemplateEditor value={value} onChange={setValue} showToolbar={false} boardLines={6} boardWidth={22} />;
}

function editorOf(container: HTMLElement): Editor | undefined {
  const dom = container.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
  return dom?.editor;
}

type ActGlobal = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("TipTapTemplateEditor fast typing", () => {
  // The keystrokes are deliberately outside act(): act would drain the queued
  // render between keys, which is exactly what a fast typist doesn't allow.
  let actEnvironment: boolean | undefined;
  beforeEach(() => {
    actEnvironment = (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = false;
  });
  afterEach(() => {
    (globalThis as ActGlobal).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
  });

  it("types a line longer than 50 characters, one sync commit per key, without exceeding the update depth", async () => {
    const { container } = render(<Host />);
    await waitFor(() => expect(editorOf(container)).toBeDefined());
    const editor = editorOf(container)!;
    editor.commands.focus();

    const line = "GOOD MORNING {{date_time.day_of_week}} AND A LONG TAIL OF TEXT";
    expect(line.length).toBeGreaterThan(51);

    const typeAll = () => {
      for (const ch of line) {
        flushSync(() => {
          editor.commands.insertContent(ch);
        });
      }
    };
    expect(typeAll).not.toThrow();
  });
});
