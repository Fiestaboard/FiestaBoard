// The WizardProvider's boot check and its hand-off back to the app (v11 a11y
// audit): the check had no main landmark and a silent spinner, and when setup
// finished the wizard unmounted under the focused button so focus fell to
// <body>. It now lands on the page's h1.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "./mocks/server";

vi.mock("@/hooks/use-router", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/components/wizard", () => ({
  SetupWizard: ({ onComplete }: { onComplete?: () => void }) => (
    <main>
      <h1>Review</h1>
      <button type="button" onClick={onComplete}>
        Finish setup
      </button>
    </main>
  ),
}));

import { WizardProvider } from "@/components/wizard-provider";

describe("WizardProvider accessibility", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("announces the boot check inside a main landmark", async () => {
    server.use(http.get("/api/config/validate", () => new Promise(() => {})));
    render(
      <WizardProvider>
        <p>App</p>
      </WizardProvider>,
    );
    const main = await screen.findByRole("main");
    expect(main).toContainElement(screen.getByRole("status"));
    expect(screen.getByRole("status")).toHaveTextContent(/\S/);
  });

  it("puts focus on the app's heading when setup finishes", async () => {
    server.use(
      http.get("/api/config/validate", () =>
        HttpResponse.json({ valid: false, is_first_run: true, errors: [], missing_fields: [] }),
      ),
    );
    render(
      <WizardProvider>
        <main>
          <h1>Home</h1>
        </main>
      </WizardProvider>,
    );
    const finish = await screen.findByRole("button", { name: "Finish setup" });
    finish.focus();
    await userEvent.click(finish);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Home" })).toHaveFocus());
  });
});
