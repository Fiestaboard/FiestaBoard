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
  return {
    onOpenChange,
    rerender: (extra: Partial<React.ComponentProps<typeof ComposePageDialog>>) => view.rerender(ui(extra)),
  };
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

  it("words the warning in the text tone that passes AA, not the yellow fill colour", async () => {
    // --warning is a fill/icon/border colour; as xs text on the light paper it
    // fails 4.5:1 (axe color-contrast, walk S-d). Text tone="warning" is the
    // kit's readable yellow.
    asPhone(false);
    draw();
    await typeMessage("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
    const warning = await screen.findByText(/Line 1 is wider than this board \(22 tiles\)/);
    expect(warning).not.toHaveClass("text-warning");
    expect(warning).toHaveClass("text-hue-yellow");
  });

  // FABLE-2717 S2: the warning followed the fresh preview, so it unmounted on
  // each keystroke and remounted as an assertive alert after every pause.
  it("keeps the cut warning mounted, in a polite status region, while the next preview renders", async () => {
    draw();
    await typeMessage("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
    const warning = await screen.findByText(/Line 1 is wider than this board \(22 tiles\)/);
    expect(warning.closest('[role="status"]')).not.toBeNull();
    expect(warning.closest('[role="alert"]')).toBeNull();
    let release!: () => void;
    holdRender = new Promise((resolve) => (release = resolve));
    const before = renders.length;
    await userEvent.setup().type(message(), "X");
    await waitFor(() => expect(renders.length).toBeGreaterThan(before));
    // The next render is in flight: the same warning, never taken away.
    expect(screen.getByText(/Line 1 is wider than this board/)).toBe(warning);
    holdRender = null;
    await act(async () => release());
    await waitFor(() => expect(showNow()).toBeDisabled());
    expect(screen.getByText(/Line 1 is wider than this board/)).toBe(warning);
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

// Independent Compose checkpoint review 2026-12-16 (P1s).
describe("Compose: second Back, wrapped overflow and a vanished target", () => {
  const backOnce = async () => {
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  };

  it("asks again on a second Back after Keep editing (the guard re-arms)", async () => {
    const { onOpenChange } = draw();
    await typeMessage("HELLO");
    await backOnce();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await backOnce();
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(message()).toHaveValue("HELLO");
  });

  it("says a line that wraps past the bottom of the board would not all show, and Show now waits", async () => {
    server.use(
      http.post("/api/templates/render", async ({ request }) => {
        const body = (await request.json()) as RenderBody;
        renders.push(body);
        return HttpResponse.json({
          rendered: body.template.join("\n"),
          lines: body.template,
          line_count: body.template.length,
          diagnostics: {
            formulas: [],
            lines: body.template.map((_, index) => ({
              line: index + 1,
              first_row: index + 1,
              rows_wanted: index === 2 ? 2 : 1,
              rows_shown: 1,
              clip: index === 2 ? "board_end" : null,
              clip_line: null,
              widest: 15,
              cut: false,
              hidden: index === 2 ? ["PQR"] : [],
            })),
          },
        });
      }),
    );
    draw({ deviceType: "note" });
    await userEvent.setup().type(message(), "ONE{Enter}TWO{Enter}{{}wrap}ABCDEFGHIJKLMNO PQR");
    expect(await screen.findByText(/Line 3 does not fit on this board/)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("does not move a message to another display when the chosen one disappears", async () => {
    draw({ targetMissing: true });
    await typeMessage("PRIVATE");
    expect(await screen.findByText(/display you chose is no longer available/i)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(showNow()).toBeDisabled();
  });
});

// Compose review 2026-12-16: honest acknowledgment, literal Hold, no retries, one write at a time.
describe("Compose: what Show and Hold actually do", () => {
  const silence = { until: "7:00 AM", holds: true };
  let holds: unknown[] = [];
  function hubHold(
    reply: Record<string, unknown> = {
      sent: false,
      silenced: true,
      held: true,
      reason: null,
      board_id: "kitchen",
      text: "",
    },
  ) {
    holds = [];
    server.use(
      http.post("/api/v1/boards/kitchen/message", async ({ request }) => {
        holds.push(await request.json());
        return HttpResponse.json(reply, { status: 202 });
      }),
    );
  }
  const hold = () => screen.getByTestId("compose-hold");
  const typeRaw = async (raw: string) => fireEvent.change(message(), { target: { value: raw } });

  it("acknowledges Show now as sent, not as already on the board", async () => {
    const { onOpenChange } = draw();
    await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    const { toast } = await import("sonner");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sent to Kitchen. It shows once the display updates."),
    );
    expect(toast.success).not.toHaveBeenCalledWith("On Kitchen now");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says a Hold that was neither held nor sent failed, and keeps the message", async () => {
    hubHold({ sent: false, silenced: false, held: false, reason: "paused", board_id: "kitchen", text: "" });
    const { onOpenChange } = draw({ silence });
    await typeRaw("HELLO");
    await waitFor(() => expect(hold()).toBeEnabled());
    fireEvent.click(hold());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not hold the message"));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(message()).toHaveValue("HELLO");
  });

  it.each([
    ["plain text", "HELLO WORLD", ["HELLO WORLD"]],
    ["colour markers the board draws itself", "{red}HELLO{/}", ["{red}HELLO{/}"]],
  ])("holds %s exactly as typed", async (_name, raw, payload) => {
    hubHold();
    draw({ silence });
    await typeRaw(raw);
    await waitFor(() => expect(hold()).toBeEnabled());
    expect(screen.queryByText(/Hold keeps the text exactly as typed/)).not.toBeInTheDocument();
    fireEvent.click(hold());
    await waitFor(() => expect(holds).toHaveLength(1));
    expect(holds[0]).toEqual({ lines: payload });
  });

  it.each([
    ["a variable", "T {{weather.temp}}"],
    ["a formula", "{{=1+1}}"],
    ["formatting", "{center}HELLO"],
    ["an escape", "A \\{B\\}"],
  ])("blocks Hold for %s (it would show as written), says why, and keeps Show now", async (_name, raw) => {
    hubHold();
    draw({ silence });
    await typeRaw(raw);
    await waitFor(() => expect(screen.getByTestId("compose-send-anyway")).toBeEnabled());
    expect(hold()).toBeDisabled();
    expect(screen.getByText(/Hold keeps the text exactly as typed/)).toBeInTheDocument();
    fireEvent.click(hold());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(holds).toHaveLength(0);
  });

  it("does not retry a failed Show now (a second POST could reapply the override)", async () => {
    let posts = 0;
    server.use(
      http.post("/api/settings/temporary-override", () => {
        posts += 1;
        return HttpResponse.json({ detail: "nope" }, { status: 500 });
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: 2, retryDelay: 1 } },
    });
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider attribute="class" defaultTheme="light">
          <ComposePageDialog
            open
            onOpenChange={vi.fn()}
            deviceType="flagship"
            targetBoardLabel="Kitchen"
            sendBoardId="kitchen"
            targetBoardId="kitchen"
          />
        </ThemeProvider>
      </QueryClientProvider>,
    );
    await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posts).toBe(1);
  });

  it("locks Show now while Save as Page is in flight", async () => {
    let release!: () => void;
    server.use(
      http.post("/api/v1/pages", async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({ id: "p1", name: "Greeting" });
      }),
    );
    draw();
    const user = await typeMessage("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    await user.type(screen.getByLabelText("Page name"), "Greeting");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(showNow()).toBeDisabled());
    expect(message()).toHaveAttribute("readonly");
    act(() => release());
    await waitFor(() => expect(showNow()).toBeEnabled());
  });

  it("renders again before Show now when the text goes back to an earlier version", async () => {
    draw();
    await typeRaw("A");
    await waitFor(() => expect(showNow()).toBeEnabled());
    await typeRaw("B");
    await waitFor(() => expect(renders.at(-1)?.template).toEqual(["B"]));
    await waitFor(() => expect(showNow()).toBeEnabled());
    const before = renders.length;
    await typeRaw("A");
    await waitFor(() => expect(renders.length).toBeGreaterThan(before));
    expect(renders.at(-1)?.template).toEqual(["A"]);
  });
});
