/**
 * X-2 (FABLE-WALK-3): edits the hub draft already holds are not lost on leaving,
 * so the leave guard does not say "If you leave now, your changes are lost."
 * The page reopens with "Draft restored · Discard".
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";

import type { PageBuilderDraftState } from "@/components/page-builder";
import { PageEditorBridgeProvider } from "@/components/page-editor-bridge-context";
import { PageEditorShell } from "@/components/page-editor-shell";

const hub = vi.hoisted(() => ({ holds: true, board: "Kitchen" as string | undefined }));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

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
    useEffect(
      () => onDraftStateChange({ draftHoldsEdits: () => hub.holds, liveBoardMeta: hub.board }),
      [onDraftStateChange],
    );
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

async function leave() {
  const router = renderShell();
  await screen.findByText("ide");
  await act(async () => {});
  await act(async () => {
    void router.navigate("/elsewhere");
  });
  return router;
}

beforeEach(() => {
  toast.mockClear();
  toast.dismiss.mockClear();
  hub.board = "Kitchen";
});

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

// Review of #2679 M1: leaving with a draft is not silent.
it("says the edits were kept as a draft, by the page's saved name and its board", async () => {
  hub.holds = true;
  await leave();
  await screen.findByText("elsewhere");
  expect(toast).toHaveBeenCalledWith(
    "Edits to Loaded kept as a draft",
    expect.objectContaining({
      id: "draft-kept-p1",
      duration: 8000,
      description: "Kitchen keeps the saved version.",
      action: expect.objectContaining({ label: "Open" }),
    }),
  );
});

it("says the saved page is unchanged when no board shows or schedules it", async () => {
  hub.holds = true;
  hub.board = undefined;
  await leave();
  await screen.findByText("elsewhere");
  expect(toast).toHaveBeenCalledWith(
    "Edits to Loaded kept as a draft",
    expect.objectContaining({ description: "The saved page is unchanged." }),
  );
});

it("opens the page again from the kept-draft toast", async () => {
  hub.holds = true;
  const router = await leave();
  await screen.findByText("elsewhere");
  const { action } = toast.mock.lastCall![1] as { action: { onClick: () => void } };
  await act(async () => action.onClick());
  expect(router.state.location.pathname).toBe("/pages/edit/p1");
});

it("raises no kept-draft toast when the guard asks instead", async () => {
  hub.holds = false;
  await leave();
  await screen.findByRole("alertdialog");
  expect(toast).not.toHaveBeenCalled();
});

// Z-6 (FABLE-WALK-5): "Edits to … kept as a draft · Open" followed the reader into
// the page it offered to open. Opening the page, by the toast or any other way, ends it.
it("takes the kept-draft toast down when the page it names opens", async () => {
  renderShell();
  await screen.findByText("ide");
  expect(toast.dismiss).toHaveBeenCalledWith("draft-kept-p1");
});
