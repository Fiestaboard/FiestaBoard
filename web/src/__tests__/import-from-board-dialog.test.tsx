/**
 * X-11 (FABLE-WALK-3): Import from board previews the board it is about to
 * copy into the template whole, at Fit, with no zoom pills and no caption.
 * At Actual size it showed "Columns 1–15 of 34" of that board, twice.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { ImportFromBoardDialog } from "@/components/import-from-board-dialog";

import { server } from "./mocks/server";

const geometry = { deviceType: "flagship" as const, notesWide: 1, notesTall: 1 };

function setup() {
  server.use(
    http.get("/api/pages/current-display", () =>
      HttpResponse.json({
        page_id: "evening",
        page_name: "Evening",
        page_type: "template",
        device_type: "flagship",
        notes_wide: 1,
        notes_tall: 1,
        grid_rows: null,
        grid_cols: null,
        template: ["GOOD EVENING"],
        line_metadata: null,
      }),
    ),
    http.post("/api/templates/render", () =>
      HttpResponse.json({ rendered: "GOOD EVENING", lines: ["GOOD EVENING"], line_count: 1 }),
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ImportFromBoardDialog
        open
        onOpenChange={() => {}}
        boardId="kitchen"
        boardName="Kitchen board"
        geometry={geometry}
        savedPage
        onReplace={() => {}}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => server.resetHandlers());

describe("Import from board", () => {
  it("previews the board at Fit with no zoom pills (X-11)", async () => {
    setup();
    const dialog = await screen.findByTestId("import-from-board-dialog");
    const viewport = await waitFor(() => {
      const root = dialog.querySelector<HTMLElement>('[data-slot="board-viewport"]');
      expect(root).not.toBeNull();
      return root!;
    });
    expect(viewport).toHaveAttribute("data-mode", "fit");
    expect(within(dialog).queryByRole("radio", { name: "Actual size" })).not.toBeInTheDocument();
  });
});
