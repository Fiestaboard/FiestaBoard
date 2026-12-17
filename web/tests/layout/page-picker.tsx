import "../../app/globals.css";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { PageGridSelector } from "@/components/page-grid-selector";
import { queryKeys } from "@/hooks/use-board";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
queryClient.setQueryData(queryKeys.pages, {
  total: 1,
  pages: [
    {
      id: "panel-page",
      name: "Panel page",
      type: "template",
      device_type: "note_array",
      notes_wide: 4,
      notes_tall: 1,
      updated_at: "2026-12-01T00:00:00Z",
    },
  ],
});
queryClient.setQueryData(queryKeys.collections, { collections: [] });
queryClient.setQueryData(queryKeys.boardSettings, { boards: [] });
queryClient.setQueryData(["all-settings"], {});
localStorage.setItem(
  "fiestaboard_previews_batch",
  JSON.stringify({
    "panel-page": {
      preview: { page_id: "panel-page", message: "HELLO" },
      pageUpdatedAt: "2026-12-01T00:00:00Z",
      cachedAt: Date.now(),
    },
  }),
);

function PagePickerFixture() {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <QueryClientProvider client={queryClient}>
      <ConfigOverridesProvider>
        <PageGridSelector activePageId={selected} onSelectPage={setSelected} showCollections={false} />
      </ConfigOverridesProvider>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(<PagePickerFixture />);
