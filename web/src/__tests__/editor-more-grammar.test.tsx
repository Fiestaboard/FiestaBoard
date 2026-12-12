// W-12 (FABLE-WALK-2), Figma 07c "More · phone (W4-C)": below 1024 px the
// editor's More is kit ListRows in labelled groups: Preview (data, time, board
// colour, Mirror), Page (actions), then Delete page… alone and last.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PreviewDataControls } from "@/components/formula-ide/preview-data-controls";
import { PageBuilder } from "@/components/page-builder";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

vi.mock("@/components/preview-target-popover", () => import("./mocks/preview-target-popover-inline"));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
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
afterEach(() => {
  visibilityStyle?.remove();
  vi.restoreAllMocks();
});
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

function phoneWidth() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q) =>
      ({
        matches: q.includes("max-width"),
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

async function openMore() {
  const user = userEvent.setup();
  render(<PageBuilder pageId="page-1" onClose={vi.fn()} />, { wrapper: Wrapper });
  await screen.findByDisplayValue("Weather Page");
  await user.click(screen.getByRole("button", { name: "Plain Text" }));
  await user.click(screen.getByRole("button", { name: "More" }));
  await screen.findByRole("switch", { name: "Mirror to board while editing" });
  return user;
}

const groupNamed = (label: string) => {
  const section = [...document.querySelectorAll('[data-slot="editor-more-section"]')].find(
    (s) => s.firstElementChild?.textContent === label,
  );
  if (!section) throw new Error(`no More section labelled ${label}`);
  return section as HTMLElement;
};

describe("the dock's More: one row grammar (W-12)", () => {
  it("groups board colour and Mirror as rows under Preview", async () => {
    phoneWidth();
    await openMore();
    const preview = groupNamed("Preview");
    const rows = within(preview).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector('[data-slot="list-row-title"]')?.textContent)).toEqual(
      expect.arrayContaining(["Board color", "Mirror to board while editing"]),
    );
    expect(within(preview).getByRole("button", { name: "Preview as white board" })).toBeInTheDocument();
  });

  it("lists the page's actions as rows under Page", async () => {
    phoneWidth();
    await openMore();
    const page = groupNamed("Page");
    expect(within(page).getByRole("button", { name: /^Page transition/ })).toBeInTheDocument();
    expect(within(page).getByRole("button", { name: "Export page" })).toBeInTheDocument();
    expect(within(page).queryByRole("button", { name: /delete/i })).toBeNull();
  });

  it("puts Delete page… last, alone, with the Inspector's words", async () => {
    phoneWidth();
    await openMore();
    const sections = [...document.querySelectorAll('[data-slot="editor-more-section"]')];
    const last = sections[sections.length - 1] as HTMLElement;
    const buttons = within(last).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName("Delete page…");
  });
});

describe("PreviewDataControls as More rows (W-12)", () => {
  const data = () => ({
    mode: "live" as const,
    onModeChange: vi.fn(),
    atTime: "",
    onAtTimeChange: vi.fn(),
    inspect: false,
    onInspectChange: vi.fn(),
  });
  it("names the time control with a visible row title instead of a bare Now", () => {
    render(
      <ul>
        <PreviewDataControls data={data()} />
      </ul>,
      { wrapper: Wrapper },
    );
    const titles = [...document.querySelectorAll('[data-slot="list-row-title"]')].map((n) => n.textContent);
    expect(titles).toEqual(["Preview data", "Preview at"]);
  });
});
