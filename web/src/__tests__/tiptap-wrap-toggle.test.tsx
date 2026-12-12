/**
 * X-1: the template editor wraps a line with the wrap plan, from the toolbar's
 * wrap toggle and from the overflow card (requestTemplateWrap): a wrap that
 * needs rows pushes the lines below down as ONE undo step, and on a full board
 * nothing changes. Turning wrap off is unchanged.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Editor } from "@tiptap/react";
import { type ComponentProps, createRef } from "react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  TipTapTemplateEditor,
  type TipTapTemplateEditorHandle,
} from "@/components/tiptap-template-editor/TipTapTemplateEditor";

vi.mock("sonner", () => ({
  toast: Object.assign(
    vi.fn(() => "toast-1"),
    { error: vi.fn(), dismiss: vi.fn() },
  ),
}));

type Props = ComponentProps<typeof TipTapTemplateEditor>;

const LONG = "THIS LINE IS MUCH TOO LONG FOR THE KITCHEN";
const KITCHEN = [LONG, "LUNCH AT NOON", "", "BACK BY 2", "", ""];

function renderEditor(lines: string[], props: Partial<Props> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChange = vi.fn();
  const onLineWrapChange = vi.fn();
  const ref = createRef<TipTapTemplateEditorHandle>();
  const ui = (more: Partial<Props>) => (
    <QueryClientProvider client={client}>
      <TipTapTemplateEditor
        ref={ref}
        value={lines.join("\n")}
        onChange={onChange}
        onLineWrapChange={onLineWrapChange}
        onLineAlignmentChange={vi.fn()}
        lineWrapEnabled={Array(6).fill(false)}
        lineAlignments={Array(6).fill("left")}
        boardLines={6}
        boardWidth={22}
        {...props}
        {...more}
      />
    </QueryClientProvider>
  );
  const view = render(ui({}));
  return { onChange, onLineWrapChange, ref, rerender: (more: Partial<Props>) => view.rerender(ui(more)) };
}

async function editorWithCaretOnLine1(): Promise<Editor> {
  let editor: Editor | undefined;
  await waitFor(() => {
    editor = (document.querySelector(".ProseMirror") as (HTMLElement & { editor?: Editor }) | null)?.editor;
    expect(editor).toBeDefined();
  });
  act(() => {
    editor!.commands.setTextSelection(2);
  });
  return editor!;
}

// The labelled toolbar (W5-B2) names it "Wrap this line onto the rows below".
const toggle = () => screen.findByRole("button", { name: /wrap this line onto the rows below/i });

/** The wrap state the editor last reported for one row. */
function lastWrap(spy: ReturnType<typeof vi.fn>, row: number): boolean | undefined {
  return spy.mock.calls.filter(([index]) => index === row).at(-1)?.[1];
}

beforeEach(() => {
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.dismiss).mockClear();
});

describe("the toolbar wrap toggle (X-1)", () => {
  it("pushes the lines below down and turns wrap on", async () => {
    const { onChange, onLineWrapChange } = renderEditor(KITCHEN);
    await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    expect(onChange).toHaveBeenLastCalledWith([LONG, "", "LUNCH AT NOON", "", "BACK BY 2", ""].join("\n"));
    await waitFor(() => expect(lastWrap(onLineWrapChange, 0)).toBe(true));
    expect(lastWrap(onLineWrapChange, 2)).toBe(false);
  });

  it("is undone in one step, rows and wrap together", async () => {
    const { onChange, onLineWrapChange } = renderEditor(KITCHEN);
    const editor = await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    await waitFor(() => expect(lastWrap(onLineWrapChange, 0)).toBe(true));
    act(() => {
      editor.commands.undo();
    });
    expect(onChange).toHaveBeenLastCalledWith(KITCHEN.join("\n"));
    await waitFor(() => expect(lastWrap(onLineWrapChange, 0)).toBe(false));
  });

  it("changes nothing on a full board and says why", async () => {
    const { onChange, onLineWrapChange } = renderEditor([LONG, "B", "C", "D", "E", "F"], {
      boardName: "Kitchen board",
    });
    await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    expect(onChange).not.toHaveBeenCalled();
    expect(onLineWrapChange).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Kitchen board has 6 rows · this needs 7");
  });

  it("turns wrap off directly", async () => {
    const { onChange, onLineWrapChange } = renderEditor(KITCHEN, { lineWrapEnabled: [true, ...Array(5).fill(false)] });
    await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    expect(onLineWrapChange).toHaveBeenCalledWith(0, false);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("turning wrap off again (FABLE-2680)", () => {
  it("takes back the wrapped toast", async () => {
    const { rerender, onLineWrapChange } = renderEditor(KITCHEN);
    await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    await waitFor(() => expect(lastWrap(onLineWrapChange, 0)).toBe(true));
    rerender({ lineWrapEnabled: [true, ...Array(5).fill(false)] });
    await editorWithCaretOnLine1();
    await userEvent.click(await toggle());
    expect(toast.dismiss).toHaveBeenCalledWith("toast-1");
  });
});

describe("the overflow card's wrap request (X-1)", () => {
  it("is taken by the editor's wrapLines and wraps with the plan", async () => {
    const { onChange, ref } = renderEditor(KITCHEN);
    await editorWithCaretOnLine1();
    let taken = false;
    act(() => {
      taken = ref.current!.wrapLines([1]);
    });
    expect(taken).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith([LONG, "", "LUNCH AT NOON", "", "BACK BY 2", ""].join("\n"));
    expect(toast).toHaveBeenCalledWith("Line 1 wrapped", expect.anything());
  });
});

describe("the cut text in the template (X-1)", () => {
  const cut = () => [...document.querySelectorAll('[data-slot="overflow-cut"]')].map((el) => el.textContent).join("");

  it("underlines the characters past the board's width on a line the card lists", async () => {
    renderEditor(KITCHEN, { cutLines: [1] });
    await waitFor(() => expect(cut()).toBe("LONG FOR THE KITCHEN"));
  });

  // FABLE-2680 should-fix: the cut text soft-wraps with the rest of the row.
  it("lets the underlined text wrap with the row", async () => {
    renderEditor(KITCHEN, { cutLines: [1] });
    await waitFor(() => expect(document.querySelector('[data-slot="overflow-cut"]')).not.toBeNull());
    expect(document.querySelector('[data-slot="overflow-cut"]')?.getAttribute("style")).toContain(
      "white-space: inherit",
    );
  });

  it("underlines nothing on a line that wraps", async () => {
    renderEditor(KITCHEN, { lineWrapEnabled: [true, ...Array(5).fill(false)], cutLines: [1] });
    await editorWithCaretOnLine1();
    expect(cut()).toBe("");
  });

  // FABLE-WALK-4 Y-1: the mark follows the card's measure, never raw characters.
  it("underlines nothing on a line the card does not list", async () => {
    renderEditor(KITCHEN);
    await editorWithCaretOnLine1();
    expect(cut()).toBe("");
  });

  it("underlines nothing in typed syntax the board shows whole (Y-1)", async () => {
    renderEditor(["", "", "", "", "", ""], { cutLines: [1] });
    const editor = await editorWithCaretOnLine1();
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("YEAR {{date_time.year}} OK", 1));
    });
    expect(editor.getText()).toContain("{{date_time.year}}");
    expect(cut()).toBe("");
  });
});
