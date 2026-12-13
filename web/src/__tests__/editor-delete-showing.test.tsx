// F6-4 seam (FABLE-WALK-6): the editor's Delete is the library's delete
// confirmation (#2690's DeletePageDialog), so a page that is showing on a
// board names it and offers `Stop showing and delete` from the editor too,
// not the old generic confirm.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PageBuilder } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";
import type { LibraryPageState, LibraryShowing } from "@/lib/library-page-state";

import { server } from "./mocks/server";

const state = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/library-page-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/library-page-state")>()),
  useLibraryPageState: () => state.current,
}));
vi.mock("@/components/preview-target-popover", () => import("./mocks/preview-target-popover-inline"));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

const board = { id: "test-board", name: "Kitchen board", device_type: "flagship", enabled: true, board_color: "black" };
function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          {children}
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

const heldOnKitchen: LibraryShowing = {
  boardId: "b1",
  boardName: "Kitchen",
  until: "21:00",
  held: true,
  pinned: false,
};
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

let visibilityStyle: HTMLStyleElement;
beforeEach(() => {
  visibilityStyle = document.createElement("style");
  visibilityStyle.textContent = ".hidden { display: none; }";
  document.head.appendChild(visibilityStyle);
  localStorage.clear();
  sessionStorage.clear();
  server.use(
    http.get("/api/settings/board", () =>
      HttpResponse.json({ boards: [board], devices: ["flagship"], board_type: "black" }),
    ),
    http.get("/api/v1/boards/test-board", () =>
      HttpResponse.json({ ...board, drawing: { source: "profile", features: {} } }),
    ),
  );
  // Phone width: Delete is a row in the dock's More (desktop has it in the Inspector).
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  visibilityStyle?.remove();
  vi.restoreAllMocks();
  state.current = null;
});

async function openDelete() {
  const user = userEvent.setup();
  render(<PageBuilder pageId="page-1" onClose={vi.fn()} />, { wrapper: Wrapper });
  await screen.findByDisplayValue("Weather Page");
  await user.click(screen.getByRole("button", { name: /^Plain$/ }));
  await user.click(screen.getByRole("button", { name: "More" }));
  await user.click(await screen.findByRole("button", { name: "Delete page…" }));
  return screen.findByRole("alertdialog");
}

describe("the editor's Delete (F6-4 seam)", () => {
  it("names the board and offers Stop showing and delete for a held page", async () => {
    state.current = live([heldOnKitchen]);
    const dialog = await openDelete();
    expect(dialog).toHaveTextContent("It’s showing on Kitchen until 9:00 PM.");
    expect(within(dialog).getByRole("button", { name: "Stop showing and delete" })).toBeInTheDocument();
  });

  it("keeps a plain Delete page for a page that isn't showing", async () => {
    state.current = { ...live([]), display: "not_scheduled", liveBoard: null };
    const dialog = await openDelete();
    expect(within(dialog).queryByRole("button", { name: "Stop showing and delete" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: /^Delete page/ })).toBeInTheDocument();
  });
});
