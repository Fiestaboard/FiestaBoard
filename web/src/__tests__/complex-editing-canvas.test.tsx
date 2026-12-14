import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasDrawTab } from "@/components/canvas-editor/canvas-draw-tab";
import { CanvasesPanel } from "@/components/canvas-editor/canvases-panel";
import type { Canvas, CanvasContent, CanvasShape, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";
import { makeCanvas } from "@/lib/canvas-editing";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return { ...actual, api: { ...(actual as { api: object }).api, getTemplateVariables: vi.fn() } };
});

beforeEach(() => {
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    colors: {},
    symbols: [],
    filters: [],
    formatting: {},
    syntax_examples: {},
  } as unknown as TemplateVariables);
});

const t = (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params ?? {})}`;

describe("CanvasDrawTab tool rail", () => {
  // The rail's Undo is the page's one canvases history (canvas stage R1).
  function Draw({ spy }: { spy: (c: CanvasContent) => void }) {
    return (
      <CanvasesHistoryHost
        initial={[{ ...makeCanvas("c", { row: 1, col: 1, rows: 1, cols: 1 }), content: {} }]}
        spy={(next) => spy(next[0].content ?? {})}
      >
        {({ canvases, onChange, onUndo, onRedo, canUndo, canRedo }) => (
          <CanvasDrawTab
            content={canvases[0].content}
            width={4}
            height={2}
            onContentChange={(c, step) => onChange([{ ...canvases[0], content: c }], step ? { key: step } : undefined)}
            onUndo={onUndo}
            onRedo={onRedo}
            canUndo={canUndo}
            canRedo={canRedo}
          />
        )}
      </CanvasesHistoryHost>
    );
  }

  it("chooses pad tools from the kit rail and undoes a stroke", async () => {
    const spy = vi.fn();
    render(<Draw spy={spy} />);
    const rail = screen.getByRole("group", { name: "Canvas tools" });
    expect(within(rail).getByRole("button", { name: "Brush" })).toHaveAttribute("aria-pressed", "true");
    expect(within(rail).queryByRole("button", { name: "Rectangle" })).toBeNull();
    const undo = within(rail).getByRole("button", { name: "Undo" });
    expect(undo).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId("pixel-pad"), { key: " " });
    expect(spy.mock.calls.at(-1)![0].pixels[0][0]).not.toBe(".");
    expect(undo).toBeEnabled();
    await userEvent.click(undo);
    expect(spy.mock.calls.at(-1)![0]).toEqual({});
    await userEvent.click(within(rail).getByRole("button", { name: "Eraser" }));
    expect(within(rail).getByRole("button", { name: "Eraser" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Draw-rail Undo across the canvas tabs (Fable M1, canvas stage R1)", () => {
  function Panel({ spy }: { spy: (c: Canvas[]) => void }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return (
      <QueryClientProvider client={client}>
        <CanvasesHistoryHost initial={[makeCanvas("sky", { row: 1, col: 1, rows: 1, cols: 1 })]} spy={spy}>
          {(hosted) => (
            <CanvasesPanel
              {...hosted}
              gridRows={10}
              gridCols={16}
              board={{ width: 64, height: 64, font: "3x5" }}
              issues={[]}
              error={null}
            />
          )}
        </CanvasesHistoryHost>
      </QueryClientProvider>
    );
  }

  // R1 replaced the pad's own history (pixels only, laid over later edits) with
  // the page's one history: the rail's Undo takes back the last step, whichever
  // tab made it, so a stroke and a shape added after it undo in that order.
  it("undoes the shape added after a stroke first, then the stroke", async () => {
    const user = userEvent.setup();
    const spy = vi.fn();
    render(<Panel spy={spy} />);
    await user.click(screen.getByRole("tab", { name: "Draw" }));
    fireEvent.keyDown(screen.getByTestId("pixel-pad"), { key: " " });
    const painted = spy.mock.calls.at(-1)![0][0].content as CanvasContent;
    expect(painted.pixels![0][0]).not.toBe(".");

    // A2: shapes are added from Layers' "+ Add".
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rectangle" }));
    expect((spy.mock.calls.at(-1)![0][0].content as CanvasContent).shapes).toHaveLength(1);

    const undo = within(screen.getByRole("group", { name: "Canvas tools" })).getByRole("button", { name: "Undo" });
    await user.click(undo);
    const shapeUndone = spy.mock.calls.at(-1)![0][0].content as CanvasContent;
    expect(shapeUndone.shapes ?? []).toHaveLength(0);
    expect(shapeUndone.pixels![0][0]).not.toBe(".");
    await user.click(undo);
    const strokeUndone = spy.mock.calls.at(-1)![0][0].content as CanvasContent;
    expect((strokeUndone.pixels ?? []).join("")).not.toMatch(/[^.]/);
  });
});
