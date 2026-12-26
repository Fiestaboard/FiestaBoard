// B8: the "Default page shown during schedule gaps" picker offers only what
// fits the selected board, with the entry picker's fit rule
// (pagesCompatibleWithBoard), so a gap never falls back to a page drawn at
// the wrong size.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ScheduleEditorBridgeProvider } from "@/components/schedule-editor-bridge-context";

import SchedulePage from "../../app/routes/schedule";
import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const panel = {
  id: "board-1",
  name: "Panel",
  device_type: "panel",
  grid_rows: 12,
  grid_cols: 29,
  board_color: "black",
};
vi.mock("@/components/current-board-context", () => ({
  useCurrentBoard: () => ({ currentBoardId: "board-1", currentBoard: panel, boards: [panel] }),
}));

const page = (id: string, name: string, geometry: Record<string, unknown>) => ({
  id,
  name,
  type: "template",
  template: ["HI"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...geometry,
});

function data(defaultPageId: string | null = null) {
  server.use(
    http.get("/api/v1/pages", () =>
      HttpResponse.json({
        pages: [
          page("fits", "Panel page", { device_type: "panel", grid_rows: 12, grid_cols: 29 }),
          page("flag", "Flagship page", { device_type: "flagship" }),
        ],
        total: 2,
      }),
    ),
    http.get("/api/v1/collections", () =>
      HttpResponse.json({
        collections: [
          { id: "col_fits", name: "Panel mix", page_ids: ["fits"] },
          { id: "col_flag", name: "Flagship mix", page_ids: ["flag"] },
        ],
        total: 2,
      }),
    ),
    http.get("/api/v1/schedules", () =>
      HttpResponse.json({ schedules: [], total: 0, default_page_id: defaultPageId, enabled: true }),
    ),
  );
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ScheduleEditorBridgeProvider>
          <SchedulePage />
        </ScheduleEditorBridgeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openPicker() {
  const trigger = await screen.findByTestId("gap-default-select");
  fireEvent.click(trigger);
  return screen.findByRole("listbox");
}

beforeEach(() => localStorage.setItem("schedule-view-mode", "list"));

describe("Default page for schedule gaps (B8)", () => {
  it("offers only pages and collections that fit the board", async () => {
    data();
    renderPage();
    const list = await openPicker();
    expect(await within(list).findByRole("option", { name: /^Panel page$/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Panel mix/ })).toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: /Flagship page/ })).not.toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: /Flagship mix/ })).not.toBeInTheDocument();
  });

  it("keeps the current default listed even when it does not fit, so the picker never goes blank", async () => {
    data("flag");
    renderPage();
    const list = await openPicker();
    expect(await within(list).findByRole("option", { name: /Flagship page/ })).toBeInTheDocument();
    expect(within(list).queryByRole("option", { name: /Flagship mix/ })).not.toBeInTheDocument();
  });
});
