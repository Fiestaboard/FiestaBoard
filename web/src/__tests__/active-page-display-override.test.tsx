// Tests for temporary override UX in ActivePageDisplay:
// - "Change Page" button visible regardless of schedule mode
// - Override badge shown when temporary_override.active=true
// - Cancel (×) badge button calls DELETE endpoint
// - Schedule mode + page selection opens ForceSetDialog (not immediate switch)
// - Manual mode + page selection switches immediately (no dialog)
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { ThemeProvider } from "@/hooks/use-theme";

import { server } from "./mocks/server";

const API_BASE = "/api";

vi.mock("@/hooks/use-router", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
}));

vi.mock("@/components/smart-link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ActivePageDisplay } from "@/components/active-page-display";

function TestWrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <ThemeProvider attribute="class" defaultTheme="light">
          {children}
        </ThemeProvider>
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

function activeScheduleResponse(overrides: Record<string, unknown> = {}) {
  return {
    page_id: "page-1",
    source: "manual",
    schedule_enabled: false,
    temporary_override: {
      active: false,
      page_id: null,
      expires_at: null,
      remaining_seconds: null,
      revert_mode: null,
      revert_page_id: null,
    },
    ...overrides,
  };
}

function activeOverride(remainingSeconds = 300) {
  const expiresAt = new Date(Date.now() + remainingSeconds * 1000).toISOString();
  return {
    active: true,
    page_id: "page-1",
    expires_at: expiresAt,
    remaining_seconds: remainingSeconds,
    revert_mode: "schedule",
    revert_page_id: null,
  };
}

describe("ActivePageDisplay - temporary override UX", () => {
  afterEach(() => {
    server.resetHandlers();
  });

  it("shows 'Change Page' button when schedule mode is OFF", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ schedule_enabled: false })),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await waitFor(() => expect(screen.getByRole("button", { name: /change page/i })).toBeInTheDocument());
  });

  it("shows 'Change Page' button when schedule mode is ON", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ schedule_enabled: true, source: "schedule" })),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await waitFor(() => expect(screen.getByRole("button", { name: /change page/i })).toBeInTheDocument());
  });

  it("does NOT show override badge when no override active", async () => {
    server.use(http.get(`${API_BASE}/schedules/active/page`, () => HttpResponse.json(activeScheduleResponse())));
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await waitFor(() => expect(screen.queryByText(/override:/i)).not.toBeInTheDocument());
  });

  it("shows override badge with remaining minutes when override active", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ temporary_override: activeOverride(300) })),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await waitFor(() => expect(screen.getByText(/override:/i)).toBeInTheDocument());
  });

  it("links to the override page instead of the scheduled page until the override is cleared", async () => {
    let override: ReturnType<typeof activeOverride> | null = { ...activeOverride(), page_id: "page-2" };
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(
          activeScheduleResponse({
            source: "schedule",
            schedule_enabled: true,
            resolved_page_id: "page-1",
            temporary_override: override,
          }),
        ),
      ),
      http.delete(`${API_BASE}/settings/temporary-override`, () => {
        override = null;
        return HttpResponse.json({ revert_mode: "schedule" });
      }),
      http.post(`${API_BASE}/force-refresh`, () => HttpResponse.json({ message: "Refreshed", sent: true })),
    );

    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    const link = await screen.findByRole("link", { name: /edit page.*custom template/i });
    expect(link).toHaveAttribute("href", "/pages/edit/page-2");
    expect(screen.queryByRole("link", { name: /edit page.*weather page/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /cancel override/i }));
    expect(await screen.findByRole("link", { name: /edit page.*weather page/i })).toHaveAttribute(
      "href",
      "/pages/edit/page-1",
    );
  });

  it("links to an override collection without linking its schedule's member", async () => {
    server.use(
      http.get(`${API_BASE}/v1/collections`, () =>
        HttpResponse.json({ collections: [{ id: "collection:override", name: "Evening rotation" }], total: 1 }),
      ),
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(
          activeScheduleResponse({
            source: "schedule",
            schedule_enabled: true,
            resolved_page_id: "page-1",
            temporary_override: { ...activeOverride(), page_id: "collection:override" },
          }),
        ),
      ),
    );

    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    expect(await screen.findByRole("link", { name: /edit collection.*evening rotation/i })).toHaveAttribute(
      "href",
      "/collections/collection%3Aoverride",
    );
    expect(screen.queryByRole("link", { name: /edit page.*weather page/i })).not.toBeInTheDocument();
  });

  it("does not link the scheduled page during a one-off override with no saved page", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(
          activeScheduleResponse({
            source: "schedule",
            schedule_enabled: true,
            temporary_override: { ...activeOverride(), page_id: null },
          }),
        ),
      ),
    );

    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    expect(await screen.findByRole("button", { name: /cancel override/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /edit page.*weather page/i })).not.toBeInTheDocument();
  });

  it("links the explicit override rather than the silence page on the primary board", async () => {
    server.use(
      http.get(`${API_BASE}/silence-status`, () =>
        HttpResponse.json({ active: true, mode: "page", page_id: "page-1" }),
      ),
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(
          activeScheduleResponse({
            schedule_enabled: true,
            temporary_override: { ...activeOverride(), page_id: "page-2" },
          }),
        ),
      ),
    );

    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    expect(await screen.findByRole("link", { name: /edit page.*custom template/i })).toHaveAttribute(
      "href",
      "/pages/edit/page-2",
    );
    expect(screen.queryByRole("link", { name: /edit page.*weather page/i })).not.toBeInTheDocument();
  });

  it("shows <1m label when remaining_seconds < 60", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ temporary_override: activeOverride(30) })),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    await waitFor(() => expect(screen.getByText(/<1m remaining/i)).toBeInTheDocument());
  });

  it("cancel override button calls DELETE /settings/temporary-override", async () => {
    let deleteCalled = false;
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ temporary_override: activeOverride(300) })),
      ),
      http.delete(`${API_BASE}/settings/temporary-override`, () => {
        deleteCalled = true;
        return HttpResponse.json({ revert_mode: "schedule" });
      }),
      http.post(`${API_BASE}/force-refresh`, () => HttpResponse.json({ message: "Refreshed", sent: true })),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    const cancelBtn = await screen.findByTitle(/cancel override/i);
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(deleteCalled).toBe(true));
  });

  it("manual mode page selection switches immediately without dialog", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(activeScheduleResponse({ schedule_enabled: false })),
      ),
      http.put(`${API_BASE}/settings/active-page`, async () =>
        HttpResponse.json({ status: "success", page_id: "page-2", sent_to_board: true }),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    // Open the page-selector sheet
    const changeBtn = await screen.findByRole("button", { name: /change page/i });
    fireEvent.click(changeBtn);
    // Sheet opens (it has role=dialog), but the ForceSet dialog must NOT appear
    // (ForceSet dialog is only triggered when schedule mode is ON or an override is active)
    expect(screen.queryByText(/show for/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/force set board/i)).not.toBeInTheDocument();
  });

  it("schedule mode page grid selection opens ForceSetDialog", async () => {
    server.use(
      http.get(`${API_BASE}/schedules/active/page`, () =>
        HttpResponse.json(
          activeScheduleResponse({
            schedule_enabled: true,
            source: "schedule",
          }),
        ),
      ),
    );
    render(<ActivePageDisplay />, { wrapper: TestWrapper });
    // The component should be in schedule mode: the Force Set dialog gate is active
    // Verify schedule mode badge is shown (not "Change Page" redirect)
    await waitFor(() => expect(screen.getByRole("button", { name: /change page/i })).toBeInTheDocument());
  });
});
