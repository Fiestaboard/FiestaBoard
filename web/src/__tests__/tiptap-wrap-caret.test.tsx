/**
 * Z-5 (07c 464:75980): the caret only ever sits in a drawn row. The blank
 * lines a wrap is using are drawn at no height; a move that lands in one goes
 * on to the next numbered line (or back to the wrapped line's end).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";

vi.mock("@/lib/api", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    api: {
      ...(mod.api as object),
      getTemplateVariables: vi.fn().mockResolvedValue({ variables: {}, max_lengths: {}, colors: {}, symbols: [] }),
    },
  };
});

type Props = ComponentProps<typeof TipTapTemplateEditor>;

const WRAPPED = "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE\n\n\nLUNCH AT NOON\n\n";

function renderEditor(props: Partial<Props> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TipTapTemplateEditor
        value={WRAPPED}
        onChange={vi.fn()}
        showToolbar={false}
        boardLines={6}
        boardWidth={22}
        lineWrapEnabled={[true, false, false, false, false, false]}
        {...props}
      />
    </QueryClientProvider>,
  );
}

async function editorOf(): Promise<Editor> {
  let editor: Editor | undefined;
  await waitFor(() => {
    const dom = document.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null;
    editor = dom?.editor;
    expect(editor).toBeDefined();
  });
  return editor!;
}

/** The document position where a 0-based template line starts. */
function lineStart(editor: Editor, line: number): number {
  let pos = 1;
  let at = 0;
  editor.state.doc.firstChild!.forEach((child, offset) => {
    if (at === line) return;
    if (child.type.name === "hardBreak") {
      at++;
      if (at === line) pos = 1 + offset + 1;
    }
  });
  return pos;
}

describe("the caret after a pushing wrap (Z-5)", () => {
  it("goes on to the next numbered line from a blank line the wrap is using", async () => {
    renderEditor();
    const editor = await editorOf();
    await waitFor(() => expect(document.querySelector('[data-slot="board-break"]')).not.toBeNull());
    act(() => {
      editor.commands.setTextSelection(1);
    });
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 1));
    });
    expect(screen.getByTestId("template-card-meta")).toHaveTextContent("Ln 4, Col 1");
  });

  it("goes back to the wrapped line's end when it moves up into one", async () => {
    renderEditor();
    const editor = await editorOf();
    await waitFor(() => expect(document.querySelector('[data-slot="board-break"]')).not.toBeNull());
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 3));
    });
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 2));
    });
    expect(screen.getByTestId("template-card-meta")).toHaveTextContent("Ln 1, Col 50");
  });

  it("leaves a blank line no wrap is using alone", async () => {
    renderEditor();
    const editor = await editorOf();
    await waitFor(() => expect(document.querySelector('[data-slot="board-break"]')).not.toBeNull());
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 4));
    });
    expect(screen.getByTestId("template-card-meta")).toHaveTextContent("Ln 5, Col 1");
  });
});

describe("typing in a wrapped line re-runs the wrap plan (Z-5)", () => {
  /** The end of the first line (before its hard break). */
  function firstLineEnd(editor: Editor): number {
    let end = 0;
    editor.state.doc.firstChild!.forEach((child, offset) => {
      if (!end && child.type.name === "hardBreak") end = 1 + offset;
    });
    return end;
  }

  it("pushes the lines below down when the line needs another row", async () => {
    const onChange = vi.fn();
    renderEditor({ onChange });
    const editor = await editorOf();
    act(() => {
      editor.commands.setTextSelection(firstLineEnd(editor));
      editor.commands.insertContent(" AND THE WAREHOUSE");
    });
    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE AND THE WAREHOUSE\n\n\n\nLUNCH AT NOON\n",
      ),
    );
  });

  it("undoes the typing and the push as one step, typed mid-line too", async () => {
    const onChange = vi.fn();
    renderEditor({ onChange });
    const editor = await editorOf();
    // Right after "HELLO", away from the line's end where the push lands.
    let afterHello = 0;
    editor.state.doc.descendants((node, pos) => {
      if (!afterHello && node.isText && node.text?.includes("HELLO")) afterHello = pos + node.text.indexOf("HELLO") + 5;
    });
    act(() => {
      editor.commands.setTextSelection(afterHello);
      editor.commands.insertContent(" AND THE WAREHOUSE");
    });
    await waitFor(() => expect(onChange.mock.lastCall?.[0]).toContain("\n\n\n\nLUNCH"));
    act(() => {
      editor.commands.undo();
    });
    expect(onChange).toHaveBeenLastCalledWith(WRAPPED);
  });
});

describe("Up from below the line under a wrap (FABLE-2687 M2)", () => {
  it("lands on that line, not the wrapped line's end", async () => {
    renderEditor({ value: "HELLO WORLD AND WELCOME TO EVERYONE IN THE OFFICE\n\n\nLUNCH AT NOON\nLAST\n" });
    const editor = await editorOf();
    await waitFor(() => expect(document.querySelector('[data-slot="board-break"]')).not.toBeNull());
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 4));
    });
    // The browser's Up from the start of line 5 at column 1 resolves into a blank line the wrap uses.
    act(() => {
      editor.commands.setTextSelection(lineStart(editor, 2));
    });
    expect(screen.getByTestId("template-card-meta")).toHaveTextContent("Ln 4, Col 1");
  });
});
