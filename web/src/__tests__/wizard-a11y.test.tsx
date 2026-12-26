// WCAG 2.2 AA findings on the setup wizard (v11 a11y audit): the boot check
// and the wizard had no main landmark (1.3.1), the boot spinner announced
// nothing (4.1.3), the tab still read the app default (2.4.2), focus fell to
// <body> when setup finished (2.4.3), and on a phone the footer's reversed
// column made Tab run bottom-to-top (2.4.3).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

import { SetupWizard } from "@/components/wizard";

const originalMatchMedia = window.matchMedia;
function atWidth(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    const matches = min ? width >= Number(min[1]) : max ? width <= Number(max[1]) : false;
    return {
      matches,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList;
  });
}

function renderWizard() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SetupWizard />
    </QueryClientProvider>,
  );
}

function follows(a: Element, b: Element) {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING);
}

describe("SetupWizard accessibility", () => {
  beforeEach(() => {
    localStorage.clear();
    server.use(http.put("/api/settings/wizard", async ({ request }) => HttpResponse.json(await request.json())));
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("is a main landmark with its title in the tab", async () => {
    atWidth(1280);
    renderWizard();
    const main = await screen.findByRole("main");
    expect(main).toContainElement(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => expect(document.title).toBe("Setup · FiestaBoard"));
  });

  it("on a phone the footer's DOM order is its visual order, primary first", async () => {
    atWidth(390);
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Get started" }));
    const back = await screen.findByRole("button", { name: "Back" });
    const skip = screen.getByRole("button", { name: /I'll add a display later/ });
    const next = screen.getByRole("button", { name: "Continue" });
    // Top to bottom on a phone: Continue, then the skip, then Back.
    expect(follows(skip, next)).toBe(true);
    expect(follows(back, skip)).toBe(true);
  });

  it("from the tablet up the footer reads Back, then the skip, then Continue", async () => {
    atWidth(1280);
    renderWizard();
    await userEvent.click(await screen.findByRole("button", { name: "Get started" }));
    const back = await screen.findByRole("button", { name: "Back" });
    const skip = screen.getByRole("button", { name: /I'll add a display later/ });
    const next = screen.getByRole("button", { name: "Continue" });
    expect(follows(skip, back)).toBe(true);
    expect(follows(next, skip)).toBe(true);
  });
});
