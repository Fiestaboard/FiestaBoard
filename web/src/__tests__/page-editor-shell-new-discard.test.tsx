/**
 * FABLE-WALK-4 Y-3: on a page never saved, the leave guard's "Discard changes"
 * discards: the text the editor kept in this browser goes too, so the next
 * New Page starts empty.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";

import { PageEditorBridgeProvider } from "@/components/page-editor-bridge-context";
import { PageEditorShell } from "@/components/page-editor-shell";

const builder = vi.hoisted(() => ({ discardLocalDraft: vi.fn() }));
vi.unmock("react-router");
vi.mock("@/components/page-builder", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    PageBuilder: forwardRef(function Builder(_props, ref) {
      useImperativeHandle(ref, () => ({
        hasUnsavedChanges: () => true,
        getCurrentPage: () => ({ name: "", template: ["REMEMBER ME"] }),
        discardLocalDraft: builder.discardLocalDraft,
      }));
      return <p>builder</p>;
    }),
  };
});

function renderNewPageShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: "/pages/new", element: <PageEditorShell onClose={() => {}} onSave={() => {}} /> },
      { path: "*", element: <p>elsewhere</p> },
    ],
    { initialEntries: ["/pages/new"] },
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

it("drops the new page's kept text when Discard changes is chosen", async () => {
  const router = renderNewPageShell();
  await screen.findByText("builder");
  await act(async () => {
    void router.navigate("/pages");
  });
  const guard = await screen.findByRole("alertdialog");
  await userEvent.click(within(guard).getByRole("button", { name: /^Discard changes/ }));
  expect(await screen.findByText("elsewhere")).toBeInTheDocument();
  expect(builder.discardLocalDraft).toHaveBeenCalledTimes(1);
});
