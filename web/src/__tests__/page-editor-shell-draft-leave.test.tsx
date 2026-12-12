/**
 * X-2 (FABLE-WALK-3): edits the hub draft already holds are not lost on leaving,
 * so the leave guard does not say "If you leave now, your changes are lost."
 * The page reopens with "Draft restored · Discard".
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

import type { PageBuilderDraftState } from "@/components/page-builder";
import { PageEditorBridgeProvider } from "@/components/page-editor-bridge-context";
import { PageEditorShell } from "@/components/page-editor-shell";

const hub = vi.hoisted(() => ({ holds: true }));

vi.unmock("react-router");
vi.mock("@/components/page-builder", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    PageBuilder: forwardRef(function Builder(_props, ref) {
      useImperativeHandle(ref, () => ({
        hasUnsavedChanges: () => true,
        getCurrentPage: () => ({ name: "Loaded", template: ["EDITED"] }),
      }));
      return <p>builder</p>;
    }),
  };
});
// The IDE reports whether the hub draft holds the editor's edits.
vi.mock("@/components/ide/creator-ide", () => ({
  default: function Ide({ onDraftStateChange }: { onDraftStateChange: (state: PageBuilderDraftState) => void }) {
    useEffect(() => onDraftStateChange({ draftHoldsEdits: () => hub.holds }), [onDraftStateChange]);
    return <p>ide</p>;
  },
}));

function renderShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["page", "p1"], { id: "p1", name: "Loaded", template: ["HELLO"] });
  const router = createMemoryRouter(
    [
      { path: "/pages/x", element: <PageEditorShell pageId="p1" onClose={() => {}} onSave={() => {}} /> },
      { path: "*", element: <p>elsewhere</p> },
    ],
    { initialEntries: ["/pages/x"] },
  );
  render(
    <QueryClientProvider client={client}>
      <PageEditorBridgeProvider>
        <RouterProvider router={router} />
      </PageEditorBridgeProvider>
    </QueryClientProvider>,
  );
  return router;
}

it("leaves without a guard when the hub draft holds the edits", async () => {
  hub.holds = true;
  const router = renderShell();
  await screen.findByText("ide");
  // Let the IDE's report reach the shell before leaving.
  await act(async () => {});
  await act(async () => {
    void router.navigate("/elsewhere");
  });
  expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("still guards edits the hub draft doesn't hold", async () => {
  hub.holds = false;
  const router = renderShell();
  await screen.findByText("ide");
  // Let the IDE's report reach the shell before leaving.
  await act(async () => {});
  await act(async () => {
    void router.navigate("/elsewhere");
  });
  expect(await screen.findByRole("alertdialog")).toHaveTextContent("If you leave now, your changes are lost.");
});
