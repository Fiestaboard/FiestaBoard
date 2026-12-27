// Misc domain: the batch display read and the generic-data test fetch.
// The eleven per-plugin helper endpoints (Bay Wheels, Muni, traffic,
// stocks, transit cache) were retired in v11 (#1915) and answer 410 Gone.

import { fetchApi } from "./core";
import type { ActionResponse } from "./shared";

export interface PreviewResponse {
  message: string;
  lines: string[];
  display_type: string;
  line_count: number;
  preview: boolean;
}

export interface DisplayRawBatchResponse {
  displays: Record<
    string,
    {
      data: Record<string, unknown>;
      available: boolean;
      error: string | null;
    }
  >;
  total: number;
  successful: number;
}

export const miscApi = {
  // Display endpoints. `getDisplayRaw` (GET /displays/{type}/raw) is gone:
  // the route was retired in v11 (410, #1911) and `pluginsApi.getPluginData`
  // reads the successor.
  getDisplaysRawBatch: (displayTypes: string[], enabledOnly?: boolean) =>
    fetchApi<DisplayRawBatchResponse>("/displays/raw/batch", {
      method: "POST",
      body: JSON.stringify({
        display_types: displayTypes,
        enabled_only: enabledOnly ?? true,
      }),
    }),
  // Generic Data helper
  genericDataTestFetch: (request: {
    url: string;
    format?: string;
    method?: string;
    headers?: { name: string; value: string }[];
    body?: string;
  }) =>
    fetchApi<{ ok: boolean; data: unknown }>("/generic-data/test-fetch", {
      method: "POST",
      body: JSON.stringify(request),
    }),
};
