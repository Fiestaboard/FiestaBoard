import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, it } from "vitest";

import {
  EditorShortcutList,
  SHORTCUT_LIST_MAX_H,
  useEditorShortcutList,
  useListRoomBelow,
} from "@/components/editor-shortcut-list";

function Harness({ boardViewport = false, anchored = true }: { boardViewport?: boolean; anchored?: boolean }) {
  const shortcuts = useEditorShortcutList();
  const templateRef = useRef<HTMLDivElement>(null);
  return (
    <div>
      <EditorShortcutList
        variant="header"
        state={shortcuts}
        anchorRef={anchored ? templateRef : undefined}
        boardViewport={boardViewport}
      />
      <EditorShortcutList variant="hint" state={shortcuts} anchorRef={templateRef} boardViewport={boardViewport} />
      <input aria-label="Page name" />
      <textarea aria-label="Plain text" />
      <div aria-label="Template" contentEditable suppressContentEditableWarning role="textbox" />
      <div ref={templateRef} data-testid="template-column" />
      <div role="alertdialog" aria-label="Delete page">
        <button type="button">Cancel</button>
      </div>
    </div>
  );
}

const dialog = () => screen.queryByRole("dialog", { name: "Keyboard shortcuts" });

function HeaderOnly() {
  const shortcuts = useEditorShortcutList();
  return <EditorShortcutList variant="header" state={shortcuts} />;
}

describe("EditorShortcutList", () => {
  it("opens the list when ? is pressed outside a text field", async () => {
    render(<Harness />);
    expect(dialog()).toBeNull();
    fireEvent.keyDown(document.body, { key: "?", shiftKey: true });
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it.each([
    ["the page name input", "Page name"],
    ["the plain-text textarea", "Plain text"],
    ["the contenteditable template", "Template"],
  ])("leaves ? as a typed character in %s", async (_where, label) => {
    render(<Harness />);
    const field = screen.getByLabelText(label);
    const event = fireEvent.keyDown(field, { key: "?", shiftKey: true });
    expect(event).toBe(true); // not prevented
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
  });

  it("ignores ? inside another open dialog, with an accelerator, or once already handled", async () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "?", shiftKey: true });
    fireEvent.keyDown(document.body, { key: "?", metaKey: true });
    const handled = new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
  });

  it("prevents the browser's default for ? and ignores auto-repeat", async () => {
    render(<Harness />);
    const repeat = fireEvent.keyDown(document.body, { key: "?", repeat: true });
    expect(repeat).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
    const first = fireEvent.keyDown(document.body, { key: "?" });
    expect(first).toBe(false); // preventDefault was called
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("leaves ? to a modal portal that has focus on a plain button (the formula editor)", async () => {
    render(<Harness />);
    const portal = document.createElement("div");
    portal.innerHTML =
      '<div role="dialog" aria-modal="true" aria-label="Formula editor"><button>Functions</button></div>';
    document.body.append(portal);
    const tab = portal.querySelector("button")!;
    tab.focus();
    fireEvent.keyDown(tab, { key: "?", shiftKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
    portal.remove();
  });

  it("leaves ? alone while an app overlay is open, even with focus outside it", async () => {
    render(<Harness />);
    const panel = document.createElement("div");
    panel.setAttribute("data-editor-overlay", "");
    document.body.append(panel);
    fireEvent.keyDown(document.body, { key: "?" });
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
    panel.remove();
    fireEvent.keyDown(document.body, { key: "?" });
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("still opens without an anchor (the template column hidden)", async () => {
    const user = userEvent.setup();
    render(<Harness anchored={false} />);
    await user.click(screen.getByRole("button", { name: "Shortcuts" }));
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("lists exactly the registry's bound editor shortcuts", async () => {
    render(<Harness />);
    fireEvent.keyDown(document.body, { key: "?" });
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    const terms = within(list)
      .getAllByRole("term")
      .map((dt) => dt.textContent);
    expect(terms).toEqual([
      "Undo",
      "Redo",
      "Insert a formula",
      "Apply a formula (formula editor)",
      "Open the formula at the caret",
      "Close a picker",
      "Leave draw mode",
      "Go to the toolbar · Esc comes back",
      "Save",
      "Show now / Save & update board",
      "Inspect the preview",
    ]);
    for (const title of ["Editing", "Page", "Preview"]) expect(within(list).getByText(title)).toBeInTheDocument();
    expect(within(list).getByText(/No single-key shortcuts while typing/)).toBeInTheDocument();
  });

  it("adds the preview's own keys only when the preview is a BoardViewport", async () => {
    render(<Harness boardViewport />);
    fireEvent.keyDown(document.body, { key: "?" });
    const list = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(list).getByText("Move the preview by one Note or column")).toBeInTheDocument();
    expect(within(list).getByText("Fit / Actual size")).toBeInTheDocument();
    // The View menu binds 1 (FP-3), so the list names it.
    expect(within(list).getByText("Actual size (preview)")).toBeInTheDocument();
  });

  it("opens from the header Shortcuts button, which advertises ?", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const button = screen.getByRole("button", { name: "Shortcuts" });
    expect(button).toHaveAttribute("aria-keyshortcuts", "? Control+/ Meta+/");
    await user.click(button);
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("opens from the toolbar hint, and only one list is open at a time", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /All shortcuts/ }));
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    fireEvent.keyDown(document.body, { key: "?" });
    await waitFor(() => expect(screen.getAllByRole("dialog", { name: "Keyboard shortcuts" })).toHaveLength(1));
  });

  it("opens with ⌘/ or Ctrl+/, from the template too (UX-9-1)", async () => {
    render(<Harness />);
    const chord = fireEvent.keyDown(screen.getByLabelText("Template"), { key: "/", metaKey: true });
    expect(chord).toBe(false);
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("leaves ⌘/ to another open dialog", async () => {
    render(<Harness />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "/", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(dialog()).toBeNull();
  });

  it("opens the toolbar hint's list when the hint is mounted, the header's otherwise (DD-W161)", async () => {
    const { unmount } = render(<Harness />);
    const hint = screen.getByRole("button", { name: /All shortcuts/ });
    const header = screen.getByRole("button", { name: "Shortcuts" });
    fireEvent.keyDown(document.body, { key: "?" });
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(hint).toHaveAttribute("aria-expanded", "true");
    expect(header).toHaveAttribute("aria-expanded", "false");
    unmount();

    render(<HeaderOnly />);
    fireEvent.keyDown(document.body, { key: "/", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.keyDown(document.body, { key: "?" });
    await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog()).toBeNull());
  });
});

// FABLE-2653 §3.1: the shortcut list is capped to the room under its anchor.
describe("useListRoomBelow", () => {
  function List({ open, bottom }: { open: boolean; bottom: number }) {
    const anchorRef = useRef<HTMLElement | null>(null);
    useListRoomBelow(open, anchorRef);
    return (
      <div
        ref={(el) => {
          anchorRef.current = el;
          if (el) el.getBoundingClientRect = () => ({ bottom }) as DOMRect;
        }}
      />
    );
  }
  const cap = () => document.documentElement.style.getPropertyValue(SHORTCUT_LIST_MAX_H);

  it("caps the open list at the room under the template header (1024×768)", () => {
    window.innerHeight = 768;
    const view = render(<List open bottom={182} />);
    expect(cap()).toBe(`${768 - 182 - 24}px`);
    view.rerender(<List open={false} bottom={182} />);
    expect(cap()).toBe("");
  });

  it("leaves a list with too little room below to the kit's flip", () => {
    window.innerHeight = 768;
    render(<List open bottom={600} />);
    expect(cap()).toBe("");
  });
});
