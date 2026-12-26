/**
 * The template editor on a white board.
 *
 * White hardware swaps two flaps: code 69 (`{{white}}`) shows black and code 70
 * (`{{black}}`) shows white. The board preview has honoured that since #281,
 * but the editor's own tiles and swatches kept drawing the token's name, so on
 * a white board every black/white design was authored in negative.
 *
 * Only what is drawn and announced follows the board. The stored tokens — what
 * is sent to the hardware — must not change.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageBuilder } from "@/components/page-builder";
import { BoardTypeContext } from "@/components/tiptap-template-editor/board-type-context";
import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { BoardSettings } from "@/lib/api";
import { api } from "@/lib/api";
import type { BoardType } from "@/lib/board-colors";
import { BOARD_COLORS } from "@/lib/board-colors";

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual("@/lib/api");
  return {
    ...actual,
    api: {
      ...(actual as { api: object }).api,
      renderTemplate: vi.fn(),
      getTemplateVariables: vi.fn(),
      getBoardSettings: vi.fn(),
    },
  };
});

function TestWrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          {children}
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

function boardSettings(color: "black" | "white"): BoardSettings {
  return {
    board_type: color,
    boards: [
      {
        id: "board-1",
        name: "Living Room",
        device_type: "flagship",
        board_color: color,
        enabled: true,
        api_mode: "local",
        host: "192.168.1.100",
        local_api_key: "test-key",
        cloud_key: "",
      },
    ],
    devices: ["flagship"],
  };
}

type EditorProps = ComponentProps<typeof TipTapTemplateEditor>;

function renderEditor(boardType: BoardType, props: Partial<EditorProps>) {
  const onChange = vi.fn();
  const editor = (type: BoardType) => (
    <BoardTypeContext.Provider value={type}>
      <TipTapTemplateEditor value="" onChange={onChange} {...props} />
    </BoardTypeContext.Provider>
  );
  const { rerender } = render(editor(boardType), { wrapper: TestWrapper });
  return { onChange, setBoardType: (type: BoardType) => rerender(editor(type)) };
}

/** The coloured element of the tile announced as *name*. */
async function tileColor(name: string): Promise<string> {
  const label = await screen.findByLabelText(`${name} color tile`);
  return (label.closest("[data-drag-handle]") as HTMLElement).style.backgroundColor;
}

/** *hex* as the DOM reports it back. */
function css(hex: string): string {
  const el = document.createElement("div");
  el.style.backgroundColor = hex;
  return el.style.backgroundColor;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getTemplateVariables).mockResolvedValue({
    variables: {},
    max_lengths: {},
    colors: { white: 69, black: 70 },
    symbols: [],
    filters: [],
    formatting: { fill_space_repeat: { syntax: "{{fill_space_repeat:x}}", description: "Repeat" } },
    syntax_examples: {},
  });
  vi.mocked(api.renderTemplate).mockResolvedValue({ rendered: "", lines: [""], line_count: 1 });
  vi.mocked(api.getBoardSettings).mockResolvedValue(boardSettings("white"));
});

describe("template editor colours on a white board", () => {
  it("draws a {{white}} tile black", async () => {
    renderEditor("white", { value: "{{white}}" });
    expect(await tileColor("black")).toBe(css(BOARD_COLORS.black));
  });

  it("draws a {{black}} tile white", async () => {
    renderEditor("white", { value: "{{black}}" });
    expect(await tileColor("white")).toBe(css(BOARD_COLORS.white));
  });

  it("leaves the other colours alone", async () => {
    renderEditor("white", { value: "{{red}}" });
    expect(await tileColor("red")).toBe(css(BOARD_COLORS.red));
  });

  it("draws tiles by their own name on a black board", async () => {
    renderEditor("black", { value: "{{white}}" });
    expect(await tileColor("white")).toBe(css(BOARD_COLORS.white));
  });

  it("recolours tiles already in the editor when the board colour changes", async () => {
    const { setBoardType } = renderEditor("black", { value: "{{white}}" });
    expect(await tileColor("white")).toBe(css(BOARD_COLORS.white));
    setBoardType("white");
    expect(await tileColor("black")).toBe(css(BOARD_COLORS.black));
  });

  it("gives the pencil's black swatch the token that shows black", async () => {
    const onDrawBrushChange = vi.fn();
    renderEditor("white", { drawMode: true, onDrawModeToggle: vi.fn(), onDrawBrushChange });

    const black = await screen.findByRole("button", { name: "Black" });
    expect((black.firstElementChild as HTMLElement).style.backgroundColor).toBe(css(BOARD_COLORS.black));
    fireEvent.click(black);
    expect(onDrawBrushChange).toHaveBeenCalledWith({ kind: "color", color: "white" });
  });

  it("gives the colour picker's black swatch the token that shows black", async () => {
    const { onChange } = renderEditor("white", {});
    fireEvent.click(await screen.findByLabelText("Colors"));

    const black = screen.getByRole("option", { name: "black color" });
    expect(black.style.backgroundColor).toBe(css(BOARD_COLORS.black));
    fireEvent.click(black);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.stringContaining("{{white}}")));
  });

  it("gives the fill-repeat picker's black swatch the token that shows black", async () => {
    const { onChange } = renderEditor("white", {});
    fireEvent.click(await screen.findByLabelText("Formatting"));
    fireEvent.click(screen.getByText("fill space repeat"));

    const black = screen.getByRole("button", { name: "black color" });
    expect(black.style.backgroundColor).toBe(css(BOARD_COLORS.black));
    fireEvent.click(black);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.stringContaining("{{fill_space_repeat:white}}")));
  });
});

describe("page builder board colour", () => {
  it("draws the editor for the configured board, and follows the preview's board-colour switch", async () => {
    const user = userEvent.setup();
    render(<PageBuilder onClose={vi.fn()} onSave={vi.fn()} />, { wrapper: TestWrapper });
    await user.click(await screen.findByTestId("draw-mode-toggle"));

    // data-testid is the token; the accessible name is what the board shows.
    await waitFor(() => expect(screen.getByTestId("draw-color-white")).toHaveAccessibleName("Black"));

    await user.click(screen.getByRole("button", { name: "Preview as black board" }));
    expect(screen.getByTestId("draw-color-white")).toHaveAccessibleName("White");
  });
});
