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
const media = vi.hoisted(() => ({ phone: false }));
vi.mock("@/hooks/use-media-query", () => ({ useMediaQuery: () => media.phone }));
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

// F7-4b (FABLE-WALK-7): a page never saved has no saved version for a display to keep
// showing, so the phone guard says the page itself is not saved and goes.
it("on a phone, says a never-saved page isn't saved, not that displays keep a saved version", async () => {
  media.phone = true;
  try {
    const router = renderNewPageShell();
    await screen.findByText("builder");
    await act(async () => {
      void router.navigate("/pages");
    });
    const guard = await screen.findByRole("alertdialog");
    expect(guard).toHaveTextContent("This page isn’t saved. If you leave now, it’s gone.");
    expect(guard).not.toHaveTextContent("saved version");
  } finally {
    media.phone = false;
  }
});
