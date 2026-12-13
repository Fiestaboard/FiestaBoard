/**
 * W4-A (W-12, KIT-ASKS "tooltips on disabled buttons"): a disabled Undo or
 * Redo still answers a hover, as Word's does: "Nothing to undo". Browsers
 * deliver pointerover to a disabled button but no mouse events, which is why
 * a tooltip on the button itself never opens.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { PlainTemplateToolbar } from "@/components/plain-template-toolbar";
import { TemplateEditorToolbar } from "@/components/tiptap-template-editor/components/TemplateEditorToolbar";

vi.mock("@/lib/api", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    api: {
      ...(mod.api as Record<string, unknown>),
      getTemplateVariables: vi.fn().mockResolvedValue({ variables: {}, colors: {}, formatting: {} }),
    },
  };
});

function wrap(children: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>);
}

describe("disabled Undo and Redo in the rich toolbar", () => {
  it("says Nothing to undo on a hover over a disabled Undo", async () => {
    wrap(<TemplateEditorToolbar editor={null} />);
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toBeDisabled();
    fireEvent.pointerOver(undo);
    expect(await screen.findByText("Nothing to undo", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it("says Nothing to redo on a hover over a disabled Redo", async () => {
    wrap(<TemplateEditorToolbar editor={null} />);
    const redo = screen.getByRole("button", { name: "Redo" });
    expect(redo).toBeDisabled();
    fireEvent.pointerOver(redo);
    expect(await screen.findByText("Nothing to redo", {}, { timeout: 2000 })).toBeInTheDocument();
  });
});

describe("disabled Undo and Redo in the plain toolbar", () => {
  it("says Nothing to undo and Nothing to redo on a hover", async () => {
    wrap(<PlainTemplateToolbar onInsert={vi.fn()} moreContent={null} />);
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toBeDisabled();
    fireEvent.pointerOver(undo);
    expect(await screen.findByText("Nothing to undo", {}, { timeout: 2000 })).toBeInTheDocument();
    fireEvent.pointerOver(screen.getByRole("button", { name: "Redo" }));
    expect(await screen.findByText("Nothing to redo", {}, { timeout: 2000 })).toBeInTheDocument();
  });
});
