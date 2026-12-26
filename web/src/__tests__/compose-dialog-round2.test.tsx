/**
 * Compose round-2 review (2026-12-16, /tmp/fiestaboard-compose-round2-*.md):
 * real-history Back (also while a write is pending), a default display that
 * disappears, wrap ownership in the fit check, an unchecked fit, and newer
 * edits during a delayed completion.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ComposePageDialog } from "@/components/compose-page-dialog";
import { CurrentBoardProvider, useCurrentBoard } from "@/components/current-board-context";
import { HomeCompose } from "@/components/home/home-compose";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() } }));
const routerPush = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: routerPush, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function desktop() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: false,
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

type Diag = {
  line: number;
  first_row: number | null;
  rows_wanted: number;
  rows_shown: number;
  clip: string | null;
  clip_line: number | null;
  widest: number;
  cut: boolean;
  hidden: string[];
};
let diagnosticsFor: (lines: string[]) => Diag[] | null = (lines) =>
  lines.map((line, i) => ({
    line: i + 1,
    first_row: i + 1,
    rows_wanted: 1,
    rows_shown: 1,
    clip: null,
    clip_line: null,
    widest: line.length,
    cut: false,
    hidden: [],
  }));
let shows: unknown[] = [];
let showGate: Promise<void> | null = null;
let showFails = false;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  desktop();
  shows = [];
  showGate = null;
  showFails = false;
  diagnosticsFor = (lines) =>
    lines.map((line, i) => ({
      line: i + 1,
      first_row: i + 1,
      rows_wanted: 1,
      rows_shown: 1,
      clip: null,
      clip_line: null,
      widest: line.length,
      cut: false,
      hidden: [],
    }));
  server.use(
    http.post("/api/templates/render", async ({ request }) => {
      const body = (await request.json()) as { template: string[] };
      const diagnostics = diagnosticsFor(body.template);
      return HttpResponse.json({
        rendered: body.template.join("\n"),
        lines: body.template,
        line_count: body.template.length,
        ...(diagnostics ? { diagnostics: { formulas: [], lines: diagnostics } } : {}),
      });
    }),
    http.post("/api/settings/temporary-override", async ({ request }) => {
      shows.push(await request.json());
      if (showGate) await showGate;
      if (showFails) return HttpResponse.json({ detail: "nope" }, { status: 500 });
      return HttpResponse.json({ active: true, page_id: null, expires_at: null, remaining_seconds: null });
    }),
  );
});

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function Dialog(
  props: Partial<React.ComponentProps<typeof ComposePageDialog>> & {
    open: boolean;
    onOpenChange: (o: boolean) => void;
  },
) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light">
      <ComposePageDialog
        deviceType="flagship"
        targetBoardLabel="Kitchen"
        sendBoardId="kitchen"
        targetBoardId="kitchen"
        {...props}
      />
    </ThemeProvider>
  );
}
function draw(props: Partial<React.ComponentProps<typeof ComposePageDialog>> = {}) {
  const onOpenChange = vi.fn();
  const qc = client();
  const view = render(
    <QueryClientProvider client={qc}>
      <Dialog open onOpenChange={onOpenChange} {...props} />
    </QueryClientProvider>,
  );
  const reopen = () =>
    view.rerender(
      <QueryClientProvider client={qc}>
        <Dialog open={false} onOpenChange={onOpenChange} {...props} />
      </QueryClientProvider>,
    );
  const openAgain = () =>
    view.rerender(
      <QueryClientProvider client={qc}>
        <Dialog open onOpenChange={onOpenChange} {...props} />
      </QueryClientProvider>,
    );
  return { onOpenChange, reopen, openAgain };
}
const message = () => screen.getByLabelText(/^message$/i);
const showNow = () => screen.getByRole("button", { name: "Show now" });
const typeRaw = (raw: string) => fireEvent.change(message(), { target: { value: raw } });
/** A known stack: /prev, then /home (where Compose opens). */
function seedHistory() {
  window.history.replaceState(null, "", "/prev");
  window.history.pushState(null, "", "/home");
}
async function back() {
  await act(async () => {
    window.history.back();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
const overlayOnTop = () => !!(window.history.state as Record<string, unknown> | null)?.fbOverlay;

describe("Compose Back uses real history and never leaves with a typed message", () => {
  it("stays on /home with the draft across repeated Back → Keep editing", async () => {
    seedHistory();
    draw();
    await waitFor(() => expect(overlayOnTop()).toBe(true));
    typeRaw("HELLO");
    const user = userEvent.setup();
    for (let round = 0; round < 3; round += 1) {
      await back();
      await user.click(await screen.findByRole("button", { name: "Keep editing" }));
      // The guard's entry is back on top, so the next Back is caught too.
      await waitFor(() => expect(overlayOnTop()).toBe(true));
      expect(window.location.pathname).toBe("/home");
    }
    expect(message()).toHaveValue("HELLO");
  });

  it("re-arms the guard when Back comes while Show now is pending, and keeps the draft when it fails", async () => {
    seedHistory();
    let release!: () => void;
    showGate = new Promise((resolve) => (release = resolve));
    showFails = true;
    draw();
    await waitFor(() => expect(overlayOnTop()).toBe(true));
    typeRaw("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    await waitFor(() => expect(shows).toHaveLength(1));
    await back();
    await waitFor(() => expect(overlayOnTop()).toBe(true));
    expect(window.location.pathname).toBe("/home");
    await act(async () => release());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(message()).toHaveValue("HELLO");
    await back();
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/home");
  });

  it("asks the browser before a reload while a message is typed", async () => {
    draw();
    typeRaw("HELLO");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("Compose fit check owns wrapped rows correctly", () => {
  it("accepts a wrap that fills the authored blank row below it", async () => {
    diagnosticsFor = () => [
      {
        line: 1,
        first_row: 1,
        rows_wanted: 2,
        rows_shown: 2,
        clip: null,
        clip_line: null,
        widest: 15,
        cut: false,
        hidden: [],
      },
      {
        line: 2,
        first_row: null,
        rows_wanted: 1,
        rows_shown: 0,
        clip: "covered",
        clip_line: 1,
        widest: 0,
        cut: false,
        hidden: [],
      },
      {
        line: 3,
        first_row: 3,
        rows_wanted: 1,
        rows_shown: 1,
        clip: null,
        clip_line: null,
        widest: 3,
        cut: false,
        hidden: [],
      },
    ];
    draw({ deviceType: "note" });
    typeRaw("{wrap}ABCDEFGHIJKLMNO PQR\n\nEND");
    await waitFor(() => expect(showNow()).toBeEnabled());
    expect(screen.queryByText(/does not fit on this board/)).not.toBeInTheDocument();
  });

  it("still blocks a line with text of its own that a wrap covered", async () => {
    diagnosticsFor = () => [
      {
        line: 1,
        first_row: 1,
        rows_wanted: 2,
        rows_shown: 2,
        clip: null,
        clip_line: null,
        widest: 15,
        cut: false,
        hidden: [],
      },
      {
        line: 2,
        first_row: null,
        rows_wanted: 1,
        rows_shown: 0,
        clip: "covered",
        clip_line: 1,
        widest: 0,
        cut: false,
        hidden: ["XYZ"],
      },
      {
        line: 3,
        first_row: 3,
        rows_wanted: 1,
        rows_shown: 1,
        clip: null,
        clip_line: null,
        widest: 3,
        cut: false,
        hidden: [],
      },
    ];
    draw({ deviceType: "note" });
    typeRaw("{wrap}ABCDEFGHIJKLMNO PQR\nXYZ\nEND");
    expect(await screen.findByText(/Line 2 does not fit on this board/)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("does not treat a render without a fit report as fitting", async () => {
    diagnosticsFor = () => null;
    draw();
    typeRaw("HELLO");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });
});

describe("Compose keeps newer work through a delayed completion", () => {
  it("locks the page name while Show now is pending", async () => {
    let release!: () => void;
    showGate = new Promise((resolve) => (release = resolve));
    draw();
    typeRaw("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    fireEvent.click(showNow());
    await waitFor(() => expect(shows).toHaveLength(1));
    expect(screen.getByLabelText("Page name")).toHaveAttribute("readonly");
    await act(async () => release());
  });

  it("does not let an earlier session's Save close the form of a reopened one", async () => {
    let release!: () => void;
    server.use(
      http.post("/api/v1/pages", async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return HttpResponse.json({ id: "p1", name: "A" });
      }),
    );
    const { reopen, openAgain } = draw();
    const user = userEvent.setup();
    typeRaw("HELLO");
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    await user.type(screen.getByLabelText("Page name"), "A");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    reopen();
    openAgain();
    typeRaw("WORLD");
    await user.click(await screen.findByRole("button", { name: "Save as Page" }));
    // The earlier session's save is still out: this form waits (no overlapping writes)...
    expect(screen.getByLabelText("Page name")).toHaveAttribute("readonly");
    await act(async () => release());
    await new Promise((resolve) => setTimeout(resolve, 30));
    // ...and its completion does not close this session's form.
    expect(screen.getByLabelText("Page name")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Page name")).not.toHaveAttribute("readonly"));
    await user.type(screen.getByLabelText("Page name"), "B");
    expect(screen.getByLabelText("Page name")).toHaveValue("B");
    expect(message()).toHaveValue("WORLD");
  });

  it("closes without asking once the message was saved as a page", async () => {
    server.use(http.post("/api/v1/pages", () => HttpResponse.json({ id: "p1", name: "A" })));
    const { onOpenChange } = draw();
    const user = userEvent.setup();
    typeRaw("HELLO");
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    await user.type(screen.getByLabelText("Page name"), "A");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

describe("Compose never moves a message to another display behind the reader's back", () => {
  it("waits when the display it opened on (not picked in Show on) disappears", async () => {
    const twoBoards = {
      board_type: "black",
      boards: [
        { id: "board-1", name: "Living Room", device_type: "flagship", board_color: "black", enabled: true },
        { id: "board-2", name: "Den", device_type: "flagship", board_color: "black", enabled: true },
      ],
      devices: ["flagship"],
    };
    let settings = twoBoards;
    server.use(http.get("/api/settings/board", () => HttpResponse.json(settings)));
    localStorage.setItem("fiestaboard_current_board", "board-2");
    const qc = client();
    render(
      <QueryClientProvider client={qc}>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            <CurrentBoardProvider>
              <HomeCompose open onOpenChange={vi.fn()} />
            </CurrentBoardProvider>
          </ThemeProvider>
        </ConfigOverridesProvider>
      </QueryClientProvider>,
    );
    await screen.findByText(/Shows on Den when you choose Show now/);
    typeRaw("PRIVATE");
    settings = { ...twoBoards, boards: [twoBoards.boards[0]] };
    await act(async () => {
      await qc.invalidateQueries();
    });
    expect(await screen.findByText(/display you chose is no longer available/i)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(showNow()).toBeDisabled();
    fireEvent.click(showNow());
    expect(shows).toHaveLength(0);
  });
});

// The kit calls onOpenChange(open, eventDetails): an X or Escape close must not
// be treated as a Back (it would re-arm the history guard and move history).
describe("Compose X / Escape go through the dialog's own close path, not Back", () => {
  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
  }
  it.each([
    [
      "the X button",
      async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Close" })),
    ],
    ["Escape", async (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}")],
  ])("%s asks, and Keep editing leaves history exactly as it was", async (_name, close) => {
    seedHistory();
    const { onOpenChange } = draw();
    await waitFor(() => expect(overlayOnTop()).toBe(true));
    typeRaw("HELLO");
    const length = window.history.length;
    const user = userEvent.setup();
    await close(user);
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await settle();
    expect(window.history.length).toBe(length);
    expect(overlayOnTop()).toBe(true);
    expect(window.location.pathname).toBe("/home");
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(message()).toHaveValue("HELLO");
  });

  it("Back → Keep editing → second Back asks again without adding history", async () => {
    seedHistory();
    draw();
    await waitFor(() => expect(overlayOnTop()).toBe(true));
    typeRaw("HELLO");
    const length = window.history.length;
    const user = userEvent.setup();
    await back();
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await settle();
    expect(window.history.length).toBe(length);
    expect(overlayOnTop()).toBe(true);
    await back();
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/home");
    expect(message()).toHaveValue("HELLO");
  });
});

// External change while a send is pending: the global display switcher can
// still move (the dialog's own Show on is locked). The completion must stay
// with the submitted display, and the open draft must not be retargeted.
function SwitchTo({ id }: { id: string }) {
  const { setCurrentBoardId } = useCurrentBoard();
  return (
    <button type="button" onClick={() => setCurrentBoardId(id)}>
      switch-{id}
    </button>
  );
}
describe("Compose completion stays with the submitted display when the switcher moves", () => {
  it("attributes the completion to the submitted display and keeps the session's target", async () => {
    const boards = {
      board_type: "black",
      boards: [
        { id: "board-1", name: "Living Room", device_type: "flagship", board_color: "black", enabled: true },
        { id: "board-2", name: "Den", device_type: "flagship", board_color: "black", enabled: true },
      ],
      devices: ["flagship"],
    };
    server.use(http.get("/api/settings/board", () => HttpResponse.json(boards)));
    localStorage.setItem("fiestaboard_current_board", "board-2");
    let release!: () => void;
    showGate = new Promise((resolve) => (release = resolve));
    const onOpenChange = vi.fn();
    render(
      <QueryClientProvider client={client()}>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            <CurrentBoardProvider>
              <SwitchTo id="board-1" />
              <HomeCompose open onOpenChange={onOpenChange} />
            </CurrentBoardProvider>
          </ThemeProvider>
        </ConfigOverridesProvider>
      </QueryClientProvider>,
    );
    await screen.findByText(/Shows on Den when you choose Show now/);
    typeRaw("HELLO");
    await waitFor(() => expect(showNow()).toBeEnabled());
    fireEvent.click(showNow());
    await waitFor(() => expect(shows).toHaveLength(1));
    expect(shows[0]).toMatchObject({ board_id: "board-2", template: ["HELLO"] });
    // The switcher sits outside the modal (inert to queries), as Home's header does.
    fireEvent.click(screen.getByRole("button", { name: "switch-board-1", hidden: true }));
    // The dialog keeps naming the display it is sending to.
    expect(screen.getByText(/Shows on Den when you choose Show now/)).toBeInTheDocument();
    await act(async () => release());
    const { toast } = await import("sonner");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Sent to Den. It shows once the display updates."));
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining("Living Room"));
    expect(shows).toHaveLength(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

// Compose round-2b review (2026-12-16).
describe("Compose round 2b: the Settings link, unloaded displays, missing target, partial fit reports", () => {
  it("asks before the silence notice's Settings link leaves with a typed message, and follows it on Discard", async () => {
    draw({ silence: { until: "7:00 AM", holds: false } });
    typeRaw("PRIVATE");
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Open Settings" }));
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    expect(routerPush).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(message()).toHaveValue("PRIVATE");
    await user.click(screen.getByRole("link", { name: "Open Settings" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(routerPush).toHaveBeenCalledWith("/settings?section=scheduling#silence-schedule");
  });

  it("does not send (or save) anywhere until the displays have loaded", async () => {
    let releaseBoards!: () => void;
    const gate = new Promise<void>((resolve) => (releaseBoards = resolve));
    server.use(
      http.get("/api/settings/board", async () => {
        await gate;
        return HttpResponse.json({ board_type: "black", boards: [], devices: [] });
      }),
    );
    render(
      <QueryClientProvider client={client()}>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            <CurrentBoardProvider>
              <HomeCompose open onOpenChange={vi.fn()} />
            </CurrentBoardProvider>
          </ThemeProvider>
        </ConfigOverridesProvider>
      </QueryClientProvider>,
    );
    await screen.findByLabelText(/^message$/i);
    typeRaw("PRIVATE");
    expect(await screen.findByText(/Loading your displays/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(showNow()).toBeDisabled();
    fireEvent.click(showNow());
    expect(shows).toHaveLength(0);
    await act(async () => releaseBoards());
  });

  it("does not save as a page with another display's geometry when the chosen one is gone", async () => {
    draw({ targetMissing: true });
    typeRaw("PRIVATE");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.getByRole("button", { name: "Save as Page" })).toBeDisabled();
  });

  it("treats a fit report that leaves a line out as unchecked", async () => {
    diagnosticsFor = (lines) => [
      {
        line: 1,
        first_row: 1,
        rows_wanted: 1,
        rows_shown: 1,
        clip: null,
        clip_line: null,
        widest: lines[0].length,
        cut: false,
        hidden: [],
      },
    ];
    draw();
    typeRaw("SHORT\nTHIS SECOND LINE IS FAR TOO WIDE");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("treats an empty fit report as unchecked", async () => {
    diagnosticsFor = () => [];
    draw();
    typeRaw("HELLO");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });
});

// Compose aba2406 review (2026-12-16).
describe("Compose aba2406 review: final Save, empty display list, pending Settings link, malformed reports", () => {
  function drawSwitchable(props: Partial<React.ComponentProps<typeof ComposePageDialog>> = {}) {
    const qc = client();
    const ui = (extra: Partial<React.ComponentProps<typeof ComposePageDialog>> = {}) => (
      <QueryClientProvider client={qc}>
        <Dialog open onOpenChange={vi.fn()} {...props} {...extra} />
      </QueryClientProvider>
    );
    const view = render(ui());
    return (extra: Partial<React.ComponentProps<typeof ComposePageDialog>>) => view.rerender(ui(extra));
  }

  it("blocks an already-open Save as Page form once its display is gone (no create)", async () => {
    const creates: unknown[] = [];
    server.use(
      http.post("/api/v1/pages", async ({ request }) => {
        creates.push(await request.json());
        return HttpResponse.json({ id: "p1", name: "A" });
      }),
    );
    const rerender = drawSwitchable();
    typeRaw("PRIVATE");
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save as Page" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    await user.type(screen.getByLabelText("Page name"), "A");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    rerender({ targetMissing: true });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(creates).toHaveLength(0);
  });

  it("treats a loaded but empty display list as no target: nothing is sent or previewed unscoped", async () => {
    const renders: Array<{ board_id?: string }> = [];
    server.use(
      http.get("/api/settings/board", () => HttpResponse.json({ board_type: "black", boards: [], devices: [] })),
      http.post("/api/templates/render", async ({ request }) => {
        renders.push((await request.json()) as { board_id?: string });
        return HttpResponse.json({ rendered: "X", lines: ["X"], line_count: 1 });
      }),
    );
    render(
      <QueryClientProvider client={client()}>
        <ConfigOverridesProvider>
          <ThemeProvider attribute="class" defaultTheme="light">
            <CurrentBoardProvider>
              <HomeCompose open onOpenChange={vi.fn()} />
            </CurrentBoardProvider>
          </ThemeProvider>
        </ConfigOverridesProvider>
      </QueryClientProvider>,
    );
    await screen.findByLabelText(/^message$/i);
    typeRaw("PRIVATE");
    expect(await screen.findByText(/display you chose is no longer available/i)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(showNow()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as Page" })).toBeDisabled();
    fireEvent.click(showNow());
    expect(shows).toHaveLength(0);
    expect(renders.filter((body) => !body.board_id)).toHaveLength(0);
  });

  it("does not follow the silence Settings link while a send is pending", async () => {
    let release!: () => void;
    showGate = new Promise((resolve) => (release = resolve));
    draw({ silence: { until: "7:00 AM", holds: false } });
    typeRaw("PRIVATE");
    await waitFor(() => expect(screen.getByTestId("compose-send-anyway")).toBeEnabled());
    fireEvent.click(screen.getByTestId("compose-send-anyway"));
    await waitFor(() => expect(shows).toHaveLength(1));
    fireEvent.click(screen.getByRole("link", { name: "Open Settings" }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await act(async () => release());
  });

  it("does not carry a pending discard question into a reopened session", async () => {
    const { reopen, openAgain } = draw();
    typeRaw("HELLO");
    const user = userEvent.setup();
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("alertdialog", { name: "Discard this message?" })).toBeInTheDocument();
    reopen();
    openAgain();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("treats a fit row without its fields as unchecked", async () => {
    diagnosticsFor = () => [{ line: 1 } as never];
    draw();
    typeRaw("HELLO");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });
});

// Compose aca7222c review (2026-12-16).
describe("Compose aca7222c review: pending page save, malformed reports, stale preview", () => {
  it("keeps the composer open through Escape while a page save is pending, then saves it", async () => {
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => (releaseCreate = resolve));
    const creates: Array<{ name: string }> = [];
    server.use(
      http.post("/api/v1/pages", async ({ request }) => {
        creates.push((await request.json()) as { name: string });
        await createGate;
        return HttpResponse.json({ id: "p1", name: "A" });
      }),
    );
    const { onOpenChange } = draw();
    typeRaw("PRIVATE");
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save as Page" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Save as Page" }));
    await user.type(screen.getByLabelText("Page name"), "A");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(creates).toHaveLength(1));
    await user.keyboard("{Escape}");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    await act(async () => releaseCreate());
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument());
    expect(creates).toEqual([expect.objectContaining({ name: "A", template: ["PRIVATE"] })]);
  });

  it("treats a null fit row as unchecked, without crashing", async () => {
    diagnosticsFor = () => [null as never];
    draw();
    typeRaw("HELLO");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("treats impossible row counts as unchecked", async () => {
    diagnosticsFor = () => [
      {
        line: 1,
        first_row: 1,
        rows_wanted: -1,
        rows_shown: 0,
        clip: null,
        clip_line: null,
        widest: 5,
        cut: false,
        hidden: [],
      },
    ];
    draw();
    typeRaw("HELLO");
    expect(await screen.findByText(/did not say whether this fits/i)).toBeInTheDocument();
    expect(showNow()).toBeDisabled();
  });

  it("does not excuse a blank line 'covered' by a later line", async () => {
    diagnosticsFor = () => [
      {
        line: 1,
        first_row: 1,
        rows_wanted: 1,
        rows_shown: 1,
        clip: null,
        clip_line: null,
        widest: 5,
        cut: false,
        hidden: [],
      },
      {
        line: 2,
        first_row: null,
        rows_wanted: 1,
        rows_shown: 0,
        clip: "covered",
        clip_line: 3,
        widest: 0,
        cut: false,
        hidden: [],
      },
      {
        line: 3,
        first_row: 2,
        rows_wanted: 1,
        rows_shown: 1,
        clip: null,
        clip_line: null,
        widest: 3,
        cut: false,
        hidden: [],
      },
    ];
    draw();
    typeRaw("SHORT\n\nEND");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(showNow()).toBeDisabled();
  });

  // Guard only: the review's predicted stale preview does not reproduce here
  // (it also passes at aca7222c: the disabled query holds no earlier frame).
  it("stops showing the previous display's preview once that display is gone", async () => {
    server.use(
      http.post("/api/templates/render", () =>
        HttpResponse.json({
          rendered: "DENPREVIEW",
          lines: ["DENPREVIEW"],
          line_count: 1,
          diagnostics: { formulas: [], lines: diagnosticsFor(["DENPREVIEW"]) },
        }),
      ),
    );
    const qc = client();
    const ui = (extra: Partial<React.ComponentProps<typeof ComposePageDialog>>) => (
      <QueryClientProvider client={qc}>
        <Dialog open onOpenChange={vi.fn()} {...extra} />
      </QueryClientProvider>
    );
    const view = render(ui({}));
    typeRaw("HELLO");
    await waitFor(() => expect(document.body.textContent).toContain("DENPREVIEW"));
    view.rerender(ui({ targetMissing: true }));
    // The message changes after the display went (the review's sequence).
    typeRaw("HELLO AGAIN");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(document.body.textContent).not.toContain("DENPREVIEW");
  });
});
