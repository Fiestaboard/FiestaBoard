// WCAG 2.2 AA 2.4.2 Page Titled (v11 a11y audit): every route but /pages left
// the tab at the app default ("FiestaBoard Control"), so a list of open tabs,
// history or a screen reader's window title could not tell the screens apart.
// Each screen names itself "<Section> · FiestaBoard". The heavier routes
// (Home, Settings, Collections, Displays, Integrations, Schedule, the wizard)
// assert theirs beside their own harnesses.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { server } from "./mocks/server";

const stableRouter = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() };
const stableSearchParams = new URLSearchParams("");
vi.mock("@/hooks/use-router", () => ({
  useRouter: () => stableRouter,
  useSearchParams: () => stableSearchParams,
  usePathname: () => "/",
  useParams: () => ({}),
}));

import Activate from "../../app/routes/activate";
import DebugMonitorPage from "../../app/routes/debug";
import LoginPage from "../../app/routes/login";
import NotFound from "../../app/routes/not-found";
import ResetPassword from "../../app/routes/reset-password";

function renderRoute(Route: ComponentType) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Route />
    </QueryClientProvider>,
  );
}

describe("route tab titles", () => {
  afterEach(() => {
    server.resetHandlers();
  });

  it.each<[string, ComponentType, string]>([
    ["/login", LoginPage, "Sign in · FiestaBoard"],
    ["/reset-password", ResetPassword, "Reset password · FiestaBoard"],
    ["/activate", Activate, "Allow a TV · FiestaBoard"],
    ["/debug", DebugMonitorPage, "Monitor · FiestaBoard"],
    ["an unknown URL", NotFound, "Page not found · FiestaBoard"],
  ])("%s names itself in the tab", async (_path, Route, title) => {
    server.use(
      http.get("/api/auth/status", () =>
        HttpResponse.json({
          enabled: true,
          setup_required: false,
          authenticated: false,
          username: null,
          mode: "enabled",
          first_run: false,
        }),
      ),
    );
    const { unmount } = renderRoute(Route);
    await waitFor(() => expect(document.title).toBe(title));
    unmount();
    // Leaving the route hands the tab back to the app's default.
    expect(document.title).not.toBe(title);
  });
});
