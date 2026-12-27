/**
 * A16: Home with an unreachable Vestaboard ran the "Loading board display"
 * flip animation forever while GET /board/current-message answered 503 every
 * few seconds. After the first failure Home says the board cannot be read,
 * offers a retry, and polls it less and less often.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { ActivePageDisplay } from "@/components/active-page-display";
import { CurrentBoardProvider } from "@/components/current-board-context";
import { BOARD_STATE_POLL_MS, boardStatePollMs } from "@/hooks/use-board";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const LOADING = "Loading board display";

function Wrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          <CurrentBoardProvider>{children}</CurrentBoardProvider>
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

describe("Home with a board that cannot be read", () => {
  it("stops the loading animation and offers a retry after the first failure", async () => {
    let reads = 0;
    server.use(
      http.get("/api/board/current-message", () => {
        reads += 1;
        return HttpResponse.json({ detail: "Failed to read current board message" }, { status: 503 });
      }),
    );
    render(<ActivePageDisplay />, { wrapper: Wrapper });

    const retry = await screen.findByRole("button", { name: "Try again" }, { timeout: 5000 });
    expect(screen.getByText("Couldn't read what the board shows")).toBeInTheDocument();
    expect(screen.queryByLabelText(LOADING)).toBeNull();

    const before = reads;
    await userEvent.click(retry);
    await waitFor(() => expect(reads).toBe(before + 1));
  });
});

describe("boardStatePollMs", () => {
  it("polls a readable board every 30 s", () => {
    expect(boardStatePollMs("success", 3)).toBe(BOARD_STATE_POLL_MS);
  });

  it("backs off while the board cannot be read, to at most five minutes", () => {
    const delays = [1, 2, 3, 4, 5, 9].map((n) => boardStatePollMs("error", n));
    expect(delays).toEqual([60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
  });
});
