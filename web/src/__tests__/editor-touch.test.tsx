import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PageBuilder } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

// F7-5: the size pills (and View's Fit / Actual size) show only where Fit is
// smaller than actual size, which the kit measures; JSDOM has no layout.
const fit = vi.hoisted(() => ({ shrinks: true }));
vi.mock("@/components/board-viewport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/board-viewport")>()),
  useFitShrinks: () => fit.shrinks,
}));
vi.mock("@/components/preview-target-popover", () => import("./mocks/preview-target-popover-inline"));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn(), getToasts: () => [] },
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
let visibilityStyle: HTMLStyleElement;
afterEach(() => visibilityStyle?.remove());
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
});
it("keeps the preview docked without a hide control below 1024 and has one controlled mode toggle", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const { container } = render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  await waitFor(() =>
    expect(container.querySelector('[data-slot="editor-preview"]')).toHaveAttribute("data-variant", "docked"),
  );
  expect(screen.queryByRole("button", { name: /hide preview/i })).not.toBeInTheDocument();
  expect(container.querySelectorAll('[data-slot="board-preview-mode-toggle"]')).toHaveLength(1);
});
it("draws no size pills below 1024 where Fit is already actual size (F7-5)", async () => {
  fit.shrinks = false;
  try {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (q) =>
        ({
          matches: q.includes("max-width"),
          media: q,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    const { container } = render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
    await waitFor(() =>
      expect(container.querySelector('[data-slot="editor-preview"]')).toHaveAttribute("data-variant", "docked"),
    );
    expect(container.querySelectorAll('[data-slot="board-preview-mode-toggle"]')).toHaveLength(0);
  } finally {
    fit.shrinks = true;
  }
});
it("honors H3 baseline by exposing plain text and no palette", async () => {
  server.use(
    http.get("/api/v1/boards/test-board", () =>
      HttpResponse.json({ ...board, drawing: { source: "baseline", features: {} } }),
    ),
  );
  render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  expect(await screen.findByText("Can’t tell what this display draws")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Color" })).toBeDisabled();
  expect(screen.queryByRole("group", { name: "Preview size" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: /template/i })).toBeInTheDocument();
});
it("saves in place and updates rather than creates twice", async () => {
  let creates = 0,
    updates = 0;
  server.use(
    http.post("/api/v1/pages", async ({ request }) => {
      creates++;
      return HttpResponse.json({ ...((await request.json()) as object), id: "saved-25", revision: 1 });
    }),
    http.put("/api/v1/pages/saved-25", async ({ request }) => {
      updates++;
      return HttpResponse.json({
        page: { ...((await request.json()) as object), id: "saved-25", revision: 2 },
        incompatible_references: [],
      });
    }),
  );
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<PageBuilder onClose={onClose} />, { wrapper: Wrapper });
  fireEvent.change(await screen.findByLabelText(/page name/i), { target: { value: "Kitchen morning" } });
  await user.click(screen.getByRole("button", { name: "Save page" }));
  await waitFor(() => expect(creates).toBe(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "Save page" })).toBeEnabled());
  expect(onClose).not.toHaveBeenCalled();
  // An edit to save: an unchanged page writes nothing (Z-8).
  fireEvent.change(screen.getByLabelText(/page name/i), { target: { value: "Kitchen morning 2" } });
  await user.click(screen.getByRole("button", { name: "Save page" }));
  await waitFor(() => expect(updates).toBe(1));
  expect(creates).toBe(1);
});

it("does not open Show now or discard edits when its prerequisite save fails", async () => {
  server.use(http.post("/api/v1/pages", () => HttpResponse.json({ detail: "Save failed" }, { status: 500 })));
  const { createRef } = await import("react");
  const ref = createRef<import("@/components/page-builder").PageBuilderHandle>();
  const user = userEvent.setup();
  render(<PageBuilder ref={ref} onClose={vi.fn()} />, { wrapper: Wrapper });
  fireEvent.change(await screen.findByLabelText(/page name/i), { target: { value: "Unsaved morning" } });
  await user.click(screen.getByRole("button", { name: "Show now" }));
  const { toast } = await import("sonner");
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Save failed"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(ref.current?.hasUnsavedChanges()).toBe(true);
});

it("starts untouched new pages clean and guards their first edit", async () => {
  const { createRef } = await import("react");
  const ref = createRef<import("@/components/page-builder").PageBuilderHandle>();
  render(<PageBuilder ref={ref} onClose={vi.fn()} />, { wrapper: Wrapper });
  await screen.findByLabelText(/page name/i);
  expect(ref.current?.hasUnsavedChanges()).toBe(false);
  fireEvent.change(screen.getByLabelText(/page name/i), { target: { value: "First change" } });
  await waitFor(() => expect(ref.current?.hasUnsavedChanges()).toBe(true));
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
});

it("keeps the More-sheet mirror control available in the plain-text dock", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const user = userEvent.setup();
  render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  await user.click(await screen.findByRole("button", { name: /^Plain$/ }));
  await user.click(screen.getByRole("button", { name: "More" }));
  expect(await screen.findByRole("switch", { name: "Mirror to board while editing" })).toBeInTheDocument();
});

it.each(["create", "update"] as const)("keeps newer edits dirty during a pending %s for Show now", async (kind) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let submitted: Record<string, unknown> | undefined;
  const handler = kind === "create" ? http.post : http.put;
  const id = kind === "create" ? "pending-page" : "page-1";
  server.use(
    handler(kind === "create" ? "/api/v1/pages" : "/api/v1/pages/page-1", async ({ request }) => {
      submitted = (await request.json()) as Record<string, unknown>;
      await pending;
      const page = { ...submitted, id, revision: 1 };
      return HttpResponse.json(kind === "create" ? page : { page, incompatible_references: [] });
    }),
  );
  const { createRef } = await import("react");
  const ref = createRef<import("@/components/page-builder").PageBuilderHandle>();
  const user = userEvent.setup();
  render(<PageBuilder ref={ref} pageId={kind === "update" ? "page-1" : undefined} onClose={vi.fn()} />, {
    wrapper: Wrapper,
  });
  if (kind === "update") await screen.findByDisplayValue("Weather Page");
  fireEvent.change(await screen.findByLabelText(/page name/i), { target: { value: "Submitted morning" } });
  await user.click(screen.getByRole("button", { name: "Show now" }));
  await waitFor(() => expect(submitted?.name).toBe("Submitted morning"));
  fireEvent.change(screen.getByLabelText(/page name/i), { target: { value: "Newer morning" } });
  release();
  await waitFor(() => expect(screen.getByRole("button", { name: "Save page" })).toBeEnabled());
  expect(screen.getByDisplayValue("Newer morning")).toBeInTheDocument();
  expect(ref.current?.hasUnsavedChanges()).toBe(true);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("offers mirroring from More in the dock with the fine-pointer desktop toolbar at 900px", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q === "(max-width: 1023px)",
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const user = userEvent.setup();
  render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  await user.click(await screen.findByRole("button", { name: "More" }));
  expect(await screen.findByRole("switch", { name: "Mirror to board while editing" })).toBeInTheDocument();
});

it("shows the saved page on the explicitly selected compatible board", async () => {
  const a = { ...board, id: "board-a", name: "Display A" };
  const b = { ...board, id: "board-b", name: "Display B" };
  let activation: Record<string, unknown> | undefined;
  server.use(
    http.get("/api/settings/board", () =>
      HttpResponse.json({ boards: [a, b], devices: ["flagship"], board_type: "black" }),
    ),
    http.get("/api/v1/boards/:id", ({ params }) =>
      HttpResponse.json({
        ...a,
        id: params.id,
        paused: false,
        schedule_enabled: false,
        drawing: { source: "profile", features: {} },
      }),
    ),
    http.post("/api/v1/pages", async ({ request }) =>
      HttpResponse.json({ ...((await request.json()) as object), id: "page-1", revision: 1 }),
    ),
    http.put("/api/settings/active-page", async ({ request }) => {
      activation = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({
        page_id: "page-1",
        sent_to_board: true,
        paused: false,
        board_id: activation.board_id,
      });
    }),
  );
  const user = userEvent.setup();
  render(<PageBuilder targetBoardId="board-a" onClose={vi.fn()} />, { wrapper: Wrapper });
  fireEvent.change(await screen.findByLabelText(/page name/i), { target: { value: "New morning" } });
  await user.click(screen.getByRole("combobox", { name: "Select board for live output" }));
  await user.click(await screen.findByRole("option", { name: "Display B" }));
  await user.click(screen.getByRole("button", { name: "Show now" }));
  const { within } = await import("@testing-library/react");
  // W-2: the editor asks about its own page and display only.
  const dialog = await screen.findByRole("dialog", { name: "Show New morning on Display B" });
  expect(within(dialog).queryByRole("searchbox")).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Show now" }));
  await waitFor(() => expect(activation?.board_id).toBe("board-b"));
});

it.each([390, 768])("keeps page geometry controls reachable at %ipx", async (width) => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches:
          q === "(max-width: 1023px)" || (width < 768 && q.includes("767px")) || (width < 640 && q.includes("639px")),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const user = userEvent.setup();
  render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  const size = await screen.findByRole("combobox", { name: "Change board size" });
  expect(size).toBeVisible();
  await user.click(size);
  await user.click(await screen.findByRole("option", { name: /note array/i }));
  const wide = screen.getByRole("combobox", { name: /notes wide/i });
  expect(wide).toBeVisible();
  await user.click(wide);
  await user.click(await screen.findByRole("option", { name: /2.*wide/i }));
  expect(wide).toHaveTextContent("2");
});

// F6-7 (FABLE-WALK-6, Figma 453:74799): the first save's toast is one line like
// every editor toast, `Saved to Pages · Show now`. It was a 124 px card with a
// description and Add to Schedule (now on the state line) over the next thing to press.
it("says the first save in one line: Saved to Pages and a Show now action", async () => {
  server.use(
    http.post("/api/v1/pages", async ({ request }) =>
      HttpResponse.json({ ...((await request.json()) as object), id: "toast-page", revision: 1 }),
    ),
  );
  const { Toaster, toast: kitToast } = await import("@fiestaboard/ui");
  kitToast.dismiss();
  const user = userEvent.setup();
  const { container } = render(
    <>
      <Toaster />
      <PageBuilder onClose={vi.fn()} />
    </>,
    { wrapper: Wrapper },
  );
  fireEvent.change(await screen.findByLabelText(/page name/i), { target: { value: "Toast morning" } });
  await user.click(screen.getByRole("button", { name: "Save page" }));
  await waitFor(() => expect(container.querySelector("[data-sonner-toast]")).toHaveTextContent("Saved to Pages"));
  const toastElement = container.querySelector("[data-sonner-toast]")!;
  expect(toastElement.querySelector("[data-description]")).toBeNull();
  expect(toastElement.querySelector("[data-close-button]")).toBeInTheDocument();
  expect(Array.from(toastElement.querySelectorAll("[data-button]")).map((button) => button.textContent)).toEqual([
    "Show now",
  ]);
  kitToast.dismiss();
});

// BB-B-24 (Figma 303:18724): in the phone More sheet, Delete and the page
// transition are labelled rows, not bare icons. W-11: one Delete, in the
// Inspector's words ("Delete page…", was "Delete page").
it("labels Delete and Page transition in the phone More sheet", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const user = userEvent.setup();
  render(<PageBuilder pageId="page-1" onClose={vi.fn()} />, { wrapper: Wrapper });
  await screen.findByDisplayValue("Weather Page");
  await user.click(screen.getByRole("button", { name: /^Plain$/ }));
  await user.click(screen.getByRole("button", { name: "More" }));
  const remove = await screen.findByRole("button", { name: "Delete page…" });
  expect(remove).toHaveTextContent("Delete page…");
  expect(screen.getByRole("button", { name: /^Page transition/ })).toHaveTextContent("Page transition");
});

// D3 (DD-W159): a saved page's dock has no target icon; its board colour is a
// row in ⋯ More under the data modes. A new page keeps the target popover.
it("moves a saved page's board colour into the dock's More and drops the target icon", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  const user = userEvent.setup();
  const { unmount } = render(<PageBuilder pageId="page-1" onClose={vi.fn()} />, { wrapper: Wrapper });
  await screen.findByDisplayValue("Weather Page");
  expect(screen.queryByTestId("preview-target-inline")).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Change board size" })).toBeNull();
  await user.click(screen.getByRole("button", { name: /^Plain$/ }));
  await user.click(screen.getByRole("button", { name: "More" }));
  const white = await screen.findByRole("button", { name: "Preview as white board" });
  expect(screen.getByRole("button", { name: "Preview as black board" })).toHaveAttribute("aria-pressed", "true");
  await user.click(white);
  expect(white).toHaveAttribute("aria-pressed", "true");
  unmount();

  render(<PageBuilder onClose={vi.fn()} />, { wrapper: Wrapper });
  expect(await screen.findByTestId("preview-target-inline")).toBeInTheDocument();
});
