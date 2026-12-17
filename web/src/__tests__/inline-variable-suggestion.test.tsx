import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

  it("keeps the inline sample visible while Enter inserts the token at the caret", async () => {
    type("IT IS {{condition");
    const row = await screen.findByRole("option", { name: /weather\.condition/, selected: true });
    expect(editor.view.dom).toHaveAttribute("aria-activedescendant", row.id);
    expect(within(row).getByText("Sunny")).toBeInTheDocument();
    expect(within(row).getByText("Enter")).toBeInTheDocument();
    key("Enter");
    expect(editorEnters).toBe(0);
    expect(inserted).toEqual(["{{weather.condition}}"]);
    expect(text()).toBe("IT IS [{{weather.condition}}]");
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

  // FABLE-2681 M2: on the last line of a tall board the list opened below the fold.
  it("opens above the line when there is no room below", async () => {
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 260 });
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({ left: 100, right: 100, top: 840, bottom: 860 });
    try {
      type("{{ti");
      const list = await screen.findByTestId("inline-variable-suggestion");
      await waitFor(() => expect(parseFloat(list.style.top)).toBe(840 - 4 - 260));
    } finally {
      if (height) Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  });

  it("opens below the line when there is room", async () => {
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({ left: 100, right: 100, top: 100, bottom: 120 });
    type("{{ti");
    const list = await screen.findByTestId("inline-variable-suggestion");
    await waitFor(() => expect(parseFloat(list.style.top)).toBe(124));
  });

  // S2: clicking the preview left the list floating.
  it("closes when the template loses focus", async () => {
    type("{{ti");
    await screen.findByRole("listbox", { name: "Variables" });
    act(() => void editor.commands.blur());
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "Variables" })).toBeNull());
  });

  // S6: the template says it controls the open list and which row is highlighted.
  it("ties the template to the list while it is open", async () => {
    type("{{ti");
    const list = await screen.findByRole("listbox", { name: "Variables" });
    const dom = editor.view.dom;
    await waitFor(() => expect(dom).toHaveAttribute("aria-expanded", "true"));
    expect(dom).toHaveAttribute("aria-controls", list.id);
    expect(dom.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[0].id);
    key("Escape");
    await waitFor(() => expect(dom).not.toHaveAttribute("aria-activedescendant"));
    expect(dom).not.toHaveAttribute("aria-expanded");
    expect(dom).not.toHaveAttribute("aria-controls");
  });

  // S5: no keyboard hints where there is no keyboard.
  it("hides the key hints on a coarse pointer", async () => {
    type("{{ti");
    await screen.findByRole("listbox", { name: "Variables" });
    expect(screen.getByTestId("variable-picker-hints")).toHaveClass("pointer-coarse:hidden");
  });

  // S7: {{red was three Random rows; the red tile is what was meant.
  it("offers colour tiles and fill space", async () => {
    type("{{red");
    const first = (await screen.findAllByRole("option"))[0];
    expect(first).toHaveAttribute("data-variable", "red");
    key("Enter");
    expect(inserted).toEqual(["{{red}}"]);
  });

  // FABLE-2681 R1: `{{`, Esc, delete the braces, move, `{{` again left the list
  // unplaced below the viewport while it still took Enter.
  it("places the list again after Esc, delete and a new {{", async () => {
    vi.spyOn(editor.view, "coordsAtPos").mockReturnValue({ left: 100, right: 100, top: 100, bottom: 120 });
    type("AB {{");
    await screen.findByTestId("inline-variable-suggestion");
    key("Escape");
    act(() => {
      const end = editor.state.doc.content.size - 1;
      editor
        .chain()
        .deleteRange({ from: end - 2, to: end })
        .setTextSelection(2)
        .run();
    });
    type("{{");
    act(() => void editor.chain().focus().insertContent("{{").run());
    const list = await screen.findByTestId("inline-variable-suggestion");
    await waitFor(() => expect(parseFloat(list.style.top)).toBe(124));
    expect(list.style.visibility).toBe("visible");
  });

  it("stays hidden and leaves Enter to the template until it has a place", async () => {
    vi.spyOn(editor.view, "coordsAtPos").mockImplementation(() => {
      throw new Error("no layout");
    });
    // Focus without tiptap's deferred scroll-into-view: that frame asks the
    // stubbed coordsAtPos too and throws outside the test (an unhandled error),
    // and the scroll is not what this test is about.
    act(() => void editor.chain().focus("end", { scrollIntoView: false }).insertContent("{{ti").run());
    const list = await screen.findByTestId("inline-variable-suggestion");
    expect(list.style.visibility).toBe("hidden");
    key("Enter");
    expect(inserted).toEqual([]);
    expect(editorEnters).toBe(1);
  });
});

// FABLE-WALK-4 Y-1's tail (the half of X-8 that did not land): a variable
// typed out in full becomes the chip the list would insert, so raw tokens
// stop sitting beside chips in Rich.
describe("typed }} (Y-1)", () => {
  it("turns a typed {{plugin.field}} that names a known variable into its chip", async () => {
    type("YEAR {{datetime.time");
    await screen.findByRole("option", { name: /datetime\.time/ });
    type("}");
    type("}");
    expect(inserted).toEqual(["{{datetime.time}}"]);
    expect(text()).toBe("YEAR [{{datetime.time}}]");
  });

  it("leaves a typed token that names no known variable as text", async () => {
    type("{{datetime.time");
    await screen.findByRole("option", { name: /datetime\.time/ });
    act(() => void editor.chain().focus("end").deleteRange({ from: 3, to: 16 }).run());
    type("nope.field}");
    type("}");
    expect(inserted).toEqual([]);
    expect(text()).toBe("{{nope.field}}");
  });
});

// FABLE-2685 should-fix 5: the hub reads `{{ date_time.year }}`; so does the typed-}} chip.
it("turns a typed token with spaces inside its braces into the chip", async () => {
  type("{{");
  await screen.findAllByRole("option");
  type(" datetime.time }");
  type("}");
  expect(inserted).toEqual(["{{datetime.time}}"]);
});
