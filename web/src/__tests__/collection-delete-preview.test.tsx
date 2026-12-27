// B15: after a Collection is deleted from its own page, its preview must not
// ask the hub to dry-run it again (POST /collections/<deleted>/dry-run → 404
// in the console). Delete stops the preview query.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

import { CollectionEditor } from "@/components/collection-editor";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
// Leaving after the delete is a view transition: the page stays mounted a
// moment, which is when the stale preview fired.
vi.mock("@/hooks/use-view-transition", () => ({ useViewTransition: () => ({ push: vi.fn() }) }));

const collection = {
  id: "col_gone",
  name: "Morning rotation",
  page_ids: ["page-1"],
  selection_mode: "time",
  time: { interval_seconds: 30 },
  random: null,
  variable: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  revision: "r1",
  edit_protocol: "collection-revision-v1",
};

it("does not dry-run a Collection after it is deleted (B15)", async () => {
  let deleted = false;
  const dryRunsAfterDelete: string[] = [];
  server.use(
    http.get("/api/v1/collections", () =>
      HttpResponse.json({ collections: deleted ? [] : [collection], total: deleted ? 0 : 1 }),
    ),
    http.get("/api/v1/pages", () =>
      HttpResponse.json({ pages: [{ id: "page-1", name: "Page One", device_type: "flagship" }], total: 1 }),
    ),
    http.post("/api/collections/:id/dry-run", ({ params }) => {
      if (deleted) {
        dryRunsAfterDelete.push(String(params.id));
        return HttpResponse.json({ detail: "Collection not found" }, { status: 404 });
      }
      return HttpResponse.json({ page_id: "page-1", reason: "time", timeline: [] });
    }),
    http.delete("/api/v1/collections/:id", () => {
      deleted = true;
      return HttpResponse.json({ id: "col_gone", message: "deleted" });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [{ path: "/collections/:id", element: <CollectionEditor collectionId="col_gone" /> }],
    {
      initialEntries: ["/collections/col_gone"],
    },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /delete/i }));
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: /^delete$/i }));
  await waitFor(() => expect(deleted).toBe(true));
  // Let the collections refetch land and any preview that would follow it fire.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(dryRunsAfterDelete).toEqual([]);
});
