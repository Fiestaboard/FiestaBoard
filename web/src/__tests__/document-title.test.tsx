/**
 * X-15: a route's tab title wins over the app's default, whichever effect
 * runs last (the root's locale sync runs after its children's effects).
 */
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { setAppTitle, useDocumentTitle } from "@/lib/document-title";

function Route({ title }: { title: string | null }) {
  useDocumentTitle(title);
  return null;
}

afterEach(() => {
  setAppTitle("FiestaBoard");
});

describe("document title", () => {
  it("keeps a route's title when the app title is set after it", () => {
    render(<Route title="Pages · FiestaBoard" />);
    setAppTitle("FiestaBoard Control");
    expect(document.title).toBe("Pages · FiestaBoard");
  });

  it("goes back to the app title when the route that set one unmounts", () => {
    const view = render(<Route title="Pages · FiestaBoard" />);
    setAppTitle("FiestaBoard Control");
    view.unmount();
    expect(document.title).toBe("FiestaBoard Control");
  });
});
