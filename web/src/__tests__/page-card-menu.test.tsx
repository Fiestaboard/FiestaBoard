/**
 * X-10 (FABLE-WALK-3): the library card's menu is about the page. Edit ·
 * Show now… · Add to Schedule · Duplicate · Rename… · Export share string ·
 * Delete page… (the words of Figma 466:76032), with
 * the editor's own Show now step and delete confirmation, and no board action.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PageCardMenu } from "@/components/pages/page-card-menu";
import type { Page } from "@/lib/api";
import type { LibraryPageState, LibraryShowing } from "@/lib/library-page-state";

import { server } from "./mocks/server";

const toastError = vi.fn();
const toastSuccess = vi.fn();
const toastPlain = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign((...a: unknown[]) => toastPlain(...a), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
    dismiss: vi.fn(),
  }),
}));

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
function renderMenu(state: LibraryPageState | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastClient = client;
  return render(
    <QueryClientProvider client={client}>
      <PageCardMenu page={page} state={state}>
        <button type="button" data-section-item="p1">
          Morning briefing card
        </button>
      </PageCardMenu>
    </QueryClientProvider>,
  );
}

async function openMenu(state: LibraryPageState | null = null) {
  const user = userEvent.setup();
  renderMenu(state);
  await user.click(screen.getByRole("button", { name: /actions for morning briefing/i }));
  const menu = await screen.findByRole("menu");
  return { user, menu };
}

let libraryReads = 0;
beforeEach(() => {
  push.mockClear();
  showNow.mockClear();
  toastError.mockClear();
  toastSuccess.mockClear();
  toastPlain.mockClear();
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
    expect(names).toEqual([
      "Edit",
      "Show now…",
      "Add to Schedule",
      "Duplicate",
      "Rename…",
      "Export share string",
      "Delete page…",
    ]);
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
    await user.click(within(menu).getByRole("menuitem", { name: "Delete page…" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Morning briefing”?" });
    expect(dialog).toHaveTextContent("You can’t undo this.");
    expect(dialog).not.toHaveTextContent(/comes off every schedule/);
    expect(deleted).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
    await waitFor(() => expect(deleted).toBe("p1"));
  });

  // F6-4 (FABLE-WALK-6, Figma 475:78227): deleting a page a board shows.
  describe("while the page is showing", () => {
    const heldOnKitchen: LibraryShowing = {
      boardId: "b1",
      boardName: "Kitchen",
      until: "21:00",
      held: true,
      pinned: false,
    };
    const pinnedOnDen: LibraryShowing = { boardId: "b2", boardName: "Den TV", until: null, held: false, pinned: true };
    const live = (showing: LibraryShowing[]): LibraryPageState => ({
      display: "live",
      liveBoard: showing[0]?.boardName ?? null,
      liveUntil: showing[0]?.until ?? null,
      pinned: !!showing[0]?.pinned,
      window: null,
      windowAt: null,
      windowToday: false,
      hasDraft: false,
      showing,
    });
    let calls: string[];
    /** What the hub holds the page with: Show now holds by board, and any other reference. */
    let holds: Set<string>;
    let otherRefs: string[];
    let deleted: Record<string, unknown>;
    beforeEach(() => {
      calls = [];
      holds = new Set();
      otherRefs = [];
      deleted = { success: true, active_page_updated: false, default_page_created: false };
      server.use(
        http.get("/api/settings/board", () =>
          HttpResponse.json({
            board_type: "black",
            devices: ["flagship"],
            boards: [kitchen, { id: "b2", name: "Den TV", device_type: "flagship" }],
          }),
        ),
        http.delete("/api/settings/temporary-override", ({ request }) => {
          const board = new URL(request.url).searchParams.get("board_id")!;
          calls.push(`stop ${board}`);
          holds.delete(board);
          return HttpResponse.json({ revert_mode: "schedule" });
        }),
        // The hub's check (src/content_references.py): every reference refuses the delete.
        http.delete("/api/v1/pages/:id", ({ params }) => {
          calls.push(`delete ${params.id}`);
          const refs = [
            ...otherRefs,
            ...[...holds].map((board) => `temporary override on board ${board} (page or revert page)`),
          ];
          return refs.length
            ? HttpResponse.json(
                { detail: `Cannot delete ${params.id}; remove or change these references first: ${refs.join("; ")}` },
                { status: 409 },
              )
            : HttpResponse.json(deleted);
        }),
        http.post("/api/v1/boards/:board/restore", () => HttpResponse.json({ status: "ok" })),
      );
    });

    async function confirmDelete(state: LibraryPageState | null) {
      const { user, menu } = await openMenu(state);
      await user.click(within(menu).getByRole("menuitem", { name: "Delete page…" }));
      const dialog = await screen.findByRole("alertdialog", { name: "Delete “Morning briefing”?" });
      return { user, dialog };
    }

    it("names the board and its end, and offers Stop showing and delete", async () => {
      const { dialog } = await confirmDelete(live([heldOnKitchen]));
      expect(dialog).toHaveTextContent("It’s showing on Kitchen until 9:00 PM.");
      expect(dialog).toHaveTextContent("Deleting stops it there first. You can’t undo this.");
      expect(within(dialog).getByRole("button", { name: "Stop showing and delete" })).toBeInTheDocument();
      expect(within(dialog).queryByRole("button", { name: "Delete page" })).toBeNull();
    });

    // FABLE-2690 M3: the hub does not take a page off schedules or collections; it refuses.
    it("never promises the page comes off schedules and collections", async () => {
      const held = await confirmDelete(live([heldOnKitchen]));
      expect(held.dialog).not.toHaveTextContent(/comes off every schedule/);
    });

    it("keeps the plain confirm for a page live by schedule only, without the untrue sentence", async () => {
      const { dialog } = await confirmDelete(
        live([{ boardId: "b1", boardName: "Kitchen", until: "09:00", held: false, pinned: false }]),
      );
      expect(dialog).toHaveTextContent("You can’t undo this.");
      expect(dialog).not.toHaveTextContent(/comes off every schedule/);
      expect(within(dialog).getByRole("button", { name: "Delete page" })).toBeInTheDocument();
    });

    // FABLE-2690 M2: nothing stops a pin; the hub moves the board to a page it picks.
    it("says a pinned board will show another page, with a plain Delete page", async () => {
      const { dialog } = await confirmDelete(live([pinnedOnDen]));
      expect(dialog).toHaveTextContent("It’s showing on Den TV until you change it.");
      expect(dialog).toHaveTextContent("Den TV will show another page instead. You can’t undo this.");
      expect(dialog).not.toHaveTextContent(/Stop/);
      expect(within(dialog).getByRole("button", { name: "Delete page" })).toBeInTheDocument();
    });

    it("names the page a pinned board shows after the delete", async () => {
      deleted = { success: true, active_page_updated: true, new_active_page_id: "p2", default_page_created: false };
      const { user, dialog } = await confirmDelete(live([pinnedOnDen]));
      await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
      await waitFor(() => expect(calls).toEqual(["delete p1"]));
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("“Morning briefing” deleted · Den TV now shows “Evening news”"),
      );
    });

    it("says a pinned board shows another page when it cannot name it", async () => {
      deleted = { success: true, active_page_updated: true, new_active_page_id: "gone", default_page_created: false };
      const { user, dialog } = await confirmDelete(live([pinnedOnDen]));
      await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("“Morning briefing” deleted · Den TV shows another page"),
      );
    });

    it("names only the held board as stopped when another board pins the page", async () => {
      holds.add("b1");
      const { user, dialog } = await confirmDelete(live([heldOnKitchen, pinnedOnDen]));
      expect(dialog).toHaveTextContent("It’s showing on Kitchen and Den TV.");
      await user.click(within(dialog).getByRole("button", { name: "Stop showing and delete" }));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Stopped on Kitchen · “Morning briefing” deleted"));
    });

    // FABLE-2690 M3: ask the hub before touching the board.
    it("stops a hold only when it is all that keeps the page, then deletes, in one toast", async () => {
      holds.add("b1");
      const { user, dialog } = await confirmDelete(live([heldOnKitchen]));
      await user.click(within(dialog).getByRole("button", { name: "Stop showing and delete" }));
      await waitFor(() => expect(calls).toEqual(["delete p1", "stop b1", "delete p1"]));
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Stopped on Kitchen · “Morning briefing” deleted"));
    });

    it("leaves the board alone when a schedule also keeps the page, and says so", async () => {
      holds.add("b1");
      otherRefs = ["schedule s1 (board b1)"];
      const { user, dialog } = await confirmDelete(live([heldOnKitchen]));
      await user.click(within(dialog).getByRole("button", { name: "Stop showing and delete" }));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn’t delete “Morning briefing” · Kitchen’s schedule shows this page · take it off first",
          expect.not.objectContaining({ action: expect.anything() }),
        ),
      );
      expect(calls).toEqual(["delete p1"]);
    });

    it("deletes nothing when the Stop fails, and offers Try again", async () => {
      holds.add("b1");
      server.use(
        http.delete("/api/settings/temporary-override", () => {
          calls.push("stop failed");
          return HttpResponse.json({ detail: "board offline" }, { status: 502 });
        }),
      );
      const { user, dialog } = await confirmDelete(live([heldOnKitchen]));
      await user.click(within(dialog).getByRole("button", { name: "Stop showing and delete" }));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn’t stop “Morning briefing” on Kitchen · nothing was deleted",
          expect.objectContaining({ action: expect.objectContaining({ label: "Try again" }) }),
        ),
      );
      expect(calls).toEqual(["delete p1", "stop failed"]);
      // Try again runs the whole step again.
      server.use(
        http.delete("/api/settings/temporary-override", () => {
          calls.push("stop b1");
          holds.delete("b1");
          return HttpResponse.json({ revert_mode: "schedule" });
        }),
      );
      (toastError.mock.lastCall![1] as { action: { onClick: () => void } }).action.onClick();
      await waitFor(() => expect(calls).toEqual(["delete p1", "stop failed", "delete p1", "stop b1", "delete p1"]));
    });

    it("says which board still shows it when the hub refuses, with no Try again that would get the same answer", async () => {
      holds.add("b1");
      const { user, dialog } = await confirmDelete(null);
      await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn’t delete “Morning briefing” · Kitchen is showing this page · stop it first",
          expect.not.objectContaining({ action: expect.anything() }),
        ),
      );
    });

    it("never says the bare Failed to delete page, and offers Try again when the hub did not answer", async () => {
      server.use(http.delete("/api/v1/pages/:id", () => HttpResponse.json({ detail: "boom" }, { status: 500 })));
      const { user, dialog } = await confirmDelete(null);
      await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Couldn’t delete “Morning briefing”",
          expect.objectContaining({ action: expect.objectContaining({ label: "Try again" }) }),
        ),
      );
      expect(toastError).not.toHaveBeenCalledWith("Failed to delete page");
    });

    // FABLE-2690 S5: the only recovery stays up long enough to reach.
    it("keeps a Try again toast up for 10 seconds", async () => {
      server.use(http.delete("/api/v1/pages/:id", () => HttpResponse.json({ detail: "boom" }, { status: 500 })));
      const { user, dialog } = await confirmDelete(null);
      await user.click(within(dialog).getByRole("button", { name: "Delete page" }));
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ duration: 10_000 })),
      );
    });

    it("adds Stop showing on the board, second, to a held card's menu", async () => {
      const { user, menu } = await openMenu(live([heldOnKitchen]));
      const names = within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.replace(/(E|⌘D|Ctrl\+D)$/, "").trim());
      expect(names.slice(0, 3)).toEqual(["Edit", "Stop showing on Kitchen", "Show now…"]);
      await user.click(within(menu).getByRole("menuitem", { name: "Stop showing on Kitchen" }));
      await waitFor(() => expect(calls).toEqual(["stop b1"]));
      await waitFor(() => expect(toastPlain).toHaveBeenCalledWith("Stopped on Kitchen"));
      // FABLE-2690 S6: focus goes back to the card's ···, not to a DIV.
      await waitFor(() => expect(screen.getByRole("button", { name: /actions for morning briefing/i })).toHaveFocus());
    });

    it("has no Stop row for a pinned card or one nothing holds", async () => {
      const { menu } = await openMenu(live([pinnedOnDen]));
      expect(within(menu).queryByRole("menuitem", { name: /Stop showing/ })).toBeNull();
    });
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

  it("puts focus on Cancel when Delete page… comes from the context menu", async () => {
    const { user, menu } = await openContextMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Delete page…" }));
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
  // The flake in "notes when another page already has the name": a rename
  // that landed after its card was gone (the test had ended) still looked
  // the card up in the whole document, found the next card with the same
  // page id and put focus on its ···, out from under the field being typed in.
  it("leaves focus alone when a rename lands after its card is gone", async () => {
    let answer!: () => void;
    server.use(
      http.put(
        "/api/v1/pages/:id",
        () =>
          new Promise<Response>((resolve) => {
            answer = () =>
              resolve(HttpResponse.json({ page: { ...page, name: "Lunch board" }, incompatible_references: [] }));
          }),
      ),
    );
    const { user, menu } = await openMenu();
    await user.click(within(menu).getByRole("menuitem", { name: "Rename…" }));
    await user.type(await screen.findByRole("textbox", { name: "Page name" }), "{Enter}");
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    cleanup();
    // The same page's card again (as the next test, or the library after a remount), and a field in use.
    renderMenu();
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    answer();
    // The rename waits up to 30 frames for the card to re-sort, then focuses.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(field).toHaveFocus();
    field.remove();
  });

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
