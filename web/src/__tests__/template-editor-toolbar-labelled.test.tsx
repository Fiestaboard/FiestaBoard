import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TemplateEditorToolbar } from "@/components/tiptap-template-editor/components/TemplateEditorToolbar";

// FABLE-WALK-3 X-7 / X-9 (07c 435:58992 at 1440, 437:60460 at 1024): the
// desktop toolbar's order, its labels, Draw's brush, Import leaving it, one
// tab stop, and a Colors popover that stays open.

const inserted: string[] = [];
vi.mock("@fiestaboard/ui", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    // As the real one does, insertion takes focus away from the toolbar, and
    // the editor's own focus lands a frame later (TipTap focuses in a rAF).
    insertTemplateContent: (_editor: unknown, text: string) => {
      inserted.push(text);
      (document.activeElement as HTMLElement | null)?.blur?.();
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-fake-template]")?.focus());
    },
  };
});

function fakeEditor(dom: HTMLElement = document.createElement("div")) {
  const chain = new Proxy({}, { get: (_t, key) => (key === "run" ? () => true : () => chain) });
  return {
    can: () => ({ undo: () => true, redo: () => true }),
    state: { selection: { from: 0, to: 0 }, doc: { textBetween: () => "" } },
    chain: () => chain,
    commands: { focus: vi.fn() },
    view: { focus: vi.fn(), dom },
    on: vi.fn(),
    off: vi.fn(),
  };
}

/** Desktop, fine pointer; `wide` decides whether the header carries Export ▾. */
function setViewport(wide: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === "(min-width: 1024px)" ? wide : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function renderToolbar(props: Record<string, unknown> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TemplateEditorToolbar
        editor={fakeEditor() as never}
        onDrawModeToggle={vi.fn()}
        onWrapToggle={vi.fn()}
        onAlignmentChange={vi.fn()}
        onSyncFromBoard={vi.fn()}
        {...props}
      />
    </QueryClientProvider>,
  );
}

const original = window.matchMedia;
beforeEach(() => {
  inserted.length = 0;
  setViewport(true);
});
afterEach(() => {
  window.matchMedia = original;
});

const toolbar = () => screen.getByRole("toolbar", { name: "Editor tools" });
const names = () =>
  within(toolbar())
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label"));

describe("TemplateEditorToolbar, labelled (X-7)", () => {
  it("orders the tools undo · redo | clipboard | Variable, Color, Draw, Spacing, Formula | wrap | align", async () => {
    renderToolbar();
    await screen.findByRole("button", { name: "Variable" });
    expect(names()).toEqual([
      "Undo",
      "Redo",
      "Cut",
      "Copy",
      "Paste",
      "Variable",
      "Color",
      "Draw on board",
      "Spacing",
      expect.stringMatching(/^Insert formula/),
      "Wrap this line onto the rows below",
      "Align left",
      "Align center",
      "Align right",
    ]);
  });

  it("gives each insert tool a visible label that shows from 1280 px", async () => {
    renderToolbar();
    for (const [name, label] of [
      ["Variable", "Variable"],
      ["Color", "Color"],
      ["Draw on board", "Draw"],
      ["Spacing", "Spacing"],
      [/^Insert formula/, "Formula"],
    ] as const) {
      const tool = await screen.findByRole("button", { name });
      const text = within(tool).getByText(label);
      expect(text).toHaveClass("hidden", "xl:inline");
    }
  });

  it("draws Draw as a brush, not a pencil", () => {
    renderToolbar();
    const draw = screen.getByRole("button", { name: "Draw on board" });
    expect(draw.querySelector("svg.lucide-brush")).not.toBeNull();
    expect(draw.querySelector("svg.lucide-pencil")).toBeNull();
  });

  it("names the wrap toggle by what it does", () => {
    renderToolbar({ currentWrapEnabled: true });
    expect(screen.getByRole("button", { name: "Wrap this line onto the rows below" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("leaves Import from board to the header's Export menu from 1024 px", () => {
    renderToolbar();
    expect(screen.queryByRole("button", { name: /Import from board/ })).toBeNull();
  });

  it("keeps Import from board in the toolbar below 1024 px, where the header has no Export menu", () => {
    setViewport(false);
    renderToolbar();
    expect(within(toolbar()).getByRole("button", { name: "Import from board…" })).toBeInTheDocument();
  });

  it("is one tab stop; the arrow keys move between tools", async () => {
    renderToolbar();
    await screen.findByRole("button", { name: "Variable" });
    const stops = within(toolbar())
      .getAllByRole("button")
      .filter((button) => button.tabIndex === 0);
    expect(stops).toHaveLength(1);
    // Cut and Copy are disabled with nothing selected, so the walk skips them.
    const paste = screen.getByRole("button", { name: "Paste" });
    paste.focus();
    fireEvent.keyDown(paste, { key: "ArrowRight" });
    const variable = screen.getByRole("button", { name: "Variable" });
    expect(variable).toHaveFocus();
    expect(variable.tabIndex).toBe(0);
    expect(paste.tabIndex).toBe(-1);
    fireEvent.keyDown(variable, { key: "ArrowLeft" });
    fireEvent.keyDown(paste, { key: "ArrowLeft" });
    expect(screen.getByRole("button", { name: "Redo" })).toHaveFocus();
  });
});

describe("Colors popover (X-9)", () => {
  /** The template is a textarea standing in for the editor's DOM. */
  async function openColors(template?: HTMLElement) {
    const user = userEvent.setup();
    renderToolbar(template ? { editor: fakeEditor(template) } : {});
    await user.click(await screen.findByRole("button", { name: "Color" }));
    return user;
  }

  it("stays open after a colour is picked", async () => {
    const user = await openColors();
    await user.click(screen.getByRole("option", { name: /Blue/ }));
    await user.click(screen.getByRole("option", { name: /Blue/ }));
    expect(inserted).toEqual(["{{blue}}", "{{blue}}"]);
    expect(screen.getByRole("listbox", { name: /color/i })).toBeInTheDocument();
  });

  it("picks a colour with 1–8 while it is open", async () => {
    const user = await openColors();
    await user.keyboard("3");
    await user.keyboard("8");
    expect(inserted).toEqual(["{{yellow}}", "{{black}}"]);
  });

  it("closes on Esc and on an outside click", async () => {
    const user = await openColors();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Color" }));
    expect(screen.getByRole("listbox", { name: /color/i })).toBeInTheDocument();
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
  });

  it("leaves digits alone once it is closed", async () => {
    const user = await openColors();
    await user.keyboard("{Escape}");
    await user.keyboard("3");
    expect(inserted).toEqual([]);
  });

  // FABLE-2681 M1: a digit typed in the template is text, never a tile. Y-10
  // option C: focus moving into the template also closes Colors.
  it("leaves digits typed in the template to the template, and closes", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    try {
      const user = await openColors(template);
      await user.click(screen.getByRole("option", { name: /Blue/ }));
      // Once the pick has handed focus back to Color, the user goes to the template.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      act(() => template.focus());
      await user.keyboard("3 PM");
      expect(inserted).toEqual(["{{blue}}"]);
      expect(template.value).toBe("3 PM");
      await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
    } finally {
      template.remove();
    }
  });

  // FABLE-WALK-4 Y-10 (option C): after a swatch click focus is back on Color,
  // so "1–8 pick" stays true for the next key.
  it("puts focus back on Color after a swatch click, so a digit then picks", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    template.setAttribute("data-fake-template", "");
    try {
      const user = await openColors(template);
      await user.click(screen.getByRole("option", { name: /Blue/ }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      expect(screen.getByRole("button", { name: "Color" })).toHaveFocus();
      await user.keyboard("3");
      expect(inserted).toEqual(["{{blue}}", "{{yellow}}"]);
      expect(template.value).toBe("");
    } finally {
      template.remove();
    }
  });

  // FABLE-2685 should-fix 2: after a pick focus is on Color, so " PM" went
  // nowhere. A key that is not 1–8 closes Colors and is typed in the template.
  it("types a letter pressed on Color into the template and closes Colors", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    const typed: string[] = [];
    const editor = {
      ...fakeEditor(template),
      view: { focus: () => template.focus(), dom: template },
      commands: { focus: vi.fn(), insertContent: (text: string) => typed.push(text) },
    };
    try {
      const user = userEvent.setup();
      renderToolbar({ editor });
      const color = await screen.findByRole("button", { name: "Color" });
      await user.click(color);
      color.focus();
      await user.keyboard("P");
      expect(typed).toEqual(["P"]);
      await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
      expect(template).toHaveFocus();
    } finally {
      template.remove();
    }
  });

  it("closes on a click into the template, and a digit then types", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    try {
      const user = await openColors(template);
      await user.click(template);
      await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
      await user.keyboard("3");
      expect(template.value).toBe("3");
      expect(inserted).toEqual([]);
    } finally {
      template.remove();
    }
  });

  it("puts focus back on Color after a digit pick, so a run of digits keeps picking", async () => {
    const user = await openColors();
    await user.keyboard("3");
    expect(screen.getByRole("button", { name: "Color" })).toHaveFocus();
  });

  it("closes when Tab leaves it", async () => {
    const user = await openColors();
    // Tab from Color walks into the strip (still inside); Shift+Tab leaves.
    await user.tab();
    expect(screen.getByRole("listbox", { name: /color/i })).toBeInTheDocument();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
  });

  // FABLE-2681 S3: one row that covers only the card's header line.
  it("is one numbered strip: eight swatches labelled 1–8", async () => {
    await openColors();
    const strip = screen.getByRole("listbox", { name: /color/i });
    const swatches = within(strip).getAllByRole("option").slice(0, 8);
    expect(swatches.map((s) => s.textContent)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(screen.getByText("Stays open · 1–8 pick · Esc closes")).toBeInTheDocument();
  });

  // FABLE-2681 R2: `5 1 8` gave one tile, then "18" as text.
  it("picks a run of digits: 5, 1, 8 make three tiles and focus stays on Color", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    template.setAttribute("data-fake-template", "");
    try {
      const user = await openColors(template);
      for (const digit of ["5", "1", "8"]) {
        await user.keyboard(digit);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      expect(inserted).toEqual(["{{blue}}", "{{red}}", "{{black}}"]);
      expect(template.value).toBe("");
      expect(screen.getByRole("button", { name: "Color" })).toHaveFocus();
    } finally {
      template.remove();
    }
  });

  // Y-10 option C: focus in the template closes it too (see the M1 test), so
  // only "elsewhere" is left to check here.
  it("closes when focus leaves the toolbar", async () => {
    const template = document.body.appendChild(document.createElement("textarea"));
    const elsewhere = document.body.appendChild(document.createElement("button"));
    try {
      await openColors(template);
      act(() => elsewhere.focus());
      await waitFor(() => expect(screen.queryByRole("listbox", { name: /color/i })).toBeNull());
    } finally {
      template.remove();
      elsewhere.remove();
    }
  });
});
