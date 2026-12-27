// WCAG 2.2 AA 2.4.1 Bypass Blocks / 2.4.3 Focus Order (v11 a11y audit).
// The kit Sidebar portals the phone tab bar into <body>, where it landed ahead
// of "Skip to content": on a phone the first Tabs went through Home, Pages,
// Schedule, Displays, More before the skip link, and axe flagged the link as
// outside every landmark because a real link preceded it. The skip link must
// be the first thing in the document, and its target must take focus.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { GlobalAiPanelProvider } from "@/components/global-ai-panel-context";
import { MainContent } from "@/components/main-content";
import { SkipToContent } from "@/components/skip-to-content";

describe("Skip to content", () => {
  let tabBar: HTMLElement | null = null;
  afterEach(() => {
    tabBar?.remove();
    tabBar = null;
  });

  it("comes before a tab bar another component portalled into the body", () => {
    // What the kit's bottom-nav portal leaves behind: a nav of real links at
    // the top of <body>.
    tabBar = document.createElement("nav");
    tabBar.innerHTML = '<a href="/">Home</a><a href="/pages">Pages</a>';
    document.body.prepend(tabBar);

    render(<SkipToContent />);

    const skip = screen.getByRole("link", { name: "Skip to content" });
    const home = screen.getByRole("link", { name: "Home" });
    expect(skip.compareDocumentPosition(home) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const firstLink = document.body.querySelector("a[href]");
    expect(firstLink).toBe(skip);
  });

  it("points at a main landmark that can take focus", () => {
    render(
      <GlobalAiPanelProvider>
        <SkipToContent />
        <MainContent>
          <p>Content</p>
        </MainContent>
      </GlobalAiPanelProvider>,
    );
    const skip = screen.getByRole("link", { name: "Skip to content" });
    const main = screen.getByRole("main");
    expect(skip).toHaveAttribute("href", `#${main.id}`);
    expect(main).toHaveAttribute("tabindex", "-1");
    main.focus();
    expect(main).toHaveFocus();
  });
});
