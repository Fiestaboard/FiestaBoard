/**
 * DD-W166 (FABLE-2652 §4): the phone's live-page header. The primary keeps its
 * full label, Save draft leaves the header for a "Save draft now" row in the
 * dock's More, and the state under the name drops its time (the full state is
 * its title and More's first line).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import userEvent from "@testing-library/user-event";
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

import { PageBuilder, type PageBuilderHandle } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardSettings, Page } from "@/lib/api";
import { api } from "@/lib/api";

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
  phone();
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

function phone() {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: ["(max-width: 639px)", "(max-width: 1023px)", "(max-width: 767px), (pointer: coarse)"].includes(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

const header = () => {
  const el = document.querySelector<HTMLElement>('[data-slot="card-header"]');
  if (!el) throw new Error("no header yet");
  return el;
};
const live = (saveDraft = vi.fn()) => ({
  live: "Live on Kitchen",
  liveBoard: "Kitchen",
  saveDraft,
  draftSavedAt: new Date().toISOString(),
});

describe("Phone live-page header (DD-W166)", () => {
  it("keeps the full primary and moves Save draft out of the header", async () => {
    renderBuilder({ draftState: live() });
    const bar = await waitFor(() => {
      const el = header();
      expect(within(el).getByRole("button", { name: /Save & update board/ })).toBeVisible();
      return el;
    });
    expect(within(bar).queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  it("says the state under the name without its time, the time in its title", async () => {
    renderBuilder({ draftState: live() });
    const state = await within(await waitFor(header)).findByTestId("page-editor-save-state");
    expect(state).toHaveTextContent(/^Draft saved$/);
    expect(state.getAttribute("title")).toMatch(/^Draft saved just now/);
  });

  it("says the full state in the dock's More", async () => {
    const user = userEvent.setup();
    renderBuilder({ draftState: live() });
    await waitFor(header);
    const more = await screen.findAllByRole("button", { name: "More" });
    await user.click(more[more.length - 1]);
    expect(await screen.findByTestId("more-save-state")).toHaveTextContent("Draft saved just now");
  });

  // Review of #2679 should-fix 4: the early flush offers nothing the line says is done.
  it("disables Save draft now while the draft holds the edits", async () => {
    const user = userEvent.setup();
    renderBuilder({ draftState: live() });
    await waitFor(header);
    const more = await screen.findAllByRole("button", { name: "More" });
    await user.click(more[more.length - 1]);
    expect(await screen.findByRole("button", { name: "Save draft now" })).toBeDisabled();
  });

  it("flushes the draft early from More while edits are not in it yet", async () => {
    const saveDraft = vi.fn();
    const user = userEvent.setup();
    const ref = createRef<PageBuilderHandle>();
    renderBuilder({ ref, draftState: { ...live(saveDraft), draftSavedAt: undefined } });
    await waitFor(header);
    // Edits the draft does not hold yet: an unchanged page writes nothing, not even a draft (Z-8).
    await waitFor(() => expect(ref.current?.getCurrentPage()).toBeTruthy());
    act(() => ref.current!.applyContent({ ...ref.current!.getCurrentPage()!, template: ["EDITED"] } as never));
    const more = await screen.findAllByRole("button", { name: "More" });
    await user.click(more[more.length - 1]);
    await user.click(await screen.findByRole("button", { name: "Save draft now" }));
    expect(saveDraft).toHaveBeenCalledOnce();
  });

  it("leaves a non-live phone page's Save · Show now pair alone", async () => {
    renderBuilder();
    const bar = await waitFor(header);
    expect(await within(bar).findByRole("button", { name: /^Save page$/i })).toBeVisible();
    expect(within(bar).getByRole("button", { name: /Show now/ })).toBeVisible();
    expect(await within(bar).findByTestId("page-editor-save-state")).toHaveTextContent(/^Saved$/);
  });
});

// FABLE-WALK-4 Y-9 (Figma 453:74799): the second line says where the page stands,
// then the save state, or when it shows while there is no save state to say.
describe("Phone state line and More's NOW group (Y-9)", () => {
  const line = { lead: "Live on Kitchen", live: true, detail: "until 4:00 PM" };

  it("says Live on Kitchen · until 4:00 PM on a saved live page", async () => {
    renderBuilder({ draftState: { ...live(), draftSavedAt: undefined, phoneLine: line } });
    const state = await within(await waitFor(header)).findByTestId("page-editor-save-state");
    await waitFor(() => expect(state).toHaveTextContent(/^Live on Kitchen · until 4:00 PM$/));
  });

  it("says the draft instead of the time while the hub holds one", async () => {
    renderBuilder({ draftState: { ...live(), phoneLine: line } });
    const state = await within(await waitFor(header)).findByTestId("page-editor-save-state");
    expect(state).toHaveTextContent(/^Live on Kitchen · Draft saved$/);
  });

  it("says Not scheduled · Saved on a page nothing shows", async () => {
    renderBuilder({ draftState: { phoneLine: { lead: "Not scheduled", live: false } } });
    const state = await within(await waitFor(header)).findByTestId("page-editor-save-state");
    await waitFor(() => expect(state).toHaveTextContent(/^Not scheduled · Saved$/));
  });

  it("offers Stop showing on Kitchen and Discard draft as rows in More", async () => {
    const stop = vi.fn();
    const onDiscard = vi.fn();
    const user = userEvent.setup();
    renderBuilder({
      draftState: { ...live(), phoneLine: line, onDiscard, stopShowing: { board: "Kitchen", until: "4:00 PM", stop } },
    });
    await waitFor(header);
    const more = await screen.findAllByRole("button", { name: "More" });
    await user.click(more[more.length - 1]);
    const now = await screen.findByTestId("editor-more-now");
    expect(within(now).getByText("Live until 4:00 PM · Kitchen goes back to its schedule")).toBeInTheDocument();
    // FABLE-2684 S3: the row says what it discards, as History does.
    expect(within(now).getByRole("button", { name: /^Discard draft/ })).toBeInTheDocument();
    await user.click(within(now).getByRole("button", { name: /Stop showing on Kitchen/ }));
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });

  it("has no NOW group when nothing is live and there is no draft", async () => {
    const user = userEvent.setup();
    renderBuilder({ draftState: { phoneLine: { lead: "Not scheduled", live: false } } });
    await waitFor(header);
    const more = await screen.findAllByRole("button", { name: "More" });
    await user.click(more[more.length - 1]);
    await screen.findByTestId("editor-more");
    expect(screen.queryByTestId("editor-more-now")).toBeNull();
  });
});
