import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasDrawTab } from "@/components/canvas-editor/canvas-draw-tab";
import { CanvasesPanel } from "@/components/canvas-editor/canvases-panel";
import { CanvasLayers, describeShape, shapeIsBound } from "@/components/complex-editing/canvas-layers";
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

describe("describeShape / shapeIsBound", () => {
  it("names shapes by type and position and spells their geometry", () => {
    expect(describeShape({ type: "rect", x: 30, y: 26, w: 14, h: 8 }, 0, t)).toEqual({
      name: 'layerRect:{"n":1}',
      meta: 'layerMetaBox:{"x":"30","y":"26","w":"14","h":"8"}',
    });
    expect(describeShape({ type: "text", x: 2, y: 24, text: "64°", color: "#fff", font: "5x7" }, 3, t).name).toBe(
      'layerTextNamed:{"text":"64°"}',
    );
    expect(
      describeShape({ type: "text", x: 2, y: 24, text: "{{weather.temperature}}", color: "#fff" }, 3, t).name,
    ).toBe('layerText:{"n":4}');
    expect(describeShape({ type: "circle", cx: "{{sun.x}}", cy: 5, r: 4 }, 1, t).meta).toContain('"x":"ƒ"');
  });

  it("marks shapes that draw from data", () => {
    expect(shapeIsBound({ type: "rect", x: 0, y: 0, w: 1, h: 1 })).toBe(false);
    expect(shapeIsBound({ type: "rect", x: 0, y: 0, w: 1, h: 1, if: false })).toBe(false);
    expect(shapeIsBound({ type: "circle", cx: 1, cy: 1, r: 1, if: "{{weather.is_day}}" })).toBe(true);
    expect(shapeIsBound({ type: "line", x1: 0, y1: 0, x2: "{{x}}", y2: 1, stroke: "#fff" })).toBe(true);
    expect(shapeIsBound({ type: "rect", x: 0, y: 0, w: 1, h: 1, foreach: "{{items}}" })).toBe(true);
  });
});

describe("CanvasLayers", () => {
  const shapes: CanvasShape[] = [
    { type: "gradient", from: "#000", to: "#f80" },
    { type: "circle", cx: 40, cy: 10, r: 8, if: "{{weather.is_day}}" },
    { type: "text", x: 2, y: 24, text: "64°", color: "#fff" },
  ];

  it("lists shapes front to back with bound ones marked", () => {
    render(<CanvasLayers canvasId="sky" shapes={shapes} onShapesChange={vi.fn()} />);
    const list = screen.getByRole("list", { name: "Layers · sky" });
    const names = within(list)
      .getAllByRole("listitem")
      .map((item) => item.textContent ?? "");
    expect(names[0]).toContain("Text · 64°");
    expect(names[1]).toContain("Circle 2");
    expect(names[1]).toContain("Data");
    expect(names[2]).toContain("Gradient 1");
  });

  it("reorders shapes back into draw order", async () => {
    const onShapesChange = vi.fn();
    render(<CanvasLayers canvasId="sky" shapes={shapes} onShapesChange={onShapesChange} />);
    const items = within(screen.getByRole("list", { name: "Layers · sky" })).getAllByRole("listitem");
    items[0].focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");
    expect(onShapesChange).toHaveBeenCalledWith([shapes[0], shapes[2], shapes[1]]);
  });

  it("renders nothing for a canvas without shapes", () => {
    const { container } = render(<CanvasLayers canvasId="sky" shapes={[]} onShapesChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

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

    await user.click(screen.getByRole("tab", { name: "Shapes" }));
    await user.click(screen.getByRole("button", { name: "Add shape" }));
    expect((spy.mock.calls.at(-1)![0][0].content as CanvasContent).shapes).toHaveLength(1);

    await user.click(screen.getByRole("tab", { name: "Draw" }));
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
