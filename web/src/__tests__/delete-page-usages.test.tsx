// B9: the page delete confirm asks the hub where the page is used before it
// offers Delete. A schedule entry, a board's default for gaps or a collection
// keeps the page (DELETE answers 409), so the confirm names those uses and
// Delete stays disabled, instead of a generic confirm followed by a refusal.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { DeletePageDialog } from "@/components/pages/delete-page-dialog";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const boards = [
  { id: "b1", name: "Kitchen", device_type: "flagship", enabled: true },
  { id: "b2", name: "Den", device_type: "flagship", enabled: true },
];

function hub({ entries = [] as object[], defaults = {} as Record<string, string>, collections = [] as object[] }) {
  server.use(
    http.get("/api/settings/board", () => HttpResponse.json({ boards, primary_board_id: "b1" })),
    http.get("/api/v1/schedules", ({ request }) => {
      const boardId = new URL(request.url).searchParams.get("board_id");
      if (boardId === "*") return HttpResponse.json({ schedules: entries, total: entries.length });
      return HttpResponse.json({
        schedules: [],
        total: 0,
        default_page_id: (boardId && defaults[boardId]) ?? null,
        enabled: true,
      });
    }),
    http.get("/api/v1/collections", () => HttpResponse.json({ collections, total: collections.length })),
  );
}

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeletePageDialog
        page={{ id: "p1", name: "Weather" }}
        open
        onOpenChange={vi.fn()}
        showing={[]}
        onDeleted={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("Delete page confirm names what still uses the page (B9)", () => {
  it("lists a schedule entry, a gap default and a collection, and disables Delete", async () => {
    hub({
      entries: [{ id: "s1", page_id: "p1", board_id: "b1" }],
      defaults: { b2: "p1" },
      collections: [{ id: "col_1", name: "Morning mix", page_ids: ["p0", "p1"], variable: null }],
    });
    draw();
    expect(await screen.findByText(/Kitchen’s schedule shows this page/)).toBeInTheDocument();
    expect(screen.getByText(/Den’s default page for gaps/)).toBeInTheDocument();
    expect(screen.getByText(/collection Morning mix/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /delete/i })).toBeDisabled();
  });

  it("counts a collection that picks the page by a variable rule", async () => {
    hub({
      collections: [
        {
          id: "col_2",
          name: "By weather",
          page_ids: [],
          variable: { rules: [{ expression: "x", page_id: "p1" }], default_page_id: "p0", poll_seconds: 60 },
        },
      ],
    });
    draw();
    expect(await screen.findByText(/collection By weather/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /delete/i })).toBeDisabled();
  });

  it("keeps the plain confirm with Delete enabled when nothing uses the page", async () => {
    hub({ entries: [{ id: "s2", page_id: "other", board_id: "b1" }] });
    draw();
    // Give the uses time to be read: the confirm must still be plain after.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.getByRole("button", { name: /^delete/i })).toBeEnabled();
    expect(screen.getByText(/You can’t undo this/)).toBeInTheDocument();
    expect(screen.queryByText(/schedule shows this page/)).not.toBeInTheDocument();
  });
});
