/**
 * The editor shows colour tiles the way the target display draws them.
 *
 * How a display draws its colour codes is its device model's business
 * (`appearance.tileColors`): a white Vestaboard draws white (69) as black and
 * black (70) as white, and its model says so. The app passes the board's model
 * and settings along (`boardTileColors`) and never decides that itself. The
 * stored token is unchanged: the swatch that shows black on a white board
 * still inserts `{{white}}`, because that is what makes the board show black.
 */
import type { DeviceModel } from "@fiestaboard/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { TemplateEditorToolbar } from "@/components/tiptap-template-editor/components/TemplateEditorToolbar";
import { ChipValue } from "@/components/tiptap-template-editor/node-views/ChipValue";
import { EditorTileColors } from "@/components/tiptap-template-editor/tile-colors-context";
import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import { boardTileColors } from "@/lib/device-preview";

vi.mock("@/lib/api", async (importOriginal) => {
  const mod = (await importOriginal()) as Record<string, unknown>;
  return {
    ...mod,
    api: {
      ...(mod.api as Record<string, unknown>),
      getTemplateVariables: vi.fn().mockResolvedValue({
        variables: {},
        colors: { red: 63, white: 69, black: 70 },
        formatting: { fill_space_repeat: { syntax: "{{fill_space_repeat:X}}", description: "Repeat" } },
      }),
    },
  };
});

/** A white Vestaboard's palette, as its model declares it. */
const WHITE_BOARD = { "69": "#1a1a1a", "70": "#ffffff" } as const;

/** A colour tile's drawn colour: the node view's wrapper carries it. */
const tileColour = (label: Element) => (label.closest("[data-drag-handle]") as HTMLElement).style.backgroundColor;

const withQuery = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {node}
  </QueryClientProvider>
);

describe("boardTileColors: the board's model says how its colours look", () => {
  it("a white Vestaboard gets its model's swap", () => {
    expect(boardTileColors({ device_model: "vestaboard_flagship", board_color: "white" })).toEqual(WHITE_BOARD);
  });

  it("a black Vestaboard draws every code as named", () => {
    expect(boardTileColors({ device_model: "vestaboard_flagship", board_color: "black" })).toEqual({});
  });

  it("follows a model document the hub sends, whatever its device", () => {
    const spec: DeviceModel = {
      id: "acme_flap",
      label: "Acme",
      technology: "split_flap",
      family: "acme",
      geometry: { kind: "cells", rows: 3, cols: 15 },
      color: { kind: "tiles" },
      charset: "vestaboard_v2",
      animation: { delivery: "stream", maxFps: 1 },
      appearance: {
        boardColors: ["black", "white"],
        options: { board_color: ["black", "white"] },
      },
    };
    // Offers a white housing but declares no swap: none is applied.
    expect(boardTileColors({ device_model_spec: spec, board_color: "white" })).toEqual({});
  });

  it("is undefined for a board whose model is unknown", () => {
    expect(boardTileColors({ board_color: "white" })).toBeUndefined();
    expect(boardTileColors(null)).toBeUndefined();
  });
});

describe("the rich editor draws colour tiles with the display's palette", () => {
  it("names and colours each tile as the display shows it", async () => {
    render(
      withQuery(
        <TipTapTemplateEditor
          value={"{{white}}{{black}}{{red}}"}
          onChange={vi.fn()}
          showToolbar={false}
          tileColors={WHITE_BOARD}
        />,
      ),
    );
    // {{white}} shows black on this display; {{black}} shows white.
    const tiles = await waitFor(() => {
      const found = screen.getAllByLabelText(/color tile$/);
      expect(found).toHaveLength(3);
      return found;
    });
    expect(tiles.map((t) => t.getAttribute("aria-label"))).toEqual([
      "black color tile",
      "white color tile",
      "red color tile",
    ]);
    expect(tileColour(tiles[0])).toBe("rgb(26, 26, 26)");
    expect(tileColour(tiles[1])).toBe("rgb(255, 255, 255)");
  });

  it("without a palette, every tile is its own colour", async () => {
    render(withQuery(<TipTapTemplateEditor value={"{{white}}"} onChange={vi.fn()} showToolbar={false} />));
    const tile = await screen.findByLabelText("white color tile");
    expect(tileColour(tile)).toBe("rgb(255, 255, 255)");
  });
});

describe("the toolbar names each swatch as the display shows it, and inserts its own token", () => {
  it("the Color strip", async () => {
    const onChange = vi.fn();
    render(withQuery(<TipTapTemplateEditor value="" onChange={onChange} tileColors={WHITE_BOARD} />));
    fireEvent.click(await screen.findByRole("button", { name: "Color" }));
    const shownBlack = await screen.findByRole("option", { name: "Black color" });
    expect(shownBlack).toHaveClass("bg-board-black");
    fireEvent.click(shownBlack);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining("{{white}}")));
  });

  it("the Spacing menu's repeat colours", async () => {
    const onChange = vi.fn();
    render(withQuery(<TipTapTemplateEditor value="" onChange={onChange} tileColors={WHITE_BOARD} />));
    fireEvent.click(await screen.findByRole("button", { name: "Spacing" }));
    fireEvent.click(await screen.findByRole("button", { name: /fill space repeat/i }));
    const shownBlack = await screen.findByRole("button", { name: "Black color" });
    expect(shownBlack).toHaveClass("bg-board-black");
    fireEvent.click(shownBlack);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining("fill_space_repeat:white")));
  });

  it("the draw-mode swatches paint the token and show the display's colour", () => {
    const onDrawBrushChange = vi.fn();
    render(
      withQuery(
        <EditorTileColors value={WHITE_BOARD}>
          <TemplateEditorToolbar editor={null} drawMode onDrawBrushChange={onDrawBrushChange} />
        </EditorTileColors>,
      ),
    );
    const white = screen.getByTestId("draw-color-white");
    expect(white).toHaveAccessibleName(/black/i);
    fireEvent.click(white);
    expect(onDrawBrushChange).toHaveBeenCalledWith({ kind: "color", color: "white" });
  });
});

describe("a chip's value is drawn as the display shows it", () => {
  it("a white value on a white board is a black tile, like the colour tile beside it", () => {
    const { container } = render(
      <EditorTileColors value={WHITE_BOARD}>
        <ChipValue kind="variable" text="{69}" testId="chip" />
      </EditorTileColors>,
    );
    const tile = container.querySelector<HTMLElement>("[data-board-color]")!;
    expect(tile.style.backgroundColor).toBe("rgb(26, 26, 26)");
  });

  it("without a palette, it is its own colour", () => {
    const { container } = render(<ChipValue kind="variable" text="{69}" testId="chip" />);
    expect(container.querySelector<HTMLElement>("[data-board-color]")!.style.backgroundColor).toBe(
      "rgb(255, 255, 255)",
    );
  });
});
