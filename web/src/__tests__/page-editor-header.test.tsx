/**
 * The desktop editor header (BB-E-13, BB-E-23; Figma 53:137378) and its
 * guard (BB-E-19; 306:32302). D5/D6 by Figma + Jev (program DESIGN-DELTAS).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
      getBoardSettings: vi.fn(),
    },
  };
});

import { PageBuilder } from "@/components/page-builder";
import { changedLinesSummary } from "@/components/page-editor-shell";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardSettings, Page } from "@/lib/api";
import { api } from "@/lib/api";
import { formatEditTime } from "@/lib/edit-time";

const boards: BoardSettings = {
  board_type: "black",
  boards: [
    {
      id: "kitchen",
      name: "Kitchen",
      device_type: "flagship",
      board_color: "black",
      enabled: true,
      api_mode: "local",
      host: "192.168.1.100",
      local_api_key: "k",
      cloud_key: "",
    },
  ],
  devices: ["flagship"],
};

const page: Page = {
  id: "p1",
  revision: "r1",
  name: "Kitchen morning",
  type: "template",
  device_type: "flagship",
  template: ["GOOD MORNING", "", "", "", "", ""],
  duration_seconds: 300,
  created_at: "2026-11-17T17:00:00Z",
  updated_at: "2026-11-17T18:05:00Z",
};

function renderBuilder(props: Partial<React.ComponentProps<typeof PageBuilder>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <PageBuilder pageId="p1" embedded onClose={vi.fn()} {...props} />
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>,
  );
}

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
  vi.mocked(api.getBoardSettings).mockResolvedValue(boards);
  vi.mocked(api.getPage).mockResolvedValue(page);
});

// UX-1-3: a save that wasn't today carries its day.
const savedTime = formatEditTime(page.updated_at!, {
  locale: "en",
  words: { justNow: () => "just now", minutesAgo: (n) => `${n} min ago`, yesterday: (time) => `yesterday ${time}` },
});

describe("Desktop editor header (BB-E-13)", () => {
  it("states type, size, display and save state in the mono meta line", async () => {
    renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    expect(await screen.findByTestId("page-editor-meta")).toHaveTextContent(
      `Flagship 22 × 6 · Kitchen · Saved ${savedTime}`,
    );
  });

  it("carries the IDE's live and draft state, with Discard for a restored draft", async () => {
    const onDiscard = vi.fn();
    renderBuilder({ draftState: { live: "Live on Kitchen", label: "Draft restored", onDiscard } });
    await screen.findByDisplayValue("Kitchen morning");
    const meta = await screen.findByTestId("page-editor-meta");
    expect(meta).toHaveTextContent("Flagship 22 × 6 · Kitchen · Live on Kitchen · Draft restored");
    within(meta).getByRole("button", { name: "Discard" }).click();
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  // FABLE-WALK-4 Y-13: Discard is a button (28 px, 44 on touch), not a 16 px text link.
  it("draws the header Discard as a 28 px ghost button", async () => {
    renderBuilder({ draftState: { label: "Draft restored", onDiscard: vi.fn() } });
    const meta = await screen.findByTestId("page-editor-meta");
    const discard = within(meta).getByRole("button", { name: "Discard" });
    expect(discard).toHaveAttribute("data-variant", "ghost");
    expect(discard).toHaveClass("h-7", "pointer-coarse:h-11");
  });

  // X-2: a page no display shows or schedules autosaves to the hub draft too, and says so.
  it("says Draft saved on a page no display shows once the hub holds the draft", async () => {
    renderBuilder({ draftState: { draftSavedAt: "2026-11-17T18:07:00Z" } });
    await screen.findByDisplayValue("Kitchen morning");
    expect(await screen.findByTestId("page-editor-save-state")).toHaveTextContent(/^Draft saved /);
  });

  it("says Saving draft… on a page no display shows while autosave writes", async () => {
    renderBuilder({ draftState: { savingDraft: true } });
    await screen.findByDisplayValue("Kitchen morning");
    expect(await screen.findByTestId("page-editor-save-state")).toHaveTextContent("Saving draft…");
  });

  it("does not ask before unload when the hub draft holds the edits", async () => {
    renderBuilder({ draftState: { draftSavedAt: "2026-11-17T18:07:00Z", draftHoldsEdits: () => true } });
    fireEvent.change(await screen.findByDisplayValue("Kitchen morning"), { target: { value: "Renamed" } });
    await screen.findByDisplayValue("Renamed");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("still asks before unload for edits the hub draft doesn't hold yet", async () => {
    renderBuilder({ draftState: { draftHoldsEdits: () => false } });
    fireEvent.change(await screen.findByDisplayValue("Kitchen morning"), { target: { value: "Renamed" } });
    await waitFor(() => expect(screen.getByTestId("page-editor-save-state")).toHaveTextContent("Unsaved changes"));
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("names the board once when the IDE's state names it (FABLE-2652 §3.2)", async () => {
    renderBuilder({ draftState: { live: "Scheduled on Kitchen", liveBoardMeta: "Kitchen" } });
    await screen.findByDisplayValue("Kitchen morning");
    const meta = await screen.findByTestId("page-editor-meta");
    expect(meta).toHaveTextContent(`Flagship 22 × 6 · Scheduled on Kitchen · Saved ${savedTime}`);
  });

  it("keeps Transition and Delete out of the header (D6) and draws 40 px buttons", async () => {
    renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    expect(screen.queryByRole("button", { name: "Page transition" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete page" })).toBeNull();
    // 40 px tall, labelled (h-10) or, at 1024–1279, icon-only (size-10; D8).
    expect(screen.getByRole("button", { name: "Export or import" }).className).toMatch(/\b(h|size)-10\b/);
    expect(screen.getByRole("button", { name: "Save page" }).className).toMatch(/\b(h|size)-10\b/);
  });

  it("keeps the save state whole when the meta truncates (FABLE-2583)", async () => {
    renderBuilder({ draftState: { label: "Draft restored", onDiscard: vi.fn() } });
    await screen.findByDisplayValue("Kitchen morning");
    const meta = await screen.findByTestId("page-editor-meta");
    const state = within(meta).getByText(/Draft restored/);
    expect(state).toHaveClass("shrink-0");
    expect(within(meta).getByText("Flagship 22 × 6 · Kitchen")).toHaveClass("truncate");
  });

  it("has one keyboard-shortcuts entry, the header's (D5)", async () => {
    renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    expect(screen.getAllByRole("button", { name: /shortcuts/i })).toHaveLength(1);
  });

  it("names the page with an h1 (BB-E-23)", async () => {
    renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    expect(screen.getByRole("heading", { level: 1, name: "Kitchen morning" })).toBeInTheDocument();
  });
});

// X-14: a saved page with nothing in it asks the new page's question, not for syntax.
describe("Empty template prompt", () => {
  it("prompts a saved empty page the way it prompts a new one", async () => {
    vi.mocked(api.getPage).mockResolvedValue({ ...page, template: [] });
    renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    await waitFor(() =>
      expect(document.querySelector("[aria-placeholder]")).toHaveAttribute(
        "aria-placeholder",
        "Type what the Kitchen should say…",
      ),
    );
  });
});

describe("Discard guard summary (BB-E-19)", () => {
  it("lists the changed lines, 1-based, with their text", () => {
    const summary = changedLinesSummary(
      ["GOOD MORNING", "{{weather.temp}}°", "", "N JUDAH"],
      ["GOOD MORNING", "", "", "N JUDAH 4 MIN"],
      "2026-11-17T18:05:00Z",
    );
    expect(summary.count).toBe(2);
    expect(summary.lines).toEqual([
      { line: 2, text: "weather.temp°" },
      { line: 4, text: "N JUDAH" },
    ]);
    expect(summary.since).toBe(
      new Date("2026-11-17T18:05:00Z").toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
    );
  });

  it("shows at most three lines but counts them all", () => {
    const summary = changedLinesSummary(["A", "B", "C", "D"], [], null);
    expect(summary.count).toBe(4);
    expect(summary.lines).toHaveLength(3);
    expect(summary.since).toBeNull();
  });
});
