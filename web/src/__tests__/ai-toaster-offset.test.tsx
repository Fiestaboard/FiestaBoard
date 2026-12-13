import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SpotlightProvider, useSpotlight } from "@/components/ai-spotlight/spotlight-provider";
import { GlobalAiPanelProvider, useGlobalAiPanel } from "@/components/global-ai-panel-context";
import { Toaster } from "@/components/ui/sonner";

// Toasts and the drawer both live bottom-right, so "Schedule created · Undo"
// landed on the composer the user was typing in (#2024). These pin where the
// toasts go instead.

function OpenTheDrawer() {
  const { open } = useGlobalAiPanel();
  useEffect(() => open(), [open]);
  return null;
}

/** Puts a walkthrough on screen, the way the choreography engine starts one. */
function MinimizeTheDrawer() {
  const { minimize } = useGlobalAiPanel();
  useEffect(() => minimize(), [minimize]);
  return null;
}

function StartWalkthrough() {
  const { show } = useSpotlight();
  useEffect(() => show({ anchor: "#page-name", caption: "Naming the page…" }), [show]);
  return null;
}

function setViewport(isDesktop: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isDesktop && query.includes("1024px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

/** Sonner draws the list only once something is in it. */
async function toaster(): Promise<HTMLElement> {
  act(() => {
    toast.success("Schedule created.");
  });
  let element: HTMLElement | null = null;
  await waitFor(() => {
    element = document.querySelector<HTMLElement>("[data-sonner-toaster]");
    expect(element).not.toBeNull();
  });
  return element!;
}

/** Sonner's own default corner offset, in every direction. */
const DEFAULT_OFFSET = "24px";

describe("Toaster beside the FiestaBot drawer", () => {
  beforeEach(() => {
    setViewport(true);
  });

  afterEach(() => {
    act(() => toast.dismiss());
  });

  it("stays in its usual corner while the drawer is closed", async () => {
    render(
      <GlobalAiPanelProvider>
        <Toaster />
      </GlobalAiPanelProvider>,
    );
    const element = await toaster();
    expect(element.style.getPropertyValue("--offset-right")).toBe(DEFAULT_OFFSET);
    // BB-FS-7 (07a `311:73476`): from the rail up, toasts sit top-right.
    expect(element).toHaveAttribute("data-y-position", "top");
    expect(element).toHaveAttribute("data-x-position", "right");
  });

  it("steps left of the open drawer, by the drawer's live width", async () => {
    render(
      <GlobalAiPanelProvider>
        <OpenTheDrawer />
        <Toaster />
      </GlobalAiPanelProvider>,
    );
    const element = await toaster();
    // The drawer's own width variable, so a drag moves the toasts with it.
    expect(element.style.getPropertyValue("--offset-right")).toBe("calc(var(--ai-drawer-width, 384px) + 1.5rem)");
    expect(element).toHaveAttribute("data-y-position", "top");
  });

  it("goes to the top of the screen on a phone, where the drawer is the screen", async () => {
    setViewport(false);
    render(
      <GlobalAiPanelProvider>
        <OpenTheDrawer />
        <Toaster />
      </GlobalAiPanelProvider>,
    );
    const element = await toaster();
    expect(element).toHaveAttribute("data-y-position", "top");
    expect(element.style.getPropertyValue("--offset-right")).toBe(DEFAULT_OFFSET);
  });

  it("goes to the top while a walkthrough is on screen, whose caption owns the bottom centre", async () => {
    render(
      <SpotlightProvider>
        <GlobalAiPanelProvider>
          <OpenTheDrawer />
          <StartWalkthrough />
          <Toaster />
        </GlobalAiPanelProvider>
      </SpotlightProvider>,
    );
    const element = await toaster();
    // The spotlight caption is fixed at bottom-centre with its own Stop
    // button; a toast offset left of the drawer lands exactly on it (#2024
    // over #2010), and a toast that covers Stop is a toast that cancels the
    // only way out of a walkthrough.
    expect(element).toHaveAttribute("data-y-position", "top");
    expect(element.style.getPropertyValue("--offset-right")).toBe(DEFAULT_OFFSET);
  });

  it("keeps notifications clear of the minimized FiestaBot controls", async () => {
    render(
      <GlobalAiPanelProvider>
        <MinimizeTheDrawer />
        <Toaster />
      </GlobalAiPanelProvider>,
    );
    const element = await toaster();
    expect(element).toHaveAttribute("data-y-position", "top");
  });

  it("renders without a drawer context at all", () => {
    render(<Toaster />);
    expect(screen.getByLabelText(/notifications/i)).toBeInTheDocument();
  });

  it("keeps explicit host edges and position ahead of the desktop drawer defaults", async () => {
    render(
      <GlobalAiPanelProvider>
        <OpenTheDrawer />
        <Toaster position="top-right" offset={{ right: 80, top: 64 }} mobileOffset={{ bottom: 120 }} />
      </GlobalAiPanelProvider>,
    );
    const element = await toaster();
    expect(element).toHaveAttribute("data-y-position", "top");
    expect(element).toHaveAttribute("data-x-position", "right");
    expect(element.style.getPropertyValue("--offset-right")).toBe("80px");
    expect(element.style.getPropertyValue("--offset-top")).toBe("64px");
    expect(element.style.getPropertyValue("--mobile-offset-bottom")).toBe("120px");
  });

  it.each(["phone", "minimized", "walkthrough"] as const)(
    "keeps an explicit position ahead of the %s top-center default",
    async (state) => {
      setViewport(state !== "phone");
      render(
        <SpotlightProvider>
          <GlobalAiPanelProvider>
            {state === "minimized" ? <MinimizeTheDrawer /> : <OpenTheDrawer />}
            {state === "walkthrough" && <StartWalkthrough />}
            <Toaster position="bottom-center" offset={32} mobileOffset="12px" />
          </GlobalAiPanelProvider>
        </SpotlightProvider>,
      );
      const element = await toaster();
      expect(element).toHaveAttribute("data-y-position", "bottom");
      expect(element).toHaveAttribute("data-x-position", "center");
      expect(element.style.getPropertyValue("--offset-right")).toBe("32px");
      expect(element.style.getPropertyValue("--mobile-offset-right")).toBe("12px");
    },
  );
});

// BB-FS-7: the kit spec and 07a/07c give every toast a close ×, at the top
// right from the rail up and at the bottom, above the tab bar, on a phone.
describe("Toaster placement and dismiss (BB-FS-7)", () => {
  afterEach(() => {
    act(() => toast.dismiss());
  });

  // X-18: "Page deleted" lands on the library as the editor closes; the Pages
  // area keeps the editor's corner, so the toast doesn't jump to the top.
  it("keeps the Pages library's toasts bottom-right, where the editor's are", async () => {
    setViewport(true);
    render(
      <MemoryRouter initialEntries={["/pages"]}>
        <Toaster />
      </MemoryRouter>,
    );
    const element = await toaster();
    expect(element).toHaveAttribute("data-y-position", "bottom");
    expect(element).toHaveAttribute("data-x-position", "right");
  });

  it("gives every toast a close button", async () => {
    setViewport(true);
    render(<Toaster />);
    await toaster();
    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("sits at the bottom, above the tab bar, below the rail", async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(max-width: 767.98px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    render(<Toaster />);
    const element = await toaster();
    expect(element).toHaveAttribute("data-y-position", "bottom");
    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});
