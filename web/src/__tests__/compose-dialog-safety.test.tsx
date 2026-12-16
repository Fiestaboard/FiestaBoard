/**
 * Compose never shows what the board would cut, never shows a stale preview,
 * and never drops a typed message by accident (review 2026-12, :14510).
 *
 * - A line wider than the board (in drawn tiles, as the hub renders it) is
 *   said plainly and Show now waits — on desktop and in the phone sheet.
 * - Show now waits for the preview of exactly what is typed, for this display;
 *   a failed preview says so instead of passing.
 * - Escape / X / Cancel with a message asks Keep editing / Discard; a clean
 *   composer closes at once. A failed send keeps the message.
 * - While a send is in flight the message and target are locked, so a late
 *   success can only close the message it sent.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ComposePageDialog } from "@/components/compose-page-dialog";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));

function asPhone(phone: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: phone && query.includes("max-width"),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

type RenderBody = { template: string[]; board_id?: string; diagnostics?: boolean };
let renders: RenderBody[] = [];
let holdRender: Promise<void> | null = null;
let failRender = false;
/** The hub's render, with its per-line `cut` diagnostics for a 22-wide board. */
function hubRender(width = 22) {
  server.use(
    http.post("/api/templates/render", async ({ request }) => {
      const body = (await request.json()) as RenderBody;
      renders.push(body);
      if (holdRender) await holdRender;
      if (failRender) return HttpResponse.json({ detail: "render failed" }, { status: 500 });
      const lines = body.template;
      return HttpResponse.json({
        rendered: lines.map((line) => line.slice(0, width)).join("\n"),
        lines,
        line_count: lines.length,
        diagnostics: {
          formulas: [],
          lines: lines.map((line, index) => ({
            line: index + 1,
            first_row: index + 1,
            rows_wanted: 1,
            rows_shown: 1,
            clip: null,
            clip_line: null,
            widest: Math.min(line.length, width),
            cut: line.length > width,
            hidden: [],
          })),
        },
      });
    }),
  );
}

let sends: unknown[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  // Desktop unless a test asks for the phone sheet (it re-mocks after this).
  asPhone(false);
  renders = [];
  sends = [];
  holdRender = null;
  failRender = false;
  hubRender();
  server.use(
    http.post("/api/settings/temporary-override", async ({ request }) => {
      sends.push(await request.json());
      return HttpResponse.json({ active: true, page_id: null, expires_at: null, remaining_seconds: null });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

function draw(props: Partial<React.ComponentProps<typeof ComposePageDialog>> = {}) {
  const onOpenChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const ui = (extra: Partial<React.ComponentProps<typeof ComposePageDialog>> = {}) => (
    <QueryClientProvider client={client}>
      <ThemeProvider attribute="class" defaultTheme="light">
        <ComposePageDialog
          open
          onOpenChange={onOpenChange}
          deviceType="flagship"
          targetBoardLabel="Kitchen"
          sendBoardId="kitchen"
          targetBoardId="kitchen"
          {...props}
          {...extra}
        />
      </ThemeProvider>
    </QueryClientProvider>
  );
  const view = render(ui());
  return { onOpenChange, rerender: (extra: Partial<React.ComponentProps<typeof ComposePageDialog>>) => view.rerender(ui(extra)) };
}

const message = () => screen.getByLabelText(/^message$/i);
const showNow = () => screen.getByRole("button", { name: "Show now" });
async function typeMessage(text: string) {
  const user = userEvent.setup();
  await user.type(message(), text);
  return user;
}

describe("Compose says what the board would cut, before Show now", () => {
  it.each([
    ["desktop", false],
    ["phone", true],
  ])("on %s, a line wider than the board is said and Show now waits", async (_name, phone) => {
    asPhone(phone);
    draw();
    await typeMessage("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
    expect(await screen.findByText(/Line 1 is wider than this board \(22 tiles\)/)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("enables Show now for a line that fits, once its preview is in", async () => {
    draw();
    await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    expect(screen.queryByText(/wider than this board/)).not.toBeInTheDocument();
  });
});

describe("Compose shows only a fresh preview of what is typed, for this display", () => {
  it("waits for the preview of the current text before Show now", async () => {
    draw();
    await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    let release!: () => void;
    holdRender = new Promise((resolve) => (release = resolve));
    await userEvent.setup().type(message(), " AGAIN");
    // The preview still shows HELLO: Show now would send something not yet seen.
    expect(showNow()).toBeDisabled();
    act(() => release());
    holdRender = null;
    await waitFor(() => expect(showNow()).toBeEnabled());
  });

  it("says a failed preview instead of letting Show now through", async () => {
    failRender = true;
    draw();
    await typeMessage("HELLO");
    expect(await screen.findByText(/preview could not be drawn/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("asks for the preview for the target display, and again when the target changes", async () => {
    const { rerender } = draw();
    await typeMessage("HELLO");
    await waitFor(() => expect(renders.at(-1)?.board_id).toBe("kitchen"));
    rerender({ sendBoardId: "den", targetBoardId: "den", targetBoardLabel: "Den" });
    await waitFor(() => expect(renders.at(-1)?.board_id).toBe("den"));
  });
});

describe("Compose never drops a typed message by accident", () => {
  it("asks before Escape discards a message, and Keep editing keeps it", async () => {
    const { onOpenChange } = draw();
    const user = await typeMessage("HELLO");
    await user.keyboard("{Escape}");
    const confirm = await screen.findByRole("alertdialog", { name: "Discard this message?" });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await user.click(within(confirm).getByRole("button", { name: "Keep editing" }));
    expect(message()).toHaveValue("HELLO");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("closes after Discard", async () => {
    const { onOpenChange } = draw();
    const user = await typeMessage("HELLO");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes a clean composer at once", async () => {
    const { onOpenChange } = draw();
    await userEvent.setup().keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks in the phone sheet too", async () => {
    asPhone(true);
    const { onOpenChange } = draw();
    const user = await typeMessage("HELLO MOBILE");
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("keeps the message and the dialog when the send fails", async () => {
    server.use(
      http.post("/api/settings/temporary-override", async ({ request }) => {
        sends.push(await request.json());
        return HttpResponse.json({ detail: "nope" }, { status: 500 });
      }),
    );
    const { onOpenChange } = draw();
    await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    await waitFor(() => expect(sends).toHaveLength(1));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(message()).toHaveValue("HELLO");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("locks the message while a send is in flight, so the late success closes only what it sent", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.post("/api/settings/temporary-override", async ({ request }) => {
        sends.push(await request.json());
        await held;
        return HttpResponse.json({ active: true, page_id: null, expires_at: null, remaining_seconds: null });
      }),
    );
    const { onOpenChange } = draw();
    const user = await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(message()).toHaveAttribute("readonly");
    await user.type(message(), " MORE");
    expect(message()).toHaveValue("HELLO");
    act(() => release());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect((sends[0] as { template: string[] }).template).toEqual(["HELLO"]);
  });
});
