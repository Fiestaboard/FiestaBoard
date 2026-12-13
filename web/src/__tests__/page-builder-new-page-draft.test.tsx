/**
 * FABLE-WALK-4 Y-3: a new page keeps what you type in this browser
 * (`fiestaboard-page-draft-new`) so a closed tab can bring it back. The leave
 * guard's "Discard changes" must drop it, a restore must say so for as long as
 * the text stands unsaved, and a reload with the text kept asks nothing.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return {
    ...actual,
    api: {
      ...(actual as { api: object }).api,
      renderTemplate: vi.fn(),
      getTemplateVariables: vi.fn(),
      getPage: vi.fn(),
      updatePage: vi.fn(),
      getBoardSettings: vi.fn(),
    },
  };
});

import { PageBuilder, type PageBuilderHandle } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import { api } from "@/lib/api";

const KEY = "fiestaboard-page-draft-new";
const left = Array.from({ length: 6 }, () => ({ alignment: "left" as const, wrap: false }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    colors: {},
    symbols: [],
    filters: [],
    formatting: {},
    syntax_examples: {},
  });
  vi.mocked(api.renderTemplate).mockResolvedValue({ rendered: "", lines: [], line_count: 0 });
  vi.mocked(api.getBoardSettings).mockResolvedValue({ board_type: "black", boards: [], devices: ["flagship"] });
});

function renderNewPage() {
  const ref = createRef<PageBuilderHandle>();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <PageBuilder ref={ref} onClose={vi.fn()} />
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>,
  );
  return ref;
}

const type = (ref: React.RefObject<PageBuilderHandle | null>, line: string) =>
  act(() =>
    ref.current!.applyContent({
      name: "",
      type: "template",
      device_type: "flagship",
      template: [line, "", "", "", "", ""],
      line_metadata: left,
    }),
  );

const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null")?.templateLines?.[0] ?? null;

describe("new page local draft (Y-3)", () => {
  it("drops the kept text when the editor is told to discard it", async () => {
    const ref = renderNewPage();
    await waitFor(() => expect(ref.current).not.toBeNull());
    type(ref, "REMEMBER ME");
    await waitFor(() => expect(stored()).toBe("REMEMBER ME"), { timeout: 2500 });
    act(() => ref.current!.discardLocalDraft());
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("does not write the text back after a discard, even with a save pending", async () => {
    const ref = renderNewPage();
    await waitFor(() => expect(ref.current).not.toBeNull());
    type(ref, "REMEMBER ME");
    act(() => ref.current!.discardLocalDraft());
    await new Promise((resolve) => setTimeout(resolve, 1300));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("asks nothing on reload once the kept text matches the editor", async () => {
    const ref = renderNewPage();
    await waitFor(() => expect(ref.current).not.toBeNull());
    type(ref, "REMEMBER ME");
    await waitFor(() => expect(stored()).toBe("REMEMBER ME"), { timeout: 2500 });
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("still asks on reload before the text is kept", async () => {
    const ref = renderNewPage();
    await waitFor(() => expect(ref.current).not.toBeNull());
    type(ref, "NOT KEPT YET");
    await waitFor(() => expect(ref.current!.hasUnsavedChanges()).toBe(true));
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("keeps saying the text was restored while it stands unsaved", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        name: "",
        templateLines: ["REMEMBER ME", "", "", "", "", ""],
        lineAlignments: left.map((l) => l.alignment),
        lineWrapEnabled: left.map((l) => l.wrap),
        timestamp: Date.now(),
      }),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderNewPage();
      expect(await screen.findByText(/Restored what you were typing/)).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(6000));
      expect(screen.getByText(/Restored what you were typing/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

// FABLE-2684 must-fix 1: nothing typed is nothing kept, and nothing restored.
describe("an empty new page (FABLE-2684 M1)", () => {
  const seed = (line: string) =>
    localStorage.setItem(
      KEY,
      JSON.stringify({
        name: "",
        templateLines: [line, "", "", "", "", ""],
        lineAlignments: left.map((l) => l.alignment),
        lineWrapEnabled: left.map((l) => l.wrap),
        timestamp: Date.now(),
      }),
    );

  it("keeps nothing for a page nothing was typed on", async () => {
    const ref = renderNewPage();
    await waitFor(() => expect(ref.current).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 1400));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("says nothing was restored from a kept draft with nothing in it", async () => {
    seed("");
    renderNewPage();
    await screen.findByPlaceholderText("My Custom Page");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByText(/Restored what you were typing/)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("drops the notice and the kept text once the restored text is all removed", async () => {
    seed("REMEMBER ME");
    const ref = renderNewPage();
    expect(await screen.findByText(/Restored what you were typing/)).toBeInTheDocument();
    type(ref, "");
    await waitFor(() => expect(screen.queryByText(/Restored what you were typing/)).toBeNull());
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull(), { timeout: 2500 });
  });
});

// F7-2 (Figma 483:79151): the notice is the state line, with its way out.
// No banner row; "Start fresh" empties the template in one step and drops the
// kept text; the next edit ends the notice.
describe("a restored new page (F7-2)", () => {
  const seed = (line: string) =>
    localStorage.setItem(
      KEY,
      JSON.stringify({
        name: "",
        templateLines: [line, "", "", "", "", ""],
        lineAlignments: left.map((l) => l.alignment),
        lineWrapEnabled: left.map((l) => l.wrap),
        timestamp: Date.now(),
      }),
    );
  const stateLine = () => screen.getAllByTestId("page-editor-save-state")[0];

  it("says it in the state line, not in a banner", async () => {
    seed("REMEMBER ME");
    renderNewPage();
    await waitFor(() => expect(stateLine()).toHaveTextContent("Restored what you were typing"));
    expect(screen.queryByText(/It isn.t saved yet/)).toBeNull();
    expect(screen.getAllByText(/Restored what you were typing/)).toHaveLength(1);
  });

  it("offers Start fresh, which drops the kept text and says Unsaved", async () => {
    seed("REMEMBER ME");
    const confirm = vi.spyOn(window, "confirm");
    renderNewPage();
    const startFresh = await screen.findByRole("button", { name: "Start fresh" });
    act(() => startFresh.click());
    await waitFor(() => expect(stateLine()).toHaveTextContent(/^Unsaved$/));
    expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
    // FABLE-2698 M1: dropped once the empty page is kept (the autosave), not in the click.
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull(), { timeout: 2500 });
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("goes back to Unsaved on the next edit, keeping the text", async () => {
    seed("REMEMBER ME");
    const ref = renderNewPage();
    await waitFor(() => expect(stateLine()).toHaveTextContent("Restored what you were typing"));
    type(ref, "REMEMBER ME TOO");
    await waitFor(() => expect(stateLine()).toHaveTextContent(/^Unsaved$/));
    expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
  });

  it("asks nothing on a reload straight after the restore", async () => {
    seed("REMEMBER ME");
    renderNewPage();
    await waitFor(() => expect(stateLine()).toHaveTextContent("Restored what you were typing"));
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

// FABLE-2698 M2: after a restore, an alignment-only change is an edit: kept, and the line says Unsaved.
describe("a restored new page's other edits (FABLE-2698 M2)", () => {
  it("keeps an alignment change and ends the notice", async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        name: "",
        templateLines: ["REMEMBER ME", "", "", "", "", ""],
        lineAlignments: left.map((l) => l.alignment),
        lineWrapEnabled: left.map((l) => l.wrap),
        timestamp: Date.now(),
      }),
    );
    const ref = renderNewPage();
    const stateLine = () => screen.getAllByTestId("page-editor-save-state")[0];
    await waitFor(() => expect(stateLine()).toHaveTextContent("Restored what you were typing"));
    act(() =>
      ref.current!.applyContent({
        name: "Untitled page",
        type: "template",
        device_type: "flagship",
        template: ["REMEMBER ME", "", "", "", "", ""],
        line_metadata: left.map((l, i) => (i === 0 ? { ...l, alignment: "center" as const } : l)),
      }),
    );
    await waitFor(() => expect(stateLine()).toHaveTextContent(/^Unsaved$/));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(KEY) ?? "null")?.lineAlignments?.[0]).toBe("center"), {
      timeout: 2500,
    });
  });
});

// FABLE-2698 M1: Start fresh in Plain is one undo step, and the kept text stays until the empty page is kept.
describe("Start fresh in Plain (FABLE-2698 M1)", () => {
  it("is undone by one Ctrl+Z, and the kept text is not dropped at once", async () => {
    localStorage.setItem("fiestaboard_editor_mode", "plain");
    localStorage.setItem(
      KEY,
      JSON.stringify({
        name: "",
        templateLines: ["", "", "", "SECOND TRY", "", ""],
        lineAlignments: left.map((l) => l.alignment),
        lineWrapEnabled: left.map((l) => l.wrap),
        timestamp: Date.now(),
      }),
    );
    renderNewPage();
    const field = (await screen.findByRole("textbox", { name: /template/i })) as HTMLTextAreaElement;
    await waitFor(() => expect(field.value).toContain("SECOND TRY"));
    act(() => screen.getByRole("button", { name: "Start fresh" }).click());
    await waitFor(() => expect(field.value).not.toContain("SECOND TRY"));
    expect(localStorage.getItem(KEY)).not.toBeNull();
    fireEvent.keyDown(field, { key: "z", ctrlKey: true });
    await waitFor(() => expect(field.value).toContain("SECOND TRY"));
  });
});

// F7-4 (d): a new page's meta is the saved page's, in the saved order.
describe("a new page's meta (F7-4)", () => {
  it("reads size, then the board, then the state", async () => {
    vi.mocked(api.getBoardSettings).mockResolvedValue({
      board_type: "black",
      boards: [{ id: "kitchen", name: "Kitchen", device_type: "flagship", enabled: true }],
      devices: ["flagship"],
    } as never);
    renderNewPage();
    const meta = await screen.findByTestId("page-editor-meta");
    await waitFor(() => expect(meta).toHaveTextContent(/^Flagship 22 × 6 · Kitchen · Unsaved$/));
  });
});
