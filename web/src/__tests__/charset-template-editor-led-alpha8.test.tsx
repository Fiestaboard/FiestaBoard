// @fiestaboard/ui 8.17.0-alpha.8 (FiestaUI #456) on the app's LED text editor:
// the kit's new strings arrive in the app's words, and the tablet tools (the
// app's own anchored toolbar at 640–1023 px and on coarse pointers) show and
// set a waiting text colour the way the kit's own toolbars do.
import { resolveCharacterSet } from "@fiestaboard/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CharsetTemplateEditor } from "@/components/charset-template-editor";

import enMessages from "../../messages/en.json";

const catalog = enMessages.templateEditor as Record<string, unknown>;
const restore: Array<() => void> = [];
function override(key: string, value: string) {
  const had = key in catalog;
  const previous = catalog[key];
  catalog[key] = value;
  restore.push(() => {
    if (had) catalog[key] = previous;
    else delete catalog[key];
  });
}

function mediaAt(width: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 767px")
      ? width < 768
      : query.includes("max-width: 639px")
        ? width < 640
        : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function mountEditor(initial: string) {
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <>
        <CharsetTemplateEditor
          charset={resolveCharacterSet("led_5x7")}
          value={value}
          onChange={setValue}
          boardWidth={32}
          boardLines={3}
          lineAlignments={["left", "left", "left"]}
          lineWrapEnabled={[false, false, false]}
          onLineAlignmentChange={vi.fn()}
          onLineWrapChange={vi.fn()}
        />
        <output data-testid="value">{value}</output>
      </>
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}

async function surfaceEditor() {
  const surface = await screen.findByRole("textbox", { name: "Template editor" });
  return (surface as TiptapEditorHTMLElement).editor!;
}

async function tabletEditor(initial: string) {
  mediaAt(640);
  mountEditor(initial);
  const editor = await surfaceEditor();
  await waitFor(() =>
    expect(document.querySelector('[data-slot="charset-editor-host"]')).toHaveAttribute("data-toolbar", "tablet"),
  );
  return editor;
}

afterEach(() => {
  while (restore.length) restore.pop()!();
  vi.unstubAllGlobals();
});

describe("LED text strings from the app's catalog", () => {
  it("says the board's last row in the app's words", async () => {
    override("lastRow", "Zeile {row} ist die letzte");
    mediaAt(1440);
    const user = userEvent.setup();
    mountEditor("A\nB\nC");
    const editor = await surfaceEditor();
    act(() => {
      editor.commands.focus("end");
    });
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Zeile 3 ist die letzte")).toBeInTheDocument();
  });

  it("gives the text colour hint for what is typed next in the app's words", async () => {
    override("textColorHintNext", "Färbt den nächsten Text");
    const user = userEvent.setup();
    const editor = await tabletEditor("HOT");
    act(() => {
      editor.commands.focus("end");
    });
    await user.click(screen.getByRole("button", { name: "Text color" }));
    expect(await screen.findByText("Färbt den nächsten Text")).toBeInTheDocument();
  });

  it("names the text colour sections with the kit's spelling", async () => {
    const user = userEvent.setup();
    await tabletEditor("HOT");
    await user.click(screen.getByRole("button", { name: "Text color" }));
    expect(await screen.findByRole("group", { name: "Text color" })).toBeVisible();
  });
});

describe("the tablet tools' text colour", () => {
  it("hints that a colour applies to the selected text when text is selected", async () => {
    const user = userEvent.setup();
    const editor = await tabletEditor("HOT DAY");
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 4 });
    });
    await user.click(screen.getByRole("button", { name: "Text color" }));
    expect(await screen.findByText("Colors the selected text")).toBeInTheDocument();
  });

  it("draws a waiting text colour pressed when the picker reopens", async () => {
    const user = userEvent.setup();
    const editor = await tabletEditor("HOT");
    act(() => {
      editor.commands.focus("end");
    });
    await user.click(screen.getByRole("button", { name: "Text color" }));
    await user.click(await screen.findByRole("button", { name: "Red text" }));
    await user.click(screen.getByRole("button", { name: "Text color" }));
    expect(await screen.findByRole("button", { name: "Red text" })).toHaveAttribute("aria-pressed", "true");
  });

  it("colours what is typed after a waiting colour is picked", async () => {
    const user = userEvent.setup();
    const editor = await tabletEditor("HOT");
    // Just after "HOT" on row 1 (the editor keeps the board's three rows).
    // Row 1 ends where the first hard break begins.
    let afterHot = 0;
    editor.state.doc.descendants((node, pos) => {
      if (!afterHot && node.type.name === "hardBreak") afterHot = pos;
    });
    act(() => {
      editor.commands.setTextSelection(afterHot);
    });
    await user.click(screen.getByRole("button", { name: "Text color" }));
    await user.click(await screen.findByRole("button", { name: "Red text" }));
    await user.keyboard("HI");
    await waitFor(() => expect(screen.getByTestId("value").textContent).toMatch(/^HOT\{\{red:HI\}\}\n/));
  });

  it("drops a waiting colour when the same colour is picked again", async () => {
    const user = userEvent.setup();
    const editor = await tabletEditor("HOT");
    act(() => {
      editor.commands.focus("end");
    });
    await user.click(screen.getByRole("button", { name: "Text color" }));
    await user.click(await screen.findByRole("button", { name: "Red text" }));
    await user.click(screen.getByRole("button", { name: "Text color" }));
    await user.click(await screen.findByRole("button", { name: "Red text" }));
    await user.click(screen.getByRole("button", { name: "Text color" }));
    expect(await screen.findByRole("button", { name: "Red text" })).toHaveAttribute("aria-pressed", "false");
  });
});
