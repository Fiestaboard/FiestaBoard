/**
 * X-10 (FABLE-WALK-3): back from the editor, the library is where it was. The
 * scroll position comes back and focus is on the card that opened the editor.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { LibraryReturnProvider } from "@/components/pages/library-return";

import PagesPage from "../../app/routes/pages._index";
import { server } from "./mocks/server";

vi.mock("@/hooks/use-view-transition", () => ({ useViewTransition: () => ({ push: vi.fn() }) }));
vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const pages = ["Alpha", "Bravo", "Charlie"].map((name, i) => ({
  id: name.toLowerCase(),
  name,
  type: "template",
  device_type: "flagship",
  template: ["X"],
  duration_seconds: 300,
  created_at: `2024-01-0${i + 1}T00:00:00Z`,
}));

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Tree({ inEditor }: { inEditor: boolean }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentBoardProvider>
        <LibraryReturnProvider>{inEditor ? <p>editor</p> : <PagesPage />}</LibraryReturnProvider>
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
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset.sectionItem === "charlie") return { top: 2000, bottom: 2200, height: 200 } as DOMRect;
      return original.call(this);
    });
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    view.rerender(<Tree inEditor={false} />);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" }));
  });

  it("leaves a first visit at the top", async () => {
    render(<Tree inEditor={false} />);
    await card("Alpha");
    await new Promise((r) => setTimeout(r, 50));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
