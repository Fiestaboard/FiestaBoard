import { http, HttpResponse } from "msw";

import type {
  ConfigSummary,
  CurrentDisplayResponse,
  DisplayRawBatchResponse,
  DisplaySettings,
  GeneralConfig,
  OutputSettings,
  OutputSummary,
  Page,
  PageCreate,
  PagesResponse,
  PluginDetailResponse,
  PluginSettings,
  PreviewResponse,
  SetTemporaryOverrideRequest,
  SilenceStatus,
  StatusResponse,
  TemplateRenderResponse,
  TemplateVariables,
  TransitionSettings,
} from "@/lib/api";

import firstPartyOutputs from "./first-party-outputs.json";

const API_BASE = "/api";

/**
 * `GET /outputs` with only the first-party outputs installed: a copy of what
 * the seeded Vestaboard and FiestaPanel serve (`tests/golden/outputs/
 * first_party_presentation.json`, kept in step by
 * `tests/test_vestaboard_settings_screen.py`) — so the web suite renders the
 * Vestaboard's real settings screen.
 */
export const mockOutputs = firstPartyOutputs as unknown as OutputSummary[];

// Type-safe mock data
export const mockStatus: StatusResponse = {
  running: true,
  initialized: true,
  config_summary: {
    weather_enabled: true,
    home_assistant_enabled: false,
    guest_wifi_enabled: false,
    star_trek_quotes_enabled: true,
    rotation_enabled: true,
  },
};

export const mockPreview: PreviewResponse = {
  message: "START WHERE YOU ARE\nUSE WHAT YOU HAVE\nDO WHAT YOU CAN\n-ARTHUR ASHE",
  lines: ["START WHERE YOU ARE", "USE WHAT YOU HAVE", "DO WHAT YOU CAN", "-ARTHUR ASHE"],
  display_type: "star_trek",
  line_count: 4,
  preview: true,
};

export const mockConfig: ConfigSummary = {
  weather_enabled: true,
  home_assistant_enabled: false,
  guest_wifi_enabled: false,
  star_trek_quotes_enabled: true,
  rotation_enabled: true,
};

export const mockPluginSettings: PluginSettings = {
  auto_update: true,
  transition_plugins_enabled: false,
};

export const mockTransitionSettings: TransitionSettings = {
  strategy: "column",
  step_interval_ms: 500,
  step_size: 2,
  available_strategies: ["column", "reverse-column", "edges-to-center", "row", "diagonal", "random"],
};

// Web UI motion preferences. `board_flap_speed` is the on-screen split-flap
// cadence — deliberately not the same thing as mockTransitionSettings'
// `step_interval_ms`, which paces the physical unit.
export const mockDisplaySettings: DisplaySettings = {
  reduce_motion: false,
  board_animations: "on",
  site_animations: "on",
  board_flap_speed: "standard",
};

export const mockOutputSettings: OutputSettings = {
  target: "board",
  effective_target: "board",
  available_targets: ["ui", "board", "both"],
};

export const mockPage: Page = {
  id: "page-1",
  name: "Weather Page",
  type: "single",
  device_type: "flagship",
  display_type: "weather",
  duration_seconds: 300,
  created_at: "2024-01-01T00:00:00Z",
};

export const mockCompositePage: Page = {
  id: "page-2",
  name: "Composite Page",
  type: "composite",
  device_type: "flagship",
  rows: [
    { source: "weather", row_index: 0, target_row: 0 },
    { source: "datetime", row_index: 1, target_row: 1 },
  ],
  duration_seconds: 300,
  created_at: "2024-01-01T00:00:00Z",
};

export const mockPages: PagesResponse = {
  pages: [mockPage, { ...mockCompositePage, id: "page-2", name: "Custom Template", type: "template" }],
  total: 2,
};

export const mockCurrentDisplay: CurrentDisplayResponse = {
  page_id: "page-1",
  page_name: "Weather Page",
  page_type: "single",
  device_type: "flagship",
  notes_wide: 1,
  notes_tall: 1,
  grid_rows: null,
  grid_cols: null,
  template: ["72°F Sunny", "Humidity 45%", "", "", "", ""],
  line_metadata: null,
};

export const mockTemplateVariables: TemplateVariables = {
  variables: {
    weather: [
      "temperature",
      "condition",
      "location",
      "humidity",
      "wind_speed",
      "feels_like",
      "uv_index",
      "pressure",
      "visibility",
      "dew_point",
      "cloud_cover",
    ],
    datetime: ["time", "date", "day"],
  },
  max_lengths: {
    "weather.temperature": 3,
    "weather.condition": 12,
    "weather.location": 15,
    "datetime.time": 5,
    "datetime.date": 10,
    "datetime.day": 2,
  },
  variable_metadata: {
    weather: {
      temperature: {
        description: "Current temperature in configured units",
        type: "number",
        group: "current",
        preview: "72",
      },
      condition: { description: "Current weather condition text", type: "string", group: "current", preview: "Sunny" },
      location: { description: "Configured location name", type: "string", group: "current", preview: "San Francisco" },
      humidity: { description: "Relative humidity percentage", type: "number", group: "current" },
      wind_speed: { description: "Wind speed in mph", type: "number", group: "current" },
      feels_like: { description: "Feels-like temperature", type: "number", group: "current" },
      uv_index: { description: "UV index value", type: "number", group: "current" },
      pressure: { description: "Atmospheric pressure", type: "number", group: "current" },
      visibility: { description: "Visibility in miles", type: "number", group: "current" },
      dew_point: { description: "Dew point temperature", type: "number", group: "current" },
      cloud_cover: { description: "Cloud cover percentage", type: "number", group: "current" },
    },
    datetime: {
      time: { description: "Current time (HH:MM)", group: "time", preview: "14:30" },
      date: { description: "Full date (YYYY-MM-DD)", group: "date", preview: "2025-03-21" },
      day: { description: "Day of month", group: "date", preview: "21" },
    },
  },
  variable_groups: {
    weather: {
      current: { label: "Current Conditions" },
    },
    datetime: {
      time: { label: "Time" },
      date: { label: "Date" },
    },
  },
  colors: { red: 63, orange: 64, yellow: 65, green: 66, blue: 67, violet: 68, white: 69, black: 70 },
  symbols: ["sun", "cloud", "rain", "star", "heart"],
  filters: ["pad:N", "truncate:N", "wrap"],
  formatting: {
    fill_space: {
      syntax: "{{fill_space}}",
      description: "Expands to fill remaining space on the line. Use multiple for multi-column layouts.",
    },
  },
  syntax_examples: {
    variable: "{{weather.temperature}}",
    variable_with_filter: "{{weather.temperature|pad:3}}",
    color_inline: "{{red}}Warning{{/}}",
    color_code: "{{63}}",
    symbol: "{sun}",
    fill_space: "Left{{fill_space}}Right",
  },
};

// The shape GET /cache-status actually serves (src/debug/models.py CacheStatus).
// It previously invented cached/last_message_hash/cache_hits fields the API has
// never returned.
export const mockCacheStatus = {
  has_cached_text: true,
  has_cached_characters: true,
  skip_unchanged_enabled: true,
  cached_text_preview: "HELLO WORLD",
};

// General config mock
export const mockGeneralConfig: GeneralConfig = {
  timezone: "America/Los_Angeles",
  refresh_interval_seconds: 300,
  output_target: "board",
};

// Silence status mock
export const mockSilenceStatus: SilenceStatus = {
  enabled: false,
  active: false,
  start_time_utc: "04:00+00:00", // 8PM PST
  end_time_utc: "15:00+00:00", // 7AM PST
  current_time_utc: "2025-12-26T18:30:00+00:00",
  next_change_utc: "2025-12-27T04:00:00+00:00",
};

// Plugin config mock for silence_schedule
export const mockSilenceSchedulePlugin: PluginDetailResponse = {
  id: "silence_schedule",
  name: "Silence Schedule",
  version: "1.0.0",
  description: "Configure quiet hours when the board won't update",
  author: "FiestaBoard",
  icon: "moon",
  category: "utility",
  plugin_type: "data",
  enabled: true,
  config: {
    enabled: false,
    start_time: "04:00+00:00",
    end_time: "15:00+00:00",
  },
  env_overridden_keys: [],
  settings_schema: {
    type: "object",
    properties: {
      enabled: { type: "boolean" },
      start_time: { type: "string" },
      end_time: { type: "string" },
    },
  },
  variables: {},
  max_lengths: {},
  env_vars: [],
  documentation: "",
  has_demo: false,
  demo_page_id: null,
  instance_label: null,
  base_plugin_id: "silence_schedule",
  instances: [],
};

// Store for tracking request bodies in tests
export const requestStore: {
  lastPageCreate?: PageCreate;
  lastOutputUpdate?: { target: string };
  lastLiveRender?: { template: string | string[]; board_id?: string };
  lastTemporaryOverride?: SetTemporaryOverrideRequest;
  liveRenderCallCount: number;
} = {
  liveRenderCallCount: 0,
};

// Shared "nothing is overriding the board" payload, mirroring
// TemporaryOverrideStatus in @/lib/api.
const inactiveTemporaryOverride = {
  active: false,
  page_id: null,
  expires_at: null,
  remaining_seconds: null,
  revert_mode: null,
  revert_page_id: null,
  template: null,
  line_metadata: null,
  device_type: null,
  notes_wide: null,
  notes_tall: null,
};

// Handlers with request validation
/** The `PluginDetail` body `GET`/`PATCH /v1/plugins/{id}` both answer with. */
function pluginDetailFor(pluginId: string) {
  if (pluginId === "silence_schedule") {
    return mockSilenceSchedulePlugin;
  }
  return {
    id: pluginId,
    name: pluginId,
    version: "1.0.0",
    description: "",
    author: "Unknown",
    icon: "puzzle",
    category: "utility",
    plugin_type: "data",
    enabled: false,
    config: {},
    env_overridden_keys: [],
    settings_schema: {},
    variables: {},
    max_lengths: {},
    env_vars: [],
    documentation: "",
    has_demo: false,
    demo_page_id: null,
    instance_label: null,
    base_plugin_id: pluginId,
    instances: [],
  };
}

export const handlers = [
  // Core status endpoints
  http.get(`${API_BASE}/v1/status`, () => {
    return HttpResponse.json(mockStatus);
  }),

  // Plugin settings: auto-update and the transition / output plugin flags
  // (/settings/beta until settings v6). Both flags default off; tests
  // exercising them override via server.use().
  http.get(`${API_BASE}/settings/plugins`, () => {
    return HttpResponse.json(mockPluginSettings);
  }),

  http.put(`${API_BASE}/settings/plugins`, async ({ request }) => {
    const body = (await request.json()) as Partial<PluginSettings>;
    return HttpResponse.json({ ...mockPluginSettings, ...body });
  }),

  http.get(`${API_BASE}/preview`, () => {
    return HttpResponse.json(mockPreview);
  }),

  http.get(`${API_BASE}/config`, () => {
    return HttpResponse.json(mockConfig);
  }),

  http.post(`${API_BASE}/start`, () => {
    return HttpResponse.json({ running: true, changed: true, message: "Service started successfully" });
  }),

  http.post(`${API_BASE}/stop`, () => {
    return HttpResponse.json({ running: false, changed: true, message: "Service stopped successfully" });
  }),

  http.post(`${API_BASE}/publish-preview`, () => {
    return HttpResponse.json({
      status: "success",
      message: "Preview published to board successfully",
    });
  }),

  // Display endpoints
  http.post(`${API_BASE}/displays/raw/batch`, async ({ request }) => {
    const body = (await request.json()) as { display_types?: string[] };
    const displayTypes = body.display_types || [];
    const displays: DisplayRawBatchResponse["displays"] = {};

    displayTypes.forEach((type: string) => {
      displays[type] = {
        data: {},
        available: true,
        error: null,
      };
    });

    return HttpResponse.json({ displays });
  }),

  // Settings endpoints
  http.get(`${API_BASE}/settings/output`, () => {
    return HttpResponse.json(mockOutputSettings);
  }),

  http.put(`${API_BASE}/settings/output`, async ({ request }) => {
    const body = (await request.json()) as { target: string };
    requestStore.lastOutputUpdate = body;
    return HttpResponse.json({ target: body.target });
  }),

  // Active page settings
  http.get(`${API_BASE}/settings/active-page`, () => {
    return HttpResponse.json({
      page_id: "page-1",
      resolved_page_id: "page-1",
      resolved_next_check_seconds: null,
      board_id: null,
    });
  }),

  http.put(`${API_BASE}/settings/active-page`, async ({ request }) => {
    const body = (await request.json()) as { page_id: string | null };
    return HttpResponse.json({
      page_id: body.page_id,
      sent_to_board: true,
      paused: false,
      board_id: null,
      error: null,
      warnings: [],
    });
  }),

  // Pages endpoints
  http.get(`${API_BASE}/v1/pages`, () => {
    return HttpResponse.json(mockPages);
  }),

  http.get(`${API_BASE}/pages/current-display`, () => {
    return HttpResponse.json(mockCurrentDisplay);
  }),

  http.get(`${API_BASE}/board/current-message`, () => {
    return HttpResponse.json({
      characters: [],
      message: "",
      rows: 6,
      cols: 22,
      expected_characters: null,
      cached_at: null,
      api_mode: "local",
    });
  }),

  // Forget the board's remembered external frame (issue #1945): 204, no body.
  http.delete(`${API_BASE}/board/external-frame`, () => new HttpResponse(null, { status: 204 })),

  http.get(`${API_BASE}/v1/pages/:id`, ({ params }) => {
    const { id } = params;
    if (id === "page-1") {
      return HttpResponse.json(mockPage);
    }
    if (id === "page-2") {
      return HttpResponse.json(mockCompositePage);
    }
    return HttpResponse.json(mockPage);
  }),

  http.post(`${API_BASE}/v1/pages`, async ({ request }) => {
    const body = (await request.json()) as PageCreate;
    requestStore.lastPageCreate = body;

    const newPage: Page = {
      id: "new-page-" + Date.now(),
      name: body.name,
      type: body.type,
      device_type: body.device_type || "flagship",
      display_type: body.display_type,
      rows: body.rows,
      template: body.template,
      duration_seconds: body.duration_seconds ?? 300,
      created_at: new Date().toISOString(),
    };
    // 201 + the bare page since the Phase 2 conventions pass.
    return HttpResponse.json(newPage, { status: 201 });
  }),

  http.put(`${API_BASE}/v1/pages/:id`, async ({ request, params }) => {
    const body = (await request.json()) as Partial<Page>;
    const { id } = params;
    const updatedPage: Page = {
      ...mockPage,
      id: String(id),
      ...body,
      updated_at: new Date().toISOString(),
    };
    return HttpResponse.json({ page: updatedPage, incompatible_references: [] });
  }),

  http.delete(`${API_BASE}/v1/pages/:id`, ({ params }) => {
    return HttpResponse.json({
      id: params.id,
      message: "Page deleted",
      default_page_created: false,
      new_page_id: null,
      active_page_updated: false,
      new_active_page_id: null,
    });
  }),

  http.post(`${API_BASE}/pages/:id/preview`, ({ params }) => {
    const { id } = params;
    return HttpResponse.json({
      page_id: id,
      message: "Preview content",
      lines: ["Preview content"],
      display_type: "single",
      raw: {},
    });
  }),

  http.post(`${API_BASE}/pages/preview/batch`, async ({ request }) => {
    const body = (await request.json()) as { page_ids: string[] };
    const previews: Record<string, object> = {};
    for (const pid of body.page_ids || []) {
      previews[pid] = {
        page_id: pid,
        message: "Preview content",
        lines: ["Preview content"],
        display_type: "single",
        raw: {},
        available: true,
      };
    }
    return HttpResponse.json({
      previews,
      total: body.page_ids?.length || 0,
      successful: body.page_ids?.length || 0,
    });
  }),

  http.get(`${API_BASE}/staff-picks`, () => {
    return HttpResponse.json([
      {
        id: "weather-dashboard",
        name: "Weather Dashboard",
        description: "Full weather breakdown.",
        device_type: "flagship",
        tags: ["weather"],
        image: "/staff-picks/weather-dashboard.png",
        required_plugins: [
          { id: "weather", name: "Weather" },
          { id: "date_time", name: "Date & Time" },
        ],
      },
      {
        id: "pixel-phoenix",
        name: "Pixel Phoenix",
        description: "Generative AI pixel art.",
        device_type: "flagship",
        tags: ["art"],
        image: "/staff-picks/gen-ai-art.png",
        required_plugins: [{ id: "generative_ai_art", name: "Generative AI Art" }],
      },
      {
        id: "word-of-the-day",
        name: "Word of the Day",
        description: "Daily vocabulary word.",
        device_type: "flagship",
        tags: ["education"],
        image: "/staff-picks/word-of-the-day.png",
        required_plugins: [{ id: "word_of_day", name: "Word of the Day" }],
      },
    ]);
  }),

  http.get(`${API_BASE}/staff-picks/:pickId/share`, ({ params }) => {
    const envelope = {
      v: 1,
      page: {
        name: "Weather Dashboard",
        type: "template",
        device_type: "flagship",
        template: ["Hello", "", "", "", "", ""],
        duration_seconds: 300,
      },
    };
    const share_string = btoa(JSON.stringify(envelope)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    return HttpResponse.json({ share_string, pick_id: params.pickId });
  }),

  http.get(`${API_BASE}/pages/:id/share`, ({ params }) => {
    const { id } = params;
    // Minimal valid share string for a template page (v1 envelope, base64url-encoded)
    const envelope = {
      v: 1,
      page: {
        name: "Shared Page",
        type: "template",
        device_type: "flagship",
        template: ["Hello", "", "", "", "", ""],
        duration_seconds: 300,
      },
    };
    const share_string = btoa(JSON.stringify(envelope)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
    return HttpResponse.json({ share_string, page_id: id });
  }),

  http.post(`${API_BASE}/pages/import`, async ({ request }) => {
    const body = (await request.json()) as { share_string: string };
    if (!body.share_string || body.share_string === "invalid") {
      return HttpResponse.json({ detail: "Invalid share string — could not decode." }, { status: 422 });
    }
    const newPage: Page = {
      id: "imported-page-1",
      name: "Shared Page",
      type: "template",
      device_type: "flagship",
      template: ["Hello", "", "", "", "", ""],
      duration_seconds: 300,
      created_at: new Date().toISOString(),
    };
    return HttpResponse.json(newPage, { status: 201 });
  }),

  http.post(`${API_BASE}/pages/import/preview`, async ({ request }) => {
    const body = (await request.json()) as { share_string: string };
    if (!body.share_string || body.share_string === "invalid") {
      return HttpResponse.json({ detail: "Invalid share string — could not decode." }, { status: 422 });
    }
    return HttpResponse.json({
      name: "Shared Page",
      type: "template",
      device_type: "flagship",
      template: ["Hello", "", "", "", "", ""],
      duration_seconds: 300,
    });
  }),

  // Template endpoints
  http.get(`${API_BASE}/v1/variables`, () => {
    return HttpResponse.json(mockTemplateVariables);
  }),

  http.post(`${API_BASE}/templates/validate`, async () => {
    return HttpResponse.json({
      valid: true,
      errors: [],
    });
  }),

  http.post(`${API_BASE}/templates/render`, async ({ request }) => {
    const body = (await request.json()) as { template: string | string[] };
    const template = Array.isArray(body.template) ? body.template.join("\n") : body.template;
    const response: TemplateRenderResponse = {
      rendered: template || "Rendered template",
      lines: template ? template.split("\n") : ["Rendered template"],
      line_count: template ? template.split("\n").length : 1,
    };
    return HttpResponse.json(response);
  }),

  http.post(`${API_BASE}/templates/render/live`, async ({ request }) => {
    const body = (await request.json()) as { template: string | string[]; board_id?: string };
    requestStore.lastLiveRender = body;
    requestStore.liveRenderCallCount++;
    const template = Array.isArray(body.template) ? body.template.join("\n") : body.template;
    return HttpResponse.json({
      rendered: template || "",
      lines: template ? template.split("\n") : [""],
      line_count: template ? template.split("\n").length : 1,
      sent_to_board: true,
      paused: false,
      silenced: false,
      board_id: body.board_id || "default",
    });
  }),

  // Cache endpoints
  http.get(`${API_BASE}/cache-status`, () => {
    return HttpResponse.json(mockCacheStatus);
  }),

  http.post(`${API_BASE}/clear-cache`, () => {
    return HttpResponse.json({ message: "Cache cleared" });
  }),

  http.post(`${API_BASE}/force-refresh`, () => {
    return HttpResponse.json({ message: "Display force-refreshed", sent: true });
  }),

  // General config endpoints
  http.get(`${API_BASE}/config/general`, () => {
    return HttpResponse.json(mockGeneralConfig);
  }),

  http.put(`${API_BASE}/config/general`, async ({ request }) => {
    const body = (await request.json()) as Partial<GeneralConfig>;
    const updatedConfig = {
      ...mockGeneralConfig,
      ...body,
    };
    return HttpResponse.json({
      status: "success",
      general: updatedConfig,
    });
  }),

  // Plugin config endpoints
  http.get(`${API_BASE}/v1/plugins/:pluginId`, ({ params }) => {
    return HttpResponse.json(pluginDetailFor(String(params.pluginId)));
  }),

  // `GET /v1/plugins/{id}/data` replaced GET /displays/{type}/raw (#1911).
  http.get(`${API_BASE}/v1/plugins/:pluginId/data`, ({ params }) => {
    const pluginId = String(params.pluginId);
    const data = pluginId === "weather" ? { temperature: 72, condition: "Sunny", humidity: 45 } : {};
    return HttpResponse.json({
      plugin_id: pluginId,
      available: true,
      data,
      lines: [],
      text: "",
      error: null,
    });
  }),

  // `PATCH /v1/plugins/{id}` replaced PUT /plugins/{id}/config, POST
  // .../enable and POST .../disable, and answers with the plugin's detail
  // instead of `{plugin_id, config}` / `{plugin_id, enabled}`.
  http.patch(`${API_BASE}/v1/plugins/:pluginId`, async ({ request, params }) => {
    const body = (await request.json()) as { config?: Record<string, unknown>; enabled?: boolean };
    const detail = pluginDetailFor(String(params.pluginId));
    return HttpResponse.json({
      ...detail,
      ...(body.config !== undefined && { config: body.config }),
      ...(body.enabled !== undefined && { enabled: body.enabled }),
    });
  }),

  http.get(`${API_BASE}/plugins/:pluginId/manifest`, ({ params }) => {
    const { pluginId } = params;
    if (pluginId === "weather") {
      return HttpResponse.json({
        id: "weather",
        name: "Weather",
        version: "1.0.0",
        icon: "cloud",
        category: "weather",
        description: "Weather conditions and forecasts",
        author: "FiestaBoard",
        settings_schema: {},
        max_lengths: {},
        variables: {
          groups: { current: { label: "Current Conditions" } },
          simple: {
            temperature: { description: "Current temperature", type: "number", group: "current", max_length: 3 },
            condition: { description: "Weather condition text", type: "string", group: "current" },
            location: { description: "Location name", type: "string", group: "current" },
            humidity: { description: "Humidity percentage", type: "number", group: "current" },
            wind_speed: { description: "Wind speed", type: "number", group: "current" },
            feels_like: { description: "Feels-like temp", type: "number", group: "current" },
            uv_index: { description: "UV index", type: "number", group: "current" },
            pressure: { description: "Pressure", type: "number", group: "current" },
            visibility: { description: "Visibility", type: "number", group: "current" },
            dew_point: { description: "Dew point", type: "number", group: "current" },
            cloud_cover: { description: "Cloud cover", type: "number", group: "current" },
          },
        },
      });
    }
    return HttpResponse.json({
      id: String(pluginId),
      name: String(pluginId),
      version: "1.0.0",
      icon: "puzzle",
      settings_schema: {},
      max_lengths: {},
      variables: { simple: [] },
    });
  }),

  // Plugin instance endpoints
  http.get(`${API_BASE}/plugins/:pluginId/instances`, ({ params }) => {
    const { pluginId } = params;
    return HttpResponse.json({
      plugin_id: pluginId,
      instances: [],
      total: 0,
    });
  }),

  http.post(`${API_BASE}/plugins/:pluginId/instances`, async ({ request, params }) => {
    const { pluginId } = params;
    const body = (await request.json()) as { label: string };
    const instanceKey = `${pluginId}:${body.label}`;
    return HttpResponse.json(
      {
        plugin_id: pluginId,
        instance_label: body.label,
        instance_key: instanceKey,
      },
      { status: 201 },
    );
  }),

  http.delete(`${API_BASE}/plugins/:pluginId/instances/:instanceLabel`, ({ params }) => {
    const { pluginId, instanceLabel } = params;
    const instanceKey = `${pluginId}:${instanceLabel}`;
    return HttpResponse.json({
      plugin_id: pluginId,
      instance_label: instanceLabel,
      instance_key: instanceKey,
    });
  }),

  // Silence status endpoint. Echoes board_id back like the real endpoint
  // (issue #1788); the window itself is the install-wide one.
  http.get(`${API_BASE}/silence-status`, ({ request }) => {
    const boardId = new URL(request.url).searchParams.get("board_id");
    return HttpResponse.json({ ...mockSilenceStatus, board_id: boardId });
  }),

  // Silence schedule update endpoint (system feature, not a plugin)
  http.put(`${API_BASE}/settings/silence-schedule`, async ({ request }) => {
    const body = (await request.json()) as {
      enabled: boolean;
      start_time: string;
      end_time: string;
      board_id?: string;
    };
    return HttpResponse.json({
      config: body,
      board_id: body.board_id ?? null,
    });
  }),

  // Collection endpoints
  http.get(`${API_BASE}/v1/collections`, () => {
    return HttpResponse.json({
      collections: [],
      total: 0,
    });
  }),

  // Schedule endpoints (for active-page-display)
  http.get(`${API_BASE}/v1/schedules`, ({ request }) => {
    const url = new URL(request.url);
    const boardId = url.searchParams.get("board_id");
    return HttpResponse.json({
      schedules: [],
      total: 0,
      default_page_id: null,
      enabled: false,
      ...(boardId && { board_id: boardId }),
    });
  }),

  // H9a: the pages that hold a draft. The library asks once for its Draft chips (Z-3).
  http.get(`${API_BASE}/pages/drafts`, () => HttpResponse.json({ drafts: [] })),

  http.get(`${API_BASE}/schedules/active/page`, ({ request }) => {
    const url = new URL(request.url);
    return HttpResponse.json({
      page_id: "page-1",
      source: "manual",
      schedule_enabled: false,
      temporary_override: inactiveTemporaryOverride,
      ...(url.searchParams.get("board_id") && { board_id: url.searchParams.get("board_id") }),
    });
  }),

  // Temporary override (saved-page form and inline one-off form, issue #1787)
  http.get(`${API_BASE}/settings/temporary-override`, () => {
    return HttpResponse.json(inactiveTemporaryOverride);
  }),

  http.post(`${API_BASE}/settings/temporary-override`, async ({ request }) => {
    const body = (await request.json()) as SetTemporaryOverrideRequest;
    requestStore.lastTemporaryOverride = body;
    const durationMinutes = "duration_minutes" in body ? body.duration_minutes : undefined;
    const expiresAt = durationMinutes ? new Date(Date.now() + durationMinutes * 60_000).toISOString() : null;
    return HttpResponse.json({
      ...inactiveTemporaryOverride,
      active: true,
      page_id: "page_id" in body ? (body.page_id ?? null) : null,
      expires_at: expiresAt,
      remaining_seconds: durationMinutes ? durationMinutes * 60 : null,
      revert_mode: body.revert_mode ?? "schedule",
      template: "template" in body ? (body.template ?? null) : null,
      device_type: "device_type" in body ? (body.device_type ?? null) : null,
    });
  }),

  http.delete(`${API_BASE}/settings/temporary-override`, () => {
    return HttpResponse.json({ status: "cleared", revert_mode: "schedule" });
  }),

  // All settings endpoint (for general-settings)
  http.get(`${API_BASE}/settings/all`, () => {
    return HttpResponse.json({
      general: {
        timezone: "America/Los_Angeles",
        refresh_interval_seconds: 300,
        output_target: "board",
      },
      silence_schedule: {
        config: {
          enabled: false,
          start_time: "04:00+00:00",
          end_time: "15:00+00:00",
        },
      },
      polling: { interval_seconds: 300, board_read_interval_local: 30, board_read_interval_cloud: 180 },
      transitions: mockTransitionSettings,
      output: mockOutputSettings,
      plugins: mockPluginSettings,
      board: {
        board_type: "black",
        boards: [{ id: "default", name: "Flagship", device_type: "flagship", board_color: "black" }],
        devices: ["flagship"],
      },
      mqtt: {
        enabled: false,
        broker_host: "localhost",
        broker_port: 1883,
        username: "",
        password: "",
        external_url: "",
      },
      display: mockDisplaySettings,
      schedule: { defer_on_reenable: false },
      status: {
        running: true,
        config_summary: {},
      },
    });
  }),

  // Global schedule behavior (how the schedule on/off toggle behaves)
  http.get(`${API_BASE}/schedules/settings`, () => {
    return HttpResponse.json({ defer_on_reenable: false });
  }),

  http.put(`${API_BASE}/schedules/settings`, async ({ request }) => {
    const body = (await request.json()) as { defer_on_reenable: boolean };
    return HttpResponse.json({ status: "success", defer_on_reenable: body.defer_on_reenable });
  }),

  // Display settings (web UI motion preferences, incl. board flap speed)
  http.get(`${API_BASE}/settings/display`, () => {
    return HttpResponse.json(mockDisplaySettings);
  }),

  http.put(`${API_BASE}/settings/display`, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({ ...mockDisplaySettings, ...body });
  }),

  // MQTT settings endpoints
  http.get(`${API_BASE}/settings/mqtt`, () => {
    return HttpResponse.json({
      enabled: false,
      broker_host: "localhost",
      broker_port: 1883,
      username: "",
      password: "",
      external_url: "",
    });
  }),

  http.put(`${API_BASE}/settings/mqtt`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({
      enabled: false,
      broker_host: "localhost",
      broker_port: 1883,
      username: "",
      password: "",
      external_url: "",
      ...(body as Record<string, unknown>),
    });
  }),

  http.get(`${API_BASE}/mqtt/status`, () => {
    return HttpResponse.json({
      enabled: false,
      connected: false,
      running: false,
    });
  }),

  // AI provider settings endpoints (Gen AI feature). Default state:
  // disabled, no providers — used by tests that don't override it.
  http.get(`${API_BASE}/settings/ai`, () => {
    return HttpResponse.json({
      enabled: false,
      providers: [],
      default_provider_id: null,
    });
  }),

  http.put(`${API_BASE}/settings/ai`, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json({
      enabled: false,
      providers: [],
      default_provider_id: null,
      ...body,
    });
  }),

  // Saved FiestaBot conversations (#2022). Empty store, accepting writes,
  // so a component that autosaves or lists history renders without a
  // per-test handler; tests that care about the rows override these.
  http.get(`${API_BASE}/ai/conversations`, () => HttpResponse.json({ conversations: [], total: 0 })),
  http.put(`${API_BASE}/ai/conversations/:id`, async ({ params, request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    return HttpResponse.json(
      { id: params.id, title: "Chat", created_at: "", updated_at: "", ...body },
      { status: 201 },
    );
  }),
  http.delete(`${API_BASE}/ai/conversations`, () => HttpResponse.json({ deleted: 0 })),

  http.post(`${API_BASE}/settings/ai/test`, () => {
    return HttpResponse.json({
      ok: true,
      message: "Connected. Model replied: ok",
      model_used: "test-model",
    });
  }),

  http.post(`${API_BASE}/pages/ai/generate`, () => {
    return HttpResponse.json({
      page: {
        name: "AI Page",
        type: "template",
        device_type: "flagship",
        template: ["", "Hello", "", "", "", ""],
        line_metadata: Array.from({ length: 6 }, () => ({
          alignment: "center",
          wrap: false,
        })),
        duration_seconds: 60,
        // Present-as-null since the route declares AIGenerateResponse: the
        // PageCreate fields the generator did not set are serialized rather
        // than omitted.
        display_type: null,
        rows: null,
        transition_strategy: null,
        transition_interval_ms: null,
        transition_step_size: null,
        demo_plugin_id: null,
        notes_wide: null,
        notes_tall: null,
      },
      model_used: "test-model",
      provider_id: "p1",
      warnings: [],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  }),

  // Installed outputs (GET /outputs): the two built-ins, no plugins.
  http.get(`${API_BASE}/outputs`, () => HttpResponse.json(mockOutputs)),
  // Outputs the wizard can offer (GET /outputs/available): the installed built-ins only.
  http.get(`${API_BASE}/outputs/available`, () =>
    HttpResponse.json(
      mockOutputs.map(({ id, name, description, icon, builtin, beta_gated, available, output_api }) => ({
        id,
        name,
        description,
        icon,
        source: "installed",
        installed: true,
        builtin,
        beta_gated,
        available,
        needs_network: false,
        output_api,
      })),
    ),
  ),
  http.get(`${API_BASE}/outputs/catalog`, () =>
    HttpResponse.json({
      registry_status: "available",
      outputs: mockOutputs.map(({ id, name, description, icon, builtin, beta_gated, available, output_api }) => ({
        id,
        name,
        description,
        icon,
        source: "installed",
        installed: true,
        builtin,
        beta_gated,
        available,
        needs_network: false,
        output_api,
      })),
    }),
  ),

  // Setup wizard outcome
  http.get(`${API_BASE}/settings/wizard`, () => HttpResponse.json({ state: null })),
  http.put(`${API_BASE}/settings/wizard`, async ({ request }) => HttpResponse.json(await request.json())),

  // Config validation endpoint
  http.get(`${API_BASE}/config/validate`, () => {
    return HttpResponse.json({
      valid: true,
      is_first_run: false,
      errors: [],
      missing_fields: [],
    });
  }),

  // Version endpoint
  http.get(`${API_BASE}/version`, () => {
    return HttpResponse.json({
      package_version: "2.0.1",
      running_version: "2.0.1",
      build_version: "dev",
      is_dev: true,
    });
  }),

  // System management endpoints
  http.get(`${API_BASE}/system/update-check`, () => {
    return HttpResponse.json({
      current_version: "2.0.1",
      latest_version: "2.0.1",
      update_available: false,
      package_url: "https://github.com/Fiestaboard/FiestaBoard/releases/latest",
      error: null,
      is_production: false,
    });
  }),

  http.get(`${API_BASE}/system/channel`, () => {
    return HttpResponse.json({
      channel: "stable",
      available_channels: ["beta", "stable"],
      can_switch: true,
      reason: null,
    });
  }),

  http.get(`${API_BASE}/system/update/status`, () => {
    return HttpResponse.json({
      updater_available: false,
      auto_update_enabled: false,
      auto_update_interval: "weekly",
      managed_externally: false,
      profile: null,
      sidecar_url: null,
      last_check: null,
      last_update: null,
      last_update_status: null,
      last_update_action: null,
      last_update_error: null,
      snapshots: [],
    });
  }),

  http.post(`${API_BASE}/system/update/auto`, () => {
    return HttpResponse.json({ enabled: false, interval: "weekly" });
  }),

  http.post(`${API_BASE}/system/restart`, () => {
    return HttpResponse.json({ status: "queued", action: "restart" }, { status: 200 });
  }),

  http.post(`${API_BASE}/system/shutdown`, () => {
    return HttpResponse.json({ status: "queued", action: "shutdown" }, { status: 200 });
  }),

  // Polling settings endpoints
  http.get(`${API_BASE}/settings/polling`, () => {
    return HttpResponse.json({
      interval_seconds: 300,
      board_read_interval_local: 30,
      board_read_interval_cloud: 180,
    });
  }),

  http.put(`${API_BASE}/settings/polling`, async ({ request }) => {
    const body = (await request.json()) as { interval_seconds: number };
    return HttpResponse.json({
      interval_seconds: body.interval_seconds,
      board_read_interval_local: 30,
      board_read_interval_cloud: 180,
      requires_restart: false,
    });
  }),

  // `GET /v1/boards/{board}` (slice 2.2 reads H2's next change from it) and
  // the active plugin trigger. Defaults: nothing changes soon, no trigger.
  http.get(`${API_BASE}/v1/boards/:board`, ({ params }) => {
    return HttpResponse.json({
      id: String(params.board),
      name: "Flagship",
      device_type: "flagship",
      rows: 6,
      cols: 22,
      is_primary: true,
      paused: false,
      schedule_enabled: false,
      auto_restore: true,
      output: "vestaboard",
      characters: null,
      text: null,
      read_at: null,
      active_page_id: "page-1",
      scheduled_page_id: null,
      resolved_page_id: "page-1",
      source: "manual",
      default_page_id: null,
      override_expires_at: null,
      override_started_at: null,
      next_change_at: null,
      next_change_reason: null,
      next_page_id: null,
    });
  }),
  http.get(`${API_BASE}/triggers/active`, () => HttpResponse.json({ trigger: null })),
  http.get(`${API_BASE}/plugins`, () =>
    HttpResponse.json({ plugins: [], plugin_system_enabled: true, total: 0, enabled_count: 0 }),
  ),
  // Home nudges one display after an override (2.2 S1): the per-board pass.
  http.post(`${API_BASE}/v1/boards/:board/restore`, ({ params }) =>
    HttpResponse.json({
      board_id: String(params.board),
      page_id: null,
      sent: true,
      reason: null,
      device_observed: false,
    }),
  ),

  http.post(`${API_BASE}/config/board/existing`, () => HttpResponse.json({ existing: [] })),

  // Board settings endpoints
  // `PATCH /v1/boards/{board}` — where pausing, schedule mode and the
  // schedule's fallback page moved (was POST /settings/board/{id}/pause,
  // PUT /schedules/enabled, PUT /schedules/default-page). `primary` is the
  // alias for "the board an id-less internal call meant".
  http.patch(`${API_BASE}/v1/boards/:board`, async ({ request, params }) => {
    const body = (await request.json()) as {
      paused?: boolean;
      schedule_enabled?: boolean;
      default_page_id?: string | null;
      name?: string;
      auto_restore?: boolean;
    };
    return HttpResponse.json({
      id: String(params.board),
      name: body.name ?? String(params.board),
      device_type: "flagship",
      rows: 6,
      cols: 22,
      is_primary: true,
      paused: body.paused ?? false,
      schedule_enabled: body.schedule_enabled ?? false,
      auto_restore: body.auto_restore ?? true,
      characters: null,
      text: null,
      read_at: null,
      active_page_id: null,
      scheduled_page_id: null,
      resolved_page_id: null,
      source: "none",
      default_page_id: body.default_page_id ?? null,
      override_expires_at: null,
    });
  }),

  http.get(`${API_BASE}/settings/board`, () => {
    return HttpResponse.json({
      board_type: "black",
      boards: [{ id: "default", name: "Flagship", device_type: "flagship", board_color: "black" }],
      devices: ["flagship"],
    });
  }),

  http.put(`${API_BASE}/settings/board`, async ({ request }) => {
    const body = (await request.json()) as {
      board_type?: "black" | "white" | null;
      devices?: string[];
      boards?: object[];
    };
    return HttpResponse.json({
      board_type: body.board_type ?? "black",
      boards: body.boards ?? [{ id: "default", name: "Flagship", device_type: "flagship", board_color: "black" }],
      devices: body.devices ?? ["flagship"],
    });
  }),

  http.post(`${API_BASE}/settings/board/add`, async ({ request }) => {
    const body = (await request.json()) as {
      device_type: string;
      name?: string;
      board_color?: string;
      code62_glyph?: string;
    };
    return HttpResponse.json(
      {
        board_type: "black",
        boards: [
          { id: "default", name: "Flagship", device_type: "flagship", board_color: "black" },
          {
            id: "new",
            name: body.name || (body.device_type === "note" ? "Note" : "Flagship"),
            device_type: body.device_type,
            board_color: body.board_color || "black",
            code62_glyph: body.code62_glyph || "degree",
          },
        ],
        devices: ["flagship", body.device_type],
      },
      { status: 201 },
    );
  }),

  http.delete(`${API_BASE}/settings/board/:boardId`, () => {
    return HttpResponse.json({
      board_type: "black",
      boards: [{ id: "default", name: "Flagship", device_type: "flagship", board_color: "black" }],
      devices: ["flagship"],
    });
  }),

  // Liveness probe. Home's banners and the setup wizard read
  // `quarantined_stores` from it; default: nothing was set aside.
  http.get(`${API_BASE}/health`, () =>
    HttpResponse.json({ status: "ok", service_running: true, version: "test", quarantined_stores: [] }),
  ),

  // Auto-detect board size. Default returns a 2×2 note array; tests override
  // per-case via server.use(...). MSW runs with onUnhandledRequest: "error",
  // so this handler must exist for any auto-detect interaction.
  http.post(`${API_BASE}/settings/board/:boardId/detect-size`, () => {
    return HttpResponse.json({
      device_type: "note_array",
      rows: 6,
      cols: 30,
      notes_wide: 2,
      notes_tall: 2,
      matched_preset: "2×2 grid",
    });
  }),

  // OAuth connections: every plugin settings sheet asks whether its plugin
  // signs in with OAuth. Default: none do; tests override per-case.
  http.get(`${API_BASE}/oauth/connections`, () => {
    return HttpResponse.json({
      connections: [],
      redirect_uri: "https://fiestaboard.app/auth/oauth/redirect",
    });
  }),

  // FiestaPanel panels: DisplaySettings queries the list to guard removal of
  // a panel's virtual board. Default: no panels; tests override per-case.
  // A panel's public config / frame (the viewer's, and Settings' live
  // preview of it). Default: no such panel; tests override per-case.
  http.get(`${API_BASE}/panel/:panelId`, () => HttpResponse.json({ detail: "Panel not found" }, { status: 404 })),
  http.get(`${API_BASE}/panel/:panelId/frame`, () => HttpResponse.json({ detail: "Panel not found" }, { status: 404 })),
  http.post(`${API_BASE}/panels/geometry`, () => HttpResponse.json({ detail: "Not found" }, { status: 404 })),
  http.get(`${API_BASE}/panels`, () => {
    return HttpResponse.json({ panels: [], total: 0 });
  }),

  // Location settings endpoints
  http.get(`${API_BASE}/settings/location`, () => {
    return HttpResponse.json({
      latitude: null,
      longitude: null,
    });
  }),

  http.put(`${API_BASE}/settings/location`, async ({ request }) => {
    const body = (await request.json()) as { latitude: number | null; longitude: number | null };
    return HttpResponse.json({
      latitude: body.latitude,
      longitude: body.longitude,
    });
  }),

  // Auth endpoints — default to "disabled" so the Account section is hidden
  // in unrelated component tests. Per-test handlers in test_auth_*.tsx
  // override this with server.use(...).
  http.get(`${API_BASE}/auth/status`, () => {
    return HttpResponse.json({
      enabled: false,
      setup_required: false,
      authenticated: false,
      username: null,
      mode: "disabled",
      first_run: false,
    });
  }),

  http.post(`${API_BASE}/auth/logout`, () => {
    return HttpResponse.json({ status: "ok" });
  }),
];
