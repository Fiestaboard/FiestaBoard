/**
 * X-10 (FABLE-WALK-3): the library card's menu is about the page. Open ·
 * Show now… · Add to Schedule · Duplicate · Rename… · Export… · Delete…, with
 * the editor's own Show now step and delete confirmation, and no board action.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageCardMenu } from "@/components/pages/page-card-menu";
import type { Page } from "@/lib/api";

import { server } from "./mocks/server";

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) } }));

const push = vi.fn();
vi.mock("@/hooks/use-view-transition", () => ({ useViewTransition: () => ({ push }) }));

const kitchen = { id: "b1", name: "Kitchen", device_type: "flagship", paused: false };
vi.mock("@/components/current-board-context", () => ({
  useCurrentBoard: () => ({ currentBoard: kitchen, currentBoardId: kitchen.id, boards: [kitchen], isLoading: false }),
}));

const showNow = vi.fn();
vi.mock("@/components/collection-show-now", () => ({
  ShowNow: (props: {
    itemId: string;
    pageScoped?: boolean;
    pageName?: string;
    onClose: () => void;
    onShown?: () => void;
  }) => {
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

let lastClient: QueryClient;
function renderMenu() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastClient = client;
  return render(
    <QueryClientProvider client={client}>
      <PageCardMenu page={page}>
        <button type="button" data-section-item="p1">
          Morning briefing card
        </button>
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

let libraryReads = 0;
beforeEach(() => {
  push.mockClear();
  showNow.mockClear();
  toastError.mockClear();
  libraryReads = 0;
  server.use(
    http.get("/api/v1/pages", () => {
      libraryReads += 1;
      return HttpResponse.json({ pages: [page, { ...page, id: "p2", name: "Evening news" }], total: 2 });
    }),
  );
});

/** Right-click (or Shift+F10) on the card: the context menu, not the ··· button. */
async function openContextMenu() {
  const user = userEvent.setup();
  renderMenu();
  const card = screen.getByRole("button", { name: "Morning briefing card" });
  card.focus();
  await user.keyboard("{Shift>}{F10}{/Shift}");
  const menu = await screen.findByRole("menu");
  return { user, menu };
}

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

  // FABLE-2686 M2: a Show now (or its toast's Stop) from the card re-reads the
  // boards' H8 answers the library cards are drawn from, not a minute later.
  it("re-reads what the boards show once Show now has sent or stopped", async () => {
    const { user, menu } = await openMenu();
    lastClient.setQueryData(["ide", "active", "b1"], { page_id: "other" });
    await user.click(within(menu).getByRole("menuitem", { name: "Show now…" }));
    await screen.findByTestId("show-now");
    const { onShown } = showNow.mock.lastCall![0] as { onShown?: () => void };
    expect(onShown).toBeTypeOf("function");
    onShown!();
    expect(lastClient.getQueryState(["ide", "active", "b1"])?.isInvalidated).toBe(true);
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

  // Review M1 (FABLE-2678): the context menu handed focus back to the card
  // after the dialog mounted, so typing went to the card (E opened the editor).
  it("puts focus in the rename field when Rename… comes from the context menu", async () => {
    const { user, menu } = await openContextMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const field = await screen.findByRole("textbox", { name: "Page name" });
    await waitFor(() => expect(field).toHaveFocus());
    await new Promise((r) => setTimeout(r, 50));
    expect(field).toHaveFocus();
  });

  it("keeps typed letters in the rename field, not on the card's shortcuts", async () => {
    const { user, menu } = await openContextMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const field = await screen.findByRole("textbox", { name: "Page name" });
    await new Promise((r) => setTimeout(r, 50));
    await user.keyboard("{Control>}a{/Control}Weekly");
    expect(field).toHaveValue("Weekly");
    expect(push).not.toHaveBeenCalled();
  });

  it("puts focus on Cancel when Delete… comes from the context menu", async () => {
    const { user, menu } = await openContextMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("alertdialog");
    await new Promise((r) => setTimeout(r, 50));
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  // Review S1: a stale revision was a dead end until a browser reload.
  it("re-reads the library and says to try again when the page changed elsewhere", async () => {
    server.use(http.put("/api/v1/pages/:id", () => HttpResponse.json({ detail: "stale" }, { status: 412 })));
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const field = await screen.findByRole("textbox", { name: "Page name" });
    const reads = libraryReads;
    await user.clear(field);
    await user.type(field, "Lunch board{Enter}");
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("This page changed somewhere else. Try again."));
    await waitFor(() => expect(libraryReads).toBeGreaterThan(reads));
    expect(field).toHaveValue("Lunch board");
  });

  // Review S2: a name in use is allowed, but said.
  it("notes when another page already has the name", async () => {
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename page" });
    const field = within(dialog).getByRole("textbox", { name: "Page name" });
    // Type once the dialog has settled with focus in the field (it used to
    // move after the first keys, which then went nowhere).
    await waitFor(() => expect(field).toHaveFocus());
    await user.keyboard("{Control>}a{/Control}evening news");
    expect(await within(dialog).findByText("Another page is already called “Evening news”.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Rename" })).toBeEnabled();
  });

  // Review S4: a rename re-sorts the card, possibly off screen.
  it("centres the renamed card when it has moved out of view", async () => {
    server.use(
      http.put("/api/v1/pages/:id", () =>
        HttpResponse.json({ page: { ...page, name: "Zz board" }, incompatible_references: [] }),
      ),
    );
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const { user, menu } = await openMenu();
    const card = screen.getByRole("button", { name: "Morning briefing card" });
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({ top: 2000, bottom: 2200, height: 200 } as DOMRect);
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    await user.type(await screen.findByRole("textbox", { name: "Page name" }), "{Enter}");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" }));
  });

  // Review S5: 16 px on a phone (no iOS zoom on focus), Done on the keyboard.
  it("sizes the rename field for a phone keyboard", async () => {
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    const field = await screen.findByRole("textbox", { name: "Page name" });
    expect(field).toHaveClass("text-base");
    expect(field).toHaveAttribute("enterkeyhint", "done");
  });
});
