import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CollectionShowNow, ShowNow } from "@/components/collection-show-now";
import type { Collection } from "@/lib/api";

import { server } from "./mocks/server";

const state = vi.hoisted(() => ({ loading: false, empty: false }));
const board = { id: "secondary", name: "Lobby", device_type: "flagship", schedule_enabled: false };
vi.mock("@/components/current-board-context", () => ({
  useCurrentBoard: () => ({
    currentBoardId: "secondary",
    currentBoard: state.empty ? undefined : board,
    boards: state.empty ? [] : [{ id: "primary" }, board],
    isLoading: state.loading,
  }),
}));
const collection = { id: "collection:c1", name: "Rotation", page_ids: ["p1"] } as Collection;
const detail = {
  id: "secondary",
  active_page_id: "p1",
  schedule_enabled: false,
  override_started_at: "2026-01-01",
  override_expires_at: null,
};
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CollectionShowNow collection={collection} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  state.loading = false;
  state.empty = false;
  server.use(
    http.get("/api/settings/board", () => HttpResponse.json({ boards: [{ id: "primary" }, board] })),
    http.get("/api/v1/boards/secondary", () => HttpResponse.json(detail)),
    http.get("/api/schedules/active/page", () =>
      HttpResponse.json({ schedule_enabled: false, temporary_override: { active: true, page_id: "p1" } }),
    ),
    http.get("/api/silence-status", () =>
      HttpResponse.json({ board_id: "secondary", active: true, ends_at_utc: "2026-12-01T08:00:00Z" }),
    ),
    http.get("/api/v1/pages", () =>
      HttpResponse.json({ pages: [{ id: "p1", name: "Morning", device_type: "flagship" }] }),
    ),
    http.get("/api/v1/collections", () => HttpResponse.json({ collections: [collection] })),
    http.get("/api/v1/schedules", () => HttpResponse.json({ schedules: [] })),
  );
});
describe("Collection Show now safety", () => {
  it.each(["/api/settings/board", "/api/v1/boards/secondary", "/api/silence-status"])(
    "waits for %s before allowing Show now",
    async (path) => {
      let release!: () => void;
      let requested = false;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get(path, async () => {
          requested = true;
          await pending;
          return HttpResponse.json(
            path.includes("settings/board")
              ? { boards: [{ id: "primary" }, board] }
              : path.includes("v1/boards")
                ? detail
                : { active: false, board_id: "secondary" },
          );
        }),
      );
      if (path.includes("settings/board")) state.empty = true;
      mount();
      await waitFor(() => expect(requested).toBe(true));
      expect(screen.queryByRole("button", { name: "Show now" })).not.toBeInTheDocument();
      release();
      expect(await screen.findByRole("button", { name: "Show now" })).toBeInTheDocument();
      expect(screen.getByText(/Pick what Lobby shows/)).toBeInTheDocument();
    },
  );
  it.each(["/api/settings/board", "/api/v1/boards/secondary", "/api/silence-status"])(
    "blocks and permits retry after a rejected %s",
    async (path) => {
      server.use(http.get(path, () => HttpResponse.json({ detail: "Unavailable" }, { status: 500 })));
      mount();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Show now" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    },
  );
  it("warns about silence, clears the selected display override, then pins the saved Collection", async () => {
    const calls: string[] = [];
    server.use(
      http.delete("/api/settings/temporary-override", ({ request }) => {
        calls.push(`clear:${new URL(request.url).searchParams.get("board_id")}`);
        return HttpResponse.json({ active: false });
      }),
      http.put("/api/settings/active-page", async ({ request }) => {
        const body = (await request.json()) as { board_id: string; page_id: string };
        calls.push(`pin:${body.board_id}:${body.page_id}`);
        return HttpResponse.json({ status: "ok" });
      }),
    );
    mount();
    const button = await screen.findByRole("button", { name: "Show now" });
    expect(await screen.findByTestId("change-page-silence")).toBeInTheDocument();
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await waitFor(() => expect(calls).toEqual(["clear:secondary", "pin:secondary:collection:c1"]));
  });
});

describe("Collection Show now during an Override (BB-A-7)", () => {
  it("still offers Until <next Schedule change>, which a new hold replaces the Override up to", async () => {
    const soon = new Date(Date.now() + 60 * 60_000).toISOString();
    server.use(
      http.get("/api/v1/boards/secondary", () =>
        HttpResponse.json({
          ...detail,
          schedule_enabled: true,
          schedule_next_change_at: soon,
          schedule_next_page_id: "p1",
        }),
      ),
      http.get("/api/schedules/active/page", () =>
        HttpResponse.json({ schedule_enabled: true, temporary_override: { active: true, page_id: "p1" } }),
      ),
    );
    mount();
    await waitFor(() =>
      expect(screen.getAllByRole("radio").some((r) => /^Until \d/.test(r.textContent?.trim() ?? ""))).toBe(true),
    );
  });
});

// X-10: the library card's Show now… is the editor's page-scoped step (W-2).
describe("Page-scoped Show now", () => {
  it("names the page and the display, with no way back to the whole library", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ShowNow itemId="p1" pageScoped pageName="Morning" onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Show Morning on Lobby" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /back/i })).toBeNull();
  });
});

// FABLE-2686 M2: the library card hears that Show now sent, so its cards re-read.
describe("Show now's onShown", () => {
  it("is called once the page is sent", async () => {
    server.use(
      http.delete("/api/settings/temporary-override", () => HttpResponse.json({ active: false })),
      http.put("/api/settings/active-page", () => HttpResponse.json({ status: "ok" })),
      http.post("/api/settings/temporary-override", () => HttpResponse.json({ active: true })),
      http.post("/api/v1/boards/:board/override", () => HttpResponse.json({ active: true })),
    );
    const onShown = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ShowNow itemId="p1" pageScoped pageName="Morning" onClose={vi.fn()} onShown={onShown} />
      </QueryClientProvider>,
    );
    const button = await screen.findByRole("button", { name: "Show now" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await waitFor(() => expect(onShown).toHaveBeenCalled());
  });
});

// A background refetch must not swap the open dialog back to the loading one:
// that dropped the user's choice and focus (and flaked the library test).
// While a refetch runs, or after it fails, Show now cannot send stale state.
describe("Show now while its display state refreshes", () => {
  function mountWithClient() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ShowNow itemId="p1" pageScoped pageName="Morning" onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    return client;
  }

  function okBody(path: string) {
    if (path.includes("settings/board")) return { boards: [{ id: "primary" }, board] };
    if (path.includes("v1/boards")) return detail;
    if (path.includes("schedules/active")) {
      return { schedule_enabled: false, temporary_override: { active: true, page_id: "p1" } };
    }
    return { board_id: "secondary", active: true, ends_at_utc: "2026-12-01T08:00:00Z" };
  }

  async function openReadyAndChoose() {
    const dialog = await screen.findByRole("dialog", { name: "Show Morning on Lobby" });
    const button = await screen.findByRole("button", { name: "Show now" });
    await waitFor(() => expect(button).toBeEnabled());
    const radio = screen.getAllByRole("radio").find((r) => r.getAttribute("aria-checked") !== "true")!;
    await userEvent.click(radio);
    expect(radio).toHaveAttribute("aria-checked", "true");
    return { dialog, radio };
  }

  it.each([
    ["board settings", "/api/settings/board", ["boardSettings"]],
    ["display detail", "/api/v1/boards/secondary", ["boardDetail", "secondary"]],
    ["silence status", "/api/silence-status", ["silenceStatus", "secondary"]],
    ["active schedule", "/api/schedules/active/page", ["schedules", "active", "secondary"]],
  ])("keeps the dialog and the choice, with sending held, while %s refetches", async (_label, path, queryKey) => {
    const client = mountWithClient();
    const { dialog, radio } = await openReadyAndChoose();

    let release!: () => void;
    let requested = false;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(path, async () => {
        requested = true;
        await held;
        return HttpResponse.json(okBody(path));
      }),
    );
    void client.invalidateQueries({ queryKey });
    await waitFor(() => expect(requested).toBe(true));

    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Show Morning on Lobby" })).toBe(dialog);
    expect(radio).toBeInTheDocument();
    expect(radio).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(screen.getByRole("button", { name: "Show now" })).toBeDisabled());

    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "Show now" })).toBeEnabled());
    expect(screen.getByRole("dialog", { name: "Show Morning on Lobby" })).toBe(dialog);
    expect(radio).toHaveAttribute("aria-checked", "true");
  });

  // Try again keeps its notice (and focus) while the retry runs, holds
  // sending until the retried read answers, then hands focus to Show now.
  it.each([
    [
      "the board settings refetch fails",
      "/api/settings/board",
      ["boardSettings"],
      () => HttpResponse.json({ detail: "Unavailable" }, { status: 500 }),
    ],
    [
      "the silence refetch fails",
      "/api/silence-status",
      ["silenceStatus", "secondary"],
      () => HttpResponse.json({ detail: "Unavailable" }, { status: 500 }),
    ],
    [
      "the silence refetch returns unknown silence state",
      "/api/silence-status",
      ["silenceStatus", "secondary"],
      () => HttpResponse.json({ board_id: "secondary" }),
    ],
  ])("holds sending and offers a retry in the open dialog when %s", async (_label, path, queryKey, respond) => {
    const sent: string[] = [];
    server.use(
      http.post("/api/settings/temporary-override", () => {
        sent.push("override");
        return HttpResponse.json({ active: true });
      }),
      http.put("/api/settings/active-page", () => {
        sent.push("pin");
        return HttpResponse.json({ status: "ok" });
      }),
    );
    const client = mountWithClient();
    const { dialog } = await openReadyAndChoose();

    server.use(http.get(path, respond));
    await client.invalidateQueries({ queryKey });

    const alert = await screen.findByRole("alert");
    expect(dialog).toContainElement(alert);
    expect(alert).toHaveTextContent("Display state could not be loaded");
    const showNow = screen.getByRole("button", { name: "Show now" });
    expect(showNow).toBeDisabled();
    await userEvent.click(showNow);
    expect(sent).toEqual([]);

    let release!: () => void;
    let retried = false;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(path, async () => {
        retried = true;
        await held;
        return HttpResponse.json(okBody(path));
      }),
    );
    const tryAgain = screen.getByRole("button", { name: "Try again" });
    await userEvent.click(tryAgain);
    await waitFor(() => expect(retried).toBe(true));

    // The retry is running: the notice stays, focus stays on its button, and
    // Show now still cannot send.
    expect(await screen.findByText("Loading display state…")).toHaveAttribute("role", "status");
    expect(tryAgain).toBeInTheDocument();
    expect(tryAgain).toHaveFocus();
    expect(tryAgain).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show now" })).toBeDisabled();

    release();
    await waitFor(() => expect(screen.getByRole("button", { name: "Show now" })).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Show Morning on Lobby" })).toBe(dialog);
    await waitFor(() => expect(screen.getByRole("button", { name: "Show now" })).toHaveFocus());
  });

  it("goes back to the alert, keeping focus on Try again, when the retry fails too", async () => {
    const client = mountWithClient();
    await openReadyAndChoose();
    server.use(
      http.get("/api/v1/boards/secondary", () => HttpResponse.json({ detail: "Unavailable" }, { status: 500 })),
    );
    await client.invalidateQueries({ queryKey: ["boardDetail", "secondary"] });
    const tryAgain = await screen.findByRole("button", { name: "Try again" });
    await userEvent.click(tryAgain);
    expect(await screen.findByRole("alert")).toHaveTextContent("Display state could not be loaded");
    expect(tryAgain).toBeInTheDocument();
    expect(tryAgain).toHaveFocus();
    expect(tryAgain).not.toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Show now" })).toBeDisabled();
  });
});
