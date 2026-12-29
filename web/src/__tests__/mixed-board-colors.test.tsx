/**
 * With boards of different colours, each page previews in the colour of the
 * board it previews as, not the first board's. A white Vestaboard draws white
 * and black swapped, so the wrong colour shows a page's tiles in negative
 * (issue #2746, for more than one board).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CollectionPageStack } from "@/components/collection-page-stack";
import { CurrentBoardProvider } from "@/components/current-board-context";
import { PageBuilder } from "@/components/page-builder";
import { PageGridSelector } from "@/components/page-grid-selector";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardInstance, BoardSettings, Collection, Page } from "@/lib/api";
import { api } from "@/lib/api";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return {
    ...actual,
    api: {
      ...(actual as { api: object }).api,
      renderTemplate: vi.fn(),
      getTemplateVariables: vi.fn(),
      getBoardSettings: vi.fn(),
      getPage: vi.fn(),
      getPages: vi.fn(),
      getCollections: vi.fn(),
      previewPagesBatch: vi.fn(),
    },
  };
});

const { Drawn } = vi.hoisted(() => ({
  Drawn: ({
    boardType,
    deviceType,
    code62Glyph,
  }: {
    boardType?: string;
    deviceType?: string;
    code62Glyph?: string;
  }) => <div data-testid={`drawn-${deviceType}`} data-color={boardType} data-glyph={code62Glyph} />,
}));
vi.mock("@/components/scaled-board-display", () => ({ ScaledBoardDisplay: Drawn }));
vi.mock("@/components/static-board-display", () => ({ StaticBoardDisplay: Drawn }));

const FLAGSHIP = {
  id: "flag-1",
  name: "Hall",
  device_type: "flagship",
  device_model: "vestaboard_flagship",
  board_color: "black",
  enabled: true,
  output: "vestaboard",
} as BoardInstance;

const NOTE = {
  ...FLAGSHIP,
  id: "note-1",
  name: "Desk note",
  device_type: "note",
  device_model: "vestaboard_note",
  board_color: "white",
} as BoardInstance;

const settings = (boards: BoardInstance[]): BoardSettings => ({
  board_type: boards[0].board_color,
  boards,
  devices: [...new Set(boards.map((b) => b.device_type))],
});

const page = (id: string, device_type: "flagship" | "note"): Page => ({
  id,
  name: id,
  type: "template",
  device_type,
  template: Array(device_type === "note" ? 3 : 6).fill(""),
  duration_seconds: 30,
  created_at: "2026-01-01T00:00:00Z",
});

const FLAGSHIP_PAGE = page("flagship-page", "flagship");
const NOTE_PAGE = page("note-page", "note");
const COLLECTION = {
  id: "collection:mixed",
  name: "Mixed",
  page_ids: [FLAGSHIP_PAGE.id, NOTE_PAGE.id],
} as Collection;

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <CurrentBoardProvider>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            {children}
          </ThemeProvider>
        </ConfigOverridesProvider>
      </CurrentBoardProvider>
    </QueryClientProvider>
  );
}

const expectDrawn = (deviceType: string, color: string) =>
  waitFor(() => expect(screen.getByTestId(`drawn-${deviceType}`)).toHaveAttribute("data-color", color));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api.getBoardSettings).mockResolvedValue(settings([FLAGSHIP, NOTE]));
  vi.mocked(api.getPages).mockResolvedValue({ pages: [FLAGSHIP_PAGE, NOTE_PAGE], total: 2 });
  vi.mocked(api.getCollections).mockResolvedValue({ collections: [], total: 0 });
  vi.mocked(api.previewPagesBatch).mockImplementation(async (ids) => ({
    previews: Object.fromEntries(
      ids.map((id) => [
        id,
        { page_id: id, message: "HI", lines: ["HI"], display_type: "template", raw: {}, available: true },
      ]),
    ),
    total: ids.length,
    successful: ids.length,
  }));
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    colors: { white: 69, black: 70 },
    symbols: [],
    filters: [],
    formatting: {},
    syntax_examples: {},
  });
  vi.mocked(api.renderTemplate).mockResolvedValue({ rendered: "HI", lines: ["HI"], line_count: 1 });
});

describe("the page editor", () => {
  it("previews a page in the colour of the board it fits, not the first board's", async () => {
    vi.mocked(api.getPage).mockResolvedValue(NOTE_PAGE);
    render(<PageBuilder pageId={NOTE_PAGE.id} onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: Wrapper });
    await expectDrawn("note", "white");
    expect(screen.getByRole("radio", { name: "Preview as white board" })).toBeChecked();
  });

  it("previews in the selected board's colour when several boards fit", async () => {
    const white = { ...FLAGSHIP, id: "flag-2", name: "Kitchen", board_color: "white" } as BoardInstance;
    vi.mocked(api.getBoardSettings).mockResolvedValue(settings([FLAGSHIP, white]));
    localStorage.setItem("fiestaboard_current_board", white.id);
    vi.mocked(api.getPage).mockResolvedValue(FLAGSHIP_PAGE);
    render(<PageBuilder pageId={FLAGSHIP_PAGE.id} onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: Wrapper });
    await expectDrawn("flagship", "white");
  });

  it("draws code 62 as the board it previews as does", async () => {
    // The Note listed first has a heart; the Flagship has its degree sign.
    vi.mocked(api.getBoardSettings).mockResolvedValue(settings([NOTE, { ...FLAGSHIP, code62_glyph: "degree" }]));
    vi.mocked(api.getPage).mockResolvedValue(FLAGSHIP_PAGE);
    render(<PageBuilder pageId={FLAGSHIP_PAGE.id} onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: Wrapper });
    await expectDrawn("flagship", "black");
    expect(screen.getByTestId("drawn-flagship")).toHaveAttribute("data-glyph", "degree");
  });
});

describe("the page library", () => {
  it("draws each page in the colour of the board it fits", async () => {
    render(<PageGridSelector activePageId={null} onSelectPage={vi.fn()} />, { wrapper: Wrapper });
    await expectDrawn("note", "white");
    await expectDrawn("flagship", "black");
  });

  it("draws each page of a collection in the colour of the board it fits", async () => {
    vi.mocked(api.getCollections).mockResolvedValue({ collections: [COLLECTION], total: 1 });
    render(<PageGridSelector activePageId={null} onSelectPage={vi.fn()} showCollections />, { wrapper: Wrapper });
    await userEvent.click(await screen.findByRole("tab", { name: /Collections/ }));
    const card = await screen.findByRole("button", { name: /Mixed/ });
    await waitFor(() =>
      expect(card.querySelector('[data-testid="drawn-note"]')).toHaveAttribute("data-color", "white"),
    );
    expect(card.querySelector('[data-testid="drawn-flagship"]')).toHaveAttribute("data-color", "black");
  });
});

describe("a collection's page stack", () => {
  it("draws each page in the colour of the board it fits", async () => {
    render(<CollectionPageStack collection={COLLECTION} pages={[FLAGSHIP_PAGE, NOTE_PAGE]} />, { wrapper: Wrapper });
    await expectDrawn("note", "white");
    await expectDrawn("flagship", "black");
  });
});
