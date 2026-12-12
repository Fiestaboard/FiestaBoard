/**
 * X-10 (FABLE-WALK-3): the library card's menu is about the page. Open ·
 * Show now… · Add to Schedule · Duplicate · Rename… · Export… · Delete…, with
 * the editor's own Show now step and delete confirmation, and no board action.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageCardMenu } from "@/components/pages/page-card-menu";
import type { Page } from "@/lib/api";

import { server } from "./mocks/server";

const push = vi.fn();
vi.mock("@/hooks/use-view-transition", () => ({ useViewTransition: () => ({ push }) }));

const kitchen = { id: "b1", name: "Kitchen", device_type: "flagship", paused: false };
vi.mock("@/components/current-board-context", () => ({
  useCurrentBoard: () => ({ currentBoard: kitchen, currentBoardId: kitchen.id, boards: [kitchen], isLoading: false }),
}));

const showNow = vi.fn();
vi.mock("@/components/collection-show-now", () => ({
  ShowNow: (props: { itemId: string; pageScoped?: boolean; pageName?: string; onClose: () => void }) => {
    showNow(props);
    return <div data-testid="show-now" />;
  },
}));

const page = {
  id: "p1",
  name: "Morning briefing",
  type: "template",
  device_type: "flagship",
  template: ["HELLO"],
  revision: "r7",
} as unknown as Page;

function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PageCardMenu page={page}>
        <button type="button">Morning briefing card</button>
      </PageCardMenu>
    </QueryClientProvider>,
  );
}

async function openMenu() {
  const user = userEvent.setup();
  renderMenu();
  await user.click(screen.getByRole("button", { name: /actions for morning briefing/i }));
  const menu = await screen.findByRole("menu");
  return { user, menu };
}

beforeEach(() => {
  push.mockClear();
  showNow.mockClear();
});

describe("PageCardMenu (X-10)", () => {
  it("offers the page's own actions in order", async () => {
    const { menu } = await openMenu();
    const names = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent?.replace(/(E|⌘D|Ctrl\+D)$/, "").trim());
    expect(names).toEqual(["Open", "Show now…", "Add to Schedule", "Duplicate", "Rename…", "Export…", "Delete…"]);
  });

  it("has no board action such as Pause", async () => {
    const { menu } = await openMenu();
    expect(within(menu).queryByRole("menuitem", { name: /pause|resume/i })).toBeNull();
  });

  it("opens Show now scoped to this page", async () => {
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Show now…" }));
    expect(await screen.findByTestId("show-now")).toBeInTheDocument();
    expect(showNow).toHaveBeenLastCalledWith(
      expect.objectContaining({ itemId: "p1", pageScoped: true, pageName: "Morning briefing" }),
    );
  });

  it("asks before deleting with the editor's words, then deletes", async () => {
    let deleted: string | null = null;
    server.use(
      http.delete("/api/v1/pages/:id", ({ params }) => {
        deleted = params.id as string;
        return HttpResponse.json({ success: true, active_page_updated: false, default_page_created: false });
      }),
    );
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Morning briefing”?" });
    expect(dialog).toHaveTextContent("It comes off every schedule and collection that shows it. You can't undo this.");
    expect(deleted).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
    await waitFor(() => expect(deleted).toBe("p1"));
  });

  it("renames the page from a dialog", async () => {
    let body: unknown = null;
    server.use(
      http.put("/api/v1/pages/:id", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ page: { ...page, name: "Lunch board" }, incompatible_references: [] });
      }),
    );
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename page" });
    const field = within(dialog).getByRole("textbox", { name: "Page name" });
    expect(field).toHaveValue("Morning briefing");
    await user.clear(field);
    await user.type(field, "Lunch board{Enter}");
    await waitFor(() => expect(body).toEqual({ name: "Lunch board", expected_revision: "r7" }));
  });

  it("will not rename to an empty name", async () => {
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename page" });
    await user.clear(within(dialog).getByRole("textbox", { name: "Page name" }));
    expect(within(dialog).getByRole("button", { name: "Rename" })).toBeDisabled();
  });
});
