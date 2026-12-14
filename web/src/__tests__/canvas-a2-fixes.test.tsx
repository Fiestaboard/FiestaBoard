// FABLE-2708 must-fixes: the desktop Pixels row's Clear, the phone stepper hold,
// focus after the inspector's actions, the stale Unbind prompt.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CanvasShapeInspector } from "@/components/canvas-editor/canvas-shape-inspector";
import { CanvasesPanel } from "@/components/canvas-editor/canvases-panel";
import type { Canvas, CanvasShape, TemplateVariables } from "@/lib/api";
import { api } from "@/lib/api";

import { CanvasesHistoryHost } from "./helpers/canvases-history-host";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return { ...actual, api: { ...(actual as { api: object }).api, getTemplateVariables: vi.fn() } };
});
beforeEach(() => {
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    variable_metadata: {},
    colors: {},
    symbols: [],
    filters: [],
    formatting: {},
    syntax_examples: {},
  } as unknown as TemplateVariables);
});
afterEach(() => vi.useRealTimers());

const BOARD = { width: 192, height: 104, font: "5x7" as const };
const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {node}
  </QueryClientProvider>
);
const painted = (): Canvas => ({
  id: "sky",
  area: { row: 1, col: 1, rows: 2, cols: 4 },
  bleed: [],
  scale: 1,
  text: "hide",
  content: { size: [4, 2], palette: { a: "#ff0000" }, pixels: ["aa..", ".a.."], shapes: [] },
});

function Panel({ spy }: { spy: (c: Canvas[]) => void }) {
  return wrap(
    <CanvasesHistoryHost initial={[painted()]} spy={spy}>
      {(hosted) => (
        <>
          <CanvasesPanel {...hosted} gridRows={13} gridCols={32} board={BOARD} issues={[]} error={null} />
          <button type="button" onClick={hosted.onUndo}>
            Host undo
          </button>
        </>
      )}
    </CanvasesHistoryHost>,
  );
}

describe("the desktop Pixels row (FABLE-2708 must-fix 3)", () => {
  it("Clear clears the painted pixels", async () => {
    const spy = vi.fn();
    render(<Panel spy={spy} />);
    const row = document.querySelector<HTMLElement>('[data-slot="canvas-pixels-row"]')!;
    await userEvent.setup().click(row.querySelector("button")!);
    expect(spy.mock.calls.at(-1)![0][0].content.pixels.join("")).toBe("........");
  });

  it("Clear is one undo step", async () => {
    const spy = vi.fn();
    render(<Panel spy={spy} />);
    const user = userEvent.setup();
    const row = document.querySelector<HTMLElement>('[data-slot="canvas-pixels-row"]')!;
    await user.click(row.querySelector("button")!);
    await user.click(screen.getByRole("button", { name: "Host undo" }));
    expect(spy.mock.calls.at(-1)![0][0].content.pixels).toEqual(["aa..", ".a.."]);
  });
});

function Peek({ spy }: { spy: (s: CanvasShape) => void }) {
  const [shape, setShape] = useState<CanvasShape>({ type: "rect", x: 10, y: 0, w: 4, h: 4, fill: "#fff" });
  return (
    <CanvasShapeInspector
      shape={shape}
      index={0}
      touch
      onChange={(next) => {
        spy(next);
        setShape(next);
      }}
    />
  );
}

describe("the phone's stepper (FABLE-2708 must-fix 4)", () => {
  it("holding + keeps climbing", () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    render(<Peek spy={spy} />);
    const plus = screen.getByRole("button", { name: "Increase X" });
    fireEvent.pointerDown(plus);
    // The first repeat after 450 ms, then one every 90 ms, each after a render.
    act(() => vi.advanceTimersByTime(450));
    for (let i = 0; i < 9; i++) act(() => vi.advanceTimersByTime(90));
    fireEvent.pointerUp(plus);
    expect((spy.mock.calls.at(-1)![0] as { x: number }).x).toBe(20);
  });
});
