/**
 * Home's live board on an LED display plays the display's transition
 * (Displays › Transition) when what it shows changes, while board animations
 * are on; with them off (Settings, or reduced motion) it snaps. The board's
 * renderer, `DevicePreview`, is stubbed to record what Home asks of it.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ActivePageDisplay } from "@/components/active-page-display";
import { CurrentBoardProvider } from "@/components/current-board-context";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const seen: Array<{ message?: string | null; animate?: boolean; transition?: string | null }> = [];
vi.mock("@/components/device-preview", () => ({
  DevicePreview: (props: { message?: string | null; animate?: boolean; transition?: string | null }) => {
    seen.push({ message: props.message, animate: props.animate, transition: props.transition });
    return null;
  },
}));

const animationsOn = vi.fn(() => true);
vi.mock("@/hooks/use-board-animations", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/use-board-animations")>("@/hooks/use-board-animations");
  return { ...actual, useBoardAnimationsEnabled: () => animationsOn() };
});

const PIXOO_BOARD = {
  board_type: "black",
  boards: [
    {
      id: "px1",
      name: "Desk",
      device_type: "panel",
      device_model: "divoom_pixoo64",
      output: "divoom_pixoo",
      grid_rows: 8,
      grid_cols: 10,
      board_color: "black",
      enabled: true,
      transition: "wipe",
    },
  ],
  devices: ["panel"],
};

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <CurrentBoardProvider>{children}</CurrentBoardProvider>
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  seen.length = 0;
  animationsOn.mockReturnValue(true);
  server.use(
    http.get("/api/settings/board", () => HttpResponse.json(PIXOO_BOARD)),
    http.get("/api/board/current-message", () =>
      HttpResponse.json({
        characters: [[1]],
        message: "LUNCH",
        rows: 8,
        cols: 10,
        expected_characters: null,
        cached_at: null,
        api_mode: "local",
        board_id: null,
      }),
    ),
  );
});

describe("Home's live LED board", () => {
  it("plays the display's transition while board animations are on", async () => {
    render(<ActivePageDisplay />, { wrapper: Wrapper });
    await waitFor(() => expect(seen.at(-1)?.message).toBe("LUNCH"), { timeout: 3000 });
    expect(seen.at(-1)).toMatchObject({ animate: true, transition: "wipe" });
  });

  it("snaps when board animations are off", async () => {
    animationsOn.mockReturnValue(false);
    render(<ActivePageDisplay />, { wrapper: Wrapper });
    await waitFor(() => expect(seen.at(-1)?.message).toBe("LUNCH"), { timeout: 3000 });
    expect(seen.at(-1)?.animate).toBe(false);
  });
});
