/**
 * FABLE-WALK-4 Y-2: the editor is dirty only when what it would save differs
 * from the saved page. The rich editor writes a page's `{red}` back as
 * `{{red}}` on any transaction (opening and cancelling a formula is one), so a
 * raw string compare read that as an edit, autosaved a hub draft of nothing
 * and said "Draft saved".
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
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
import type { Page } from "@/lib/api";
import { api } from "@/lib/api";

const page: Page = {
  id: "p1",
  revision: "page-rev",
  name: "Kitchen morning",
  type: "template",
  device_type: "flagship",
  template: ["GOOD MORNING", "{red}{blue} hello", "", "", "", ""],
  duration_seconds: 300,
  created_at: new Date().toISOString(),
};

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
  vi.mocked(api.getPage).mockResolvedValue(page);
  vi.mocked(api.updatePage).mockResolvedValue({
    page: { ...page, revision: "page-rev-2" },
    incompatible_references: [],
  });
});

function renderBuilder() {
  const ref = createRef<PageBuilderHandle>();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <PageBuilder ref={ref} pageId="p1" onClose={vi.fn()} />
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>,
  );
  return ref;
}

const left = Array.from({ length: 6 }, () => ({ alignment: "left" as const, wrap: false }));

describe("PageBuilder dirty compare (Y-2)", () => {
  it("reads clean when the editor holds the saved page in the editor's own spelling", async () => {
    const ref = renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    expect(ref.current!.hasUnsavedChanges()).toBe(false);
    act(() =>
      ref.current!.applyContent({
        name: "Kitchen morning",
        type: "template",
        device_type: "flagship",
        template: ["GOOD MORNING", "{{red}}{{blue}} HELLO", "", "", "", ""],
        line_metadata: left,
      }),
    );
    await waitFor(() => expect(ref.current!.getCurrentPage()?.template?.[1]).toBe("{{red}}{{blue}} HELLO"));
    expect(ref.current!.hasUnsavedChanges()).toBe(false);
  });

  it("still reads a real text change as unsaved", async () => {
    const ref = renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    act(() =>
      ref.current!.applyContent({
        name: "Kitchen morning",
        type: "template",
        device_type: "flagship",
        template: ["GOOD MORNING", "{{red}}{{green}} HELLO", "", "", "", ""],
        line_metadata: left,
      }),
    );
    await waitFor(() => expect(ref.current!.hasUnsavedChanges()).toBe(true));
  });
});

// FABLE-2684 must-fix 2: an LED board with a mixed-case set draws `Hello` and
// `HELLO` differently, so there letter case is an edit; only the flap editor's
// re-spelling is not.
describe("PageBuilder dirty compare on an LED board (FABLE-2684 M2)", () => {
  const ledSign = {
    id: "led-1",
    name: "Kitchen sign",
    device_type: "panel",
    grid_rows: 8,
    grid_cols: 10,
    board_color: "black",
    enabled: true,
    api_mode: "local",
    host: "",
    local_api_key: "",
    cloud_key: "",
    device_model: "divoom_pixoo64",
    charset: "led_5x7",
  };
  const ledLines = (first: string) => [first, ...Array.from({ length: 7 }, () => "")];

  it("reads a letter-case change as unsaved", async () => {
    vi.mocked(api.getBoardSettings).mockResolvedValue({
      board_type: "black",
      boards: [ledSign],
      devices: ["panel"],
    } as never);
    vi.mocked(api.getPage).mockResolvedValue({
      ...page,
      device_type: "panel",
      grid_rows: 8,
      grid_cols: 10,
      template: ledLines("Hello"),
    } as never);
    const ref = renderBuilder();
    await screen.findByDisplayValue("Kitchen morning");
    await waitFor(() =>
      expect(document.querySelector('[data-slot="display-preview"]')).toHaveAttribute("data-technology", "led_matrix"),
    );
    expect(ref.current!.hasUnsavedChanges()).toBe(false);
    act(() =>
      ref.current!.applyContent({
        name: "Kitchen morning",
        type: "template",
        device_type: "panel",
        grid_rows: 8,
        grid_cols: 10,
        template: ledLines("HELLO"),
        line_metadata: ledLines("").map(() => ({ alignment: "left" as const, wrap: false })),
      }),
    );
    await waitFor(() => expect(ref.current!.getCurrentPage()?.template?.[0]).toBe("HELLO"));
    await waitFor(() => expect(ref.current!.hasUnsavedChanges()).toBe(true));
  });
});
