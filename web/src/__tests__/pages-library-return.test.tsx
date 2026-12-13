/**
 * X-10 (FABLE-WALK-3): back from the editor, the library is where it was. The
 * scroll position comes back and focus is on the card that opened the editor.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { DeletePageDialog } from "@/components/pages/delete-page-dialog";
import { LibraryReturnProvider } from "@/components/pages/library-return";

import PagesPage from "../../app/routes/pages._index";
import { server } from "./mocks/server";

vi.mock("@/hooks/use-view-transition", () => ({ useViewTransition: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const allPages = ["Alpha", "Bravo", "Charlie"].map((name, i) => ({
  id: name.toLowerCase(),
  name,
  type: "template",
  device_type: "flagship",
  template: ["X"],
  duration_seconds: 300,
  created_at: `2024-01-0${i + 1}T00:00:00Z`,
}));
let pages = allPages;

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Tree({ inEditor, editor = <p>editor</p> }: { inEditor: boolean; editor?: React.ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentBoardProvider>
        <LibraryReturnProvider>{inEditor ? editor : <PagesPage />}</LibraryReturnProvider>
      </CurrentBoardProvider>
    </QueryClientProvider>
  );
}

const card = (name: string) => screen.findByText(name).then((el) => el.closest<HTMLElement>("[data-section-item]")!);

let scrollY = 0;
const scrollTo = vi.fn();
beforeEach(() => {
  client.clear();
  localStorage.clear();
  sessionStorage.clear();
  scrollY = 0;
  scrollTo.mockClear();
  pages = allPages;
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  server.use(
    http.get("/api/settings/board", () =>
      HttpResponse.json({ board_type: "black", devices: ["flagship"], boards: [] }),
    ),
    http.get("/api/v1/pages", () => HttpResponse.json({ pages, total: pages.length })),
    http.get("/api/v1/collections", () => HttpResponse.json({ collections: [], total: 0 })),
    http.get("/api/panels", () => HttpResponse.json({ panels: [], total: 0 })),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Back to the library (X-10)", () => {
  it("restores the scroll position the editor was opened from", async () => {
    const view = render(<Tree inEditor={false} />);
    scrollY = 814;
    await card("Bravo").then((el) => act(() => el.click()));
    view.rerender(<Tree inEditor />);
    scrollY = 0;
    view.rerender(<Tree inEditor={false} />);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 814 }));
  });

  it("puts focus on the card the editor was opened from", async () => {
    const view = render(<Tree inEditor={false} />);
    await card("Bravo").then((el) => act(() => el.click()));
    view.rerender(<Tree inEditor />);
    view.rerender(<Tree inEditor={false} />);
    const bravo = await card("Bravo");
    await waitFor(() => expect(bravo).toHaveFocus());
  });

  it("centres that card when the restored position does not show it", async () => {
    const view = render(<Tree inEditor={false} />);
    await card("Charlie").then((el) => act(() => el.click()));
    view.rerender(<Tree inEditor />);
    const scrollIntoView = vi.fn();
    // setup.ts makes Element's getBoundingClientRect a vi.fn, which spyOn here
    // takes over: calling "the original" would call this mock again. Other
    // elements (the card thumbnails measure their bezel) get setup's rect.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset.sectionItem === "charlie") return { top: 2000, bottom: 2200, height: 200 } as DOMRect;
      return { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 } as DOMRect;
    });
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    view.rerender(<Tree inEditor={false} />);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" }));
  });

  // F7-6 (FABLE-WALK-7): the page the editor was opened from is gone, so focus
  // was left on BODY. It goes to the first card of the library instead.
  it("after a delete in the editor, puts focus on the library's first card", async () => {
    server.use(
      http.delete("/api/v1/pages/bravo", () => {
        pages = allPages.filter((page) => page.id !== "bravo");
        return HttpResponse.json({ deleted: true, active_page_updated: false });
      }),
    );
    const view = render(<Tree inEditor={false} />);
    await card("Bravo").then((el) => act(() => el.click()));
    const editor = (
      <DeletePageDialog
        page={{ id: "bravo", name: "Bravo" }}
        open
        onOpenChange={() => {}}
        showing={[]}
        onDeleted={() => {}}
      />
    );
    view.rerender(<Tree inEditor editor={editor} />);
    const deleted = vi.fn();
    view.rerender(<Tree inEditor editor={<DeletePageDialog {...editor.props} onDeleted={deleted} />} />);
    await act(async () => screen.getByRole("button", { name: "Delete page" }).click());
    await waitFor(() => expect(deleted).toHaveBeenCalled());
    client.removeQueries({ queryKey: ["pages"] });
    view.rerender(<Tree inEditor={false} />);
    const alpha = await card("Alpha");
    await waitFor(() => expect(alpha).toHaveFocus());
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
  });

  // FABLE-2693 must-fix 2: on a phone the library came back while its list still held the
  // deleted page; the section shell focused that stale card, which then unmounted, and
  // focus fell to BODY. Focus waits for the list without it and lands on a card that stays.
  it("after a delete in the editor, never leaves focus on the deleted page's stale card", async () => {
    server.use(
      http.delete("/api/v1/pages/alpha", () => {
        pages = allPages.filter((page) => page.id !== "alpha");
        return HttpResponse.json({ deleted: true, active_page_updated: false });
      }),
    );
    const view = render(<Tree inEditor={false} />);
    await card("Alpha").then((el) => act(() => el.click()));
    const deleted = vi.fn();
    view.rerender(
      <Tree
        inEditor
        editor={
          <DeletePageDialog
            page={{ id: "alpha", name: "Alpha" }}
            open
            onOpenChange={() => {}}
            showing={[]}
            onDeleted={deleted}
          />
        }
      />,
    );
    await act(async () => screen.getByRole("button", { name: "Delete page" }).click());
    await waitFor(() => expect(deleted).toHaveBeenCalled());
    // The library's cache still lists the deleted page, and its refetch is slow.
    client.setQueryData(["pages"], { pages: allPages, total: allPages.length });
    void client.invalidateQueries({ queryKey: ["pages"], refetchType: "none" });
    server.use(
      http.get("/api/v1/pages", async () => {
        await delay(150);
        return HttpResponse.json({ pages, total: pages.length });
      }),
    );
    view.rerender(<Tree inEditor={false} />);
    // As SectionShell does on coming back: focus the card of the item that was open.
    const stale = await card("Alpha");
    act(() => stale.focus());
    await waitFor(() => expect(screen.queryByText("Alpha")).not.toBeInTheDocument());
    const bravo = await card("Bravo");
    await waitFor(() => expect(bravo).toHaveFocus());
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bravo).toHaveFocus();
  });

  it("leaves a first visit at the top", async () => {
    render(<Tree inEditor={false} />);
    await card("Alpha");
    await new Promise((r) => setTimeout(r, 50));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
