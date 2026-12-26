// B17: the section header's "Integration options" menu closes when the page
// navigates (another plugin, a tab, a plugin's own page) instead of staying
// open over a page its items no longer belong to.
import { DropdownMenuItem } from "@fiestaboard/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { PluginUpdatesMenu } from "@/components/plugin-updates-control";

const where = vi.hoisted(() => ({ pathname: "/integrations", search: "" }));
vi.mock("@/hooks/use-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/use-router")>()),
  usePathname: () => where.pathname,
  useSearchParams: () => new URLSearchParams(where.search),
}));

it("closes the menu when the location changes", async () => {
  const client = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={client}>
      <PluginUpdatesMenu paneItems={() => <DropdownMenuItem>README</DropdownMenuItem>} />
    </QueryClientProvider>
  );
  const view = render(tree());
  await userEvent.setup().click(screen.getByRole("button", { name: "Integration options" }));
  expect(await screen.findByRole("menu")).toBeInTheDocument();
  where.pathname = "/integrations/countdown";
  where.search = "?from=installed&tab=readme";
  view.rerender(tree());
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
});
