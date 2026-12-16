import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { CollectionPreview } from "@/components/collection-preview";
import type { CollectionEvaluation, Page } from "@/lib/api";
import { api } from "@/lib/api";

import { server } from "./mocks/server";

const evaluation = {
  collection_id: "collection:c1",
  selection_mode: "time",
  page_id: "p1",
  at: "2026-01-01T07:02:00Z",
  rules: [],
  matched_rule: null,
} as CollectionEvaluation;
const pages = [{ id: "p1", name: "Morning", device_type: "flagship" }] as Page[];
function view(props: Partial<React.ComponentProps<typeof CollectionPreview>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CollectionPreview
        evaluation={evaluation}
        pages={pages}
        mode="time"
        dirty={false}
        loading={false}
        failed={false}
        {...props}
      />
    </QueryClientProvider>,
  );
}
describe("saved Collection preview", () => {
  it("evaluates saved state using the read-only legacy endpoint", async () => {
    let body;
    server.use(
      http.post("/api/collections/collection:c1/dry-run", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(evaluation);
      }),
    );
    expect(await api.evaluateCollection("collection:c1")).toEqual(evaluation);
    expect(body).toEqual({});
  });
  it("hides saved results while draft edits are present", () => {
    view({ dirty: true });
    expect(screen.getByText("Save your changes to evaluate this Collection.")).toBeInTheDocument();
    expect(screen.queryByText("Selected: Morning")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
  it("does not guess a page on failure", () => {
    view({ failed: true, evaluation: undefined });
    expect(screen.getByText("Collection evaluation is unavailable.")).toBeInTheDocument();
    expect(screen.queryByText(/Selected:/)).not.toBeInTheDocument();
  });
  it("shows an empty state for a missing selection", () => {
    view({ evaluation: { ...evaluation, page_id: null } });
    expect(screen.getByText("No page was selected.")).toBeInTheDocument();
  });
  it("labels a result as saved cached data rather than physical display state", async () => {
    server.use(http.post("/api/pages/p1/preview", () => HttpResponse.json({ message: "HELLO" })));
    view();
    expect(screen.getByText("Selected: Morning")).toBeInTheDocument();
    expect(screen.getByText(/Saved Collection · cached data/)).toBeInTheDocument();
  });
  // BB-B-12: the board sits in a phone-hero viewport that fits the card
  // (settling a board that overflows a little), not a fixed-size board
  // centred in it and clipped on both sides.
  it("fits the evaluated board to the card in every mode", async () => {
    server.use(http.post("/api/pages/p1/preview", () => HttpResponse.json({ message: "GROCERIES" })));
    for (const mode of ["time", "variable", "random"] as const) {
      const { container, unmount } = view({ mode });
      const viewport = container.querySelector('[data-testid="collection-preview-board"] [data-layout]');
      expect(viewport).toHaveAttribute("data-layout", "phone-hero");
      expect(viewport).toHaveAttribute("data-mode", "fit");
      // From md the board box is the hero's 373px, so a Flagship needs no scroll chrome.
      expect(container.querySelector('[data-testid="collection-preview-board"]')).toHaveClass("md:w-[373px]");
      expect(container.querySelector('[data-testid="collection-preview-board"]')).not.toHaveClass("lg:w-auto");
      unmount();
    }
  });
});

// Review 2026-12: at 5:23 PM a weekday 6–9 AM Collection said "Now in this
// Collection · Formula Board · showing until 5:24 PM" while Home showed a
// different Collection. The panel is a dry run of the saved Collection; it must
// say whether a display is actually running it.
describe("Collection preview says whether a display is running it", () => {
  const timeline = [
    { from: "2026-01-01T07:00:00Z", until: "2026-01-01T07:03:00Z", page_id: "p1" },
    { from: "2026-01-01T07:03:00Z", until: "2026-01-01T07:06:00Z", page_id: "p1" },
  ];
  const withTimeline = { ...evaluation, timeline };

  it("calls the result hypothetical when no display is running the Collection", () => {
    view({ evaluation: withTimeline, live: { kind: "inactive", displays: [] } });
    expect(screen.queryByText("Now in this Collection")).not.toBeInTheDocument();
    expect(screen.getByText("If it showed now")).toBeInTheDocument();
    expect(screen.getByText("Not on any display right now.")).toBeInTheDocument();
    expect(screen.getByText(/^Morning · would show until /)).toBeInTheDocument();
    expect(screen.queryByText(/showing until/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "If it showed now" })).toBeInTheDocument();
  });

  it("names the displays the Schedule is running it on, and claims no page the display did not report", () => {
    view({ evaluation: withTimeline, live: { kind: "live", displays: ["Kitchen", "Den"] } });
    expect(screen.getByText("Showing now on Kitchen, Den")).toBeInTheDocument();
    expect(screen.queryByText(/showing until/)).not.toBeInTheDocument();
    // The dry run's pick is not shown under a live heading.
    expect(screen.queryByText("Selected: Morning")).not.toBeInTheDocument();
    expect(screen.queryByTestId("collection-preview-board")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading display state…");
    expect(screen.queryByText("If it showed now")).not.toBeInTheDocument();
  });

  it("claims no page once the display's answer has expired (refresh pending)", () => {
    view({ evaluation: withTimeline, live: { kind: "live", displays: ["Kitchen"], stale: true } });
    expect(screen.getByText("Showing now on Kitchen")).toBeInTheDocument();
    expect(screen.queryByText(/Morning/)).not.toBeInTheDocument();
    expect(screen.queryByText(/until/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading display state…");
  });

  it("says when it is up because of Show now", () => {
    view({ evaluation: withTimeline, live: { kind: "override", displays: ["Kitchen"] } });
    expect(screen.getByText("Showing now on Kitchen · Show now")).toBeInTheDocument();
  });

  it("does not claim either way when display state is unavailable", () => {
    view({ evaluation: withTimeline, live: { kind: "unknown", displays: [] } });
    expect(screen.getByText("If it showed now")).toBeInTheDocument();
    expect(screen.getByText("Couldn't check which displays are showing it.")).toBeInTheDocument();
    expect(screen.queryByText(/showing until/)).not.toBeInTheDocument();
  });

  it("names Schedule and Show now displays on their own lines", () => {
    view({ evaluation: withTimeline, live: { kind: "live", displays: ["Kitchen"], overrideDisplays: ["Den"] } });
    expect(screen.getByText("Showing now on Kitchen")).toBeInTheDocument();
    expect(screen.getByText("Showing now on Den · Show now")).toBeInTheDocument();
  });

  it("says the display's own page and end, not the dry run's", () => {
    const pagesTwo = [...pages, { id: "p2", name: "Clock", device_type: "flagship" }] as Page[];
    view({
      pages: pagesTwo,
      evaluation: withTimeline,
      live: { kind: "live", displays: ["Kitchen"], current: { pageId: "p2", until: "2026-01-01T07:01:00Z" } },
    });
    expect(screen.getByText(/^Clock · showing until /)).toBeInTheDocument();
    expect(screen.queryByText(/^Morning · showing until/)).not.toBeInTheDocument();
  });

  it("claims no page or end while only Show now has it up (the dry run's pick is not what Show now shows)", () => {
    view({ evaluation: withTimeline, live: { kind: "override", displays: ["Kitchen"] } });
    expect(screen.getByText("Showing now on Kitchen · Show now")).toBeInTheDocument();
    expect(screen.queryByText(/showing until/)).not.toBeInTheDocument();
    expect(screen.queryByText(/would show until/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Morning/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("collection-preview-board")).not.toBeInTheDocument();
  });

  it("titles a Test at a time result as that, not as now", () => {
    view({ historical: true, live: { kind: "live", displays: ["Kitchen"] } });
    expect(screen.queryByText("Now in this Collection")).not.toBeInTheDocument();
    expect(screen.queryByText(/Showing now on/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Test at a time…").length).toBeGreaterThan(0);
  });
});
