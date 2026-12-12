/**
 * X-17 (FABLE-WALK-3): "Live" is the state chip's word for "on a board now".
 * History tags the version the published page holds, so it says Published.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { IdeHistory } from "@/components/ide/ide-history";
import type { CreatorIdeState } from "@/components/ide/use-creator-ide";

import { server } from "./mocks/server";

const revision = {
  id: "r1",
  saved_at: "2026-11-20T07:16:00Z",
  origin: "edited",
  via: null,
  name: "Pizza",
  rows: 6,
  cols: 22,
  current: true,
};

describe("IdeHistory tags (X-17)", () => {
  it("tags the published version Published, not Live", async () => {
    server.use(
      http.get("/api/pages/:id/revisions/:rid", () =>
        HttpResponse.json({ ...revision, content: { template: [""], line_metadata: [] } }),
      ),
    );
    const ide = {
      revisions: [revision],
      draft: null,
      pageBoard: null,
      pageBoardId: null,
    } as unknown as CreatorIdeState;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <IdeHistory ide={ide} pageId="p1" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Published")).toBeInTheDocument();
    expect(screen.queryByText("Live")).toBeNull();
  });
});
