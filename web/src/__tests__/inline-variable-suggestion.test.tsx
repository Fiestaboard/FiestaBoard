import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InlineVariableSuggestion } from "@/components/tiptap-template-editor/components/InlineVariableSuggestion";
import { findVariableTrigger } from "@/components/tiptap-template-editor/extensions/variable-suggestion";

// FABLE-WALK-3 X-8 (07c 437:60907): typing {{ in the template opens the
// picker's rows at the caret; Enter makes the chip, Esc keeps the text.

const inserted: string[] = [];
vi.mock("@fiestaboard/ui", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    insertTemplateContent: (editor: Editor, text: string) => {
      inserted.push(text);
      editor.commands.insertContent(`[${text}]`);
    },
  };
});

let editor: Editor;
let editorEnters = 0;

beforeEach(() => {
  inserted.length = 0;
  editorEnters = 0;
  // In the document, as in the app: keys reach the list on their way to it.
  const host = document.body.appendChild(document.createElement("div"));
  editor = new Editor({
    element: host,
    extensions: [StarterKit],
    content: "<p></p>",
    // As the template editor does: its own Enter handler runs before any plugin.
    editorProps: {
      handleKeyDown: (_view, event) => {
        if (event.key !== "Enter") return false;
        editorEnters += 1;
        return true;
      },
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <InlineVariableSuggestion editor={editor as never} />
    </QueryClientProvider>,
  );
});

afterEach(() => editor.destroy());

const type = (text: string) => act(() => void editor.chain().focus("end").insertContent(text).run());
const key = (name: string) => act(() => void fireEvent.keyDown(editor.view.dom, { key: name }));
const text = () => editor.state.doc.textContent;

describe("{{ trigger", () => {
  it("finds the query typed after {{ at the caret", () => {
    editor.commands.insertContent("IT IS {{ti");
    expect(findVariableTrigger(editor.state)).toEqual({ from: 7, to: 11, query: "ti" });
  });

  it("is not a trigger once the token is closed", () => {
    editor.commands.insertContent("{{date.time}} x");
    expect(findVariableTrigger(editor.state)).toBeNull();
  });
});

describe("InlineVariableSuggestion (X-8)", () => {
  it("opens the variable rows after {{, filtered by what follows", async () => {
    type("IT IS {{tim");
    const list = await screen.findByRole("listbox", { name: "Variables" });
    await waitFor(() => expect(list).toHaveTextContent("datetime.time"));
    expect(list).not.toHaveTextContent("weather.temperature");
  });

  it("replaces {{query with the highlighted variable on Enter", async () => {
    type("IT IS {{ti");
    await screen.findByRole("option", { name: /datetime\.time/ });
    key("Enter");
    expect(editorEnters).toBe(0);
    expect(inserted).toEqual(["{{datetime.time}}"]);
    expect(text()).toBe("IT IS [{{datetime.time}}]");
    expect(screen.queryByRole("listbox", { name: "Variables" })).toBeNull();
  });

  it("closes on Esc and keeps the text as typed", async () => {
    type("IT IS {{ti");
    await screen.findByRole("option", { name: /datetime\.time/ });
    key("Escape");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Variables" })).toBeNull());
    expect(text()).toBe("IT IS {{ti");
    expect(inserted).toEqual([]);
    // Typing on stays dismissed for this token.
    type("m");
    expect(screen.queryByRole("listbox", { name: "Variables" })).toBeNull();
  });

  it("moves the highlight with the arrow keys", async () => {
    type("{{");
    await screen.findAllByRole("option");
    const first = screen.getAllByRole("option")[0];
    expect(first).toHaveAttribute("aria-selected", "true");
    key("ArrowDown");
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
  });
});
