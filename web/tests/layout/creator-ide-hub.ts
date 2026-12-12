import type { Page } from "@playwright/test";

import outputs from "../../src/__tests__/mocks/first-party-outputs.json" with { type: "json" };

// The hub behind the Creator IDE layout specs (creator-ide, editor-window):
// every response the saved-page editor asks for. `deviceType` opens the
// same page as another board kind (D2: the Explorer's default follows it).

export interface CreatorIdeHubOptions {
  deviceType?: "flagship" | "note" | "note_array" | "panel";
  /** The page is on no display and in no schedule: the header offers Save / Show now. */
  notScheduled?: boolean;
  /** The selected display is a 34×14 FiestaPanel: a new page adopts its kind (BB-E-11). */
  panelBoard?: boolean;
  /** The hub finds nothing wrong with the template (FP-2 M1: the quiet console). */
  noProblems?: boolean;
  /**
   * The hub keeps drafts (H9a): autosave writes them, Discard deletes them. The
   * returned store says what the hub holds and every draft write it took.
   */
  drafts?: boolean;
  /** The page's stored template, as the hub returns it, in place of Kitchen morning's (Y-2: `{red}`, not `{{red}}`; Y-4: Frame Art). */
  template?: string[];
}

export interface DraftStore {
  draft: { revision: string; saved_at: string; content: Record<string, unknown> } | null;
  puts: number;
  /** Every PUT of the page itself (a Save, or a rename's name-only save). */
  pagePuts: Record<string, unknown>[];
}

export const board = {
  id: "kitchen-board",
  name: "Kitchen board",
  device_type: "flagship",
  board_color: "black",
  enabled: true,
  output: "vestaboard",
};
export const kitchenMorning = {
  id: "kitchen-morning",
  name: "Kitchen morning",
  type: "template",
  device_type: "flagship",
  template: ["GOOD MORNING", "", "{{weather.temperature}} SUNNY", '{{= DEFAULT(weather.alert, "OK") }}', "", ""],
  duration_seconds: 30,
  revision: "r-live",
  line_metadata: Array.from({ length: 6 }, () => ({ alignment: "center", wrap: false })),
};
const revisions = [
  {
    id: "r2",
    saved_at: "2026-11-17T15:12:00Z",
    origin: "edited",
    via: "web",
    name: kitchenMorning.name,
    rows: 6,
    cols: 22,
    current: true,
  },
  {
    id: "r1",
    saved_at: "2026-11-16T21:02:00Z",
    origin: "assistant",
    via: "mcp",
    name: kitchenMorning.name,
    rows: 6,
    cols: 22,
    current: false,
  },
];

export async function mockHub(page: Page, options: CreatorIdeHubOptions = {}): Promise<DraftStore> {
  const store: DraftStore = { draft: null, puts: 0, pagePuts: [] };
  const deviceType = options.deviceType ?? kitchenMorning.device_type;
  const opened = {
    ...kitchenMorning,
    device_type: deviceType,
    ...(deviceType === "panel" && { grid_rows: 14, grid_cols: 34 }),
    ...(options.template && {
      template: options.template,
      line_metadata: options.template.map(() => ({ alignment: "left", wrap: false })),
    }),
    // A page with drafts has a published version, saved at a known time ("Saved …").
    ...(options.drafts && { updated_at: revisions[0].saved_at }),
    ...(options.template && { template: options.template }),
  };
  let created: Record<string, unknown> | undefined;
  const shownBoard = options.panelBoard ? { ...board, device_type: "panel", grid_rows: 14, grid_cols: 34 } : board;
  // What the display shows: this page (live), or another one.
  const showing = options.notScheduled ? "evening" : kitchenMorning.id;
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname.slice(4);
      let response: unknown;
      let status = 200;
      if (pathname === "/settings/board") {
        response = { boards: [shownBoard], devices: ["flagship", "panel"], board_type: "black" };
      } else if (pathname.startsWith("/v1/boards/")) {
        response = {
          ...shownBoard,
          rows: options.panelBoard ? 14 : 6,
          cols: options.panelBoard ? 34 : 22,
          is_primary: true,
          paused: false,
          schedule_enabled: true,
          drawing: { source: "profile", features: {} },
          next_change_at: null,
          next_page_id: null,
          active_page_id: showing,
        };
      } else if (pathname === "/v1/pages" && request.method() === "POST") {
        // The first save of a new page (BB-E-11): it becomes this fixture's page.
        const body = request.postDataJSON() as Record<string, unknown>;
        created = { ...opened, ...body, id: opened.id };
        response = created;
        status = 201;
      } else if (options.drafts && pathname === `/v1/pages/${kitchenMorning.id}` && request.method() === "PUT") {
        const body = request.postDataJSON() as Record<string, unknown>;
        store.pagePuts.push(body);
        created = { ...(created ?? opened), ...body, revision: `r-${store.pagePuts.length}` };
        response = { page: created, incompatible_references: [] };
      } else if (pathname === `/v1/pages/${kitchenMorning.id}`) {
        response = created ?? opened;
      } else if (pathname === "/v1/pages" || pathname === "/pages") {
        response = { pages: [opened, { ...kitchenMorning, id: "evening", name: "Evening news" }], total: 2 };
      } else if (pathname === "/v1/variables") {
        response = {
          variables: { weather: ["temperature", "alert"] },
          max_lengths: { "weather.temperature": 3, "weather.alert": 10 },
          colors: { red: 63, orange: 64, yellow: 65, green: 66, blue: 67, violet: 68, white: 69, black: 70 },
          // As the hub serves it: Fill space is always offered, so Spacing is on the toolbar (X-7).
          formatting: {
            fill_space: { syntax: "{{fill_space}}", description: "Expands to fill the rest of the line." },
          },
        };
      } else if (pathname === "/v1/functions") {
        response = { functions: {} };
      } else if (pathname === "/templates/render" || pathname === "/templates/render/live") {
        const body = request.postDataJSON() as { template: string | string[] };
        const lines = (Array.isArray(body.template) ? body.template : body.template.split("\n")).map((line) =>
          line.replace("{{weather.temperature}}", "72").replace(/\{\{=[^}]*\}\}/, "OK"),
        );
        response = {
          rendered: lines.join("\n"),
          lines,
          line_count: lines.length,
          charset: "vestaboard_v1",
          charset_issues: [],
          ...(pathname.endsWith("/live") && {
            sent_to_board: true,
            board_id: board.id,
            paused: false,
            silenced: false,
          }),
        };
      } else if (pathname === "/templates/validate") {
        response = options.noProblems
          ? { valid: true, rows: 6, cols: 22, errors: [] }
          : {
              valid: false,
              rows: 6,
              cols: 22,
              errors: [
                { line: 3, column: 22, code: "line_too_long", message: "Needs 25 of 22 columns", max_length: 25 },
              ],
            };
      } else if (options.drafts && pathname === "/pages/drafts") {
        response = {
          drafts: store.draft ? [{ page_id: opened.id, saved_at: store.draft.saved_at, stale: false }] : [],
        };
      } else if (options.drafts && pathname === `/pages/${kitchenMorning.id}/draft` && request.method() === "PUT") {
        store.puts += 1;
        const body = request.postDataJSON() as Record<string, unknown>;
        store.draft = {
          revision: `d${store.puts}`,
          saved_at: new Date().toISOString(),
          content: { ...opened, ...body },
        };
        response = { page_id: opened.id, stale: false, ...store.draft };
      } else if (options.drafts && pathname === `/pages/${kitchenMorning.id}/draft` && request.method() === "DELETE") {
        store.draft = null;
        response = { page_id: opened.id, discarded: true };
      } else if (pathname === `/pages/${kitchenMorning.id}/draft`) {
        if (options.drafts && store.draft) {
          response = { page_id: opened.id, stale: false, ...store.draft };
        } else {
          status = 404;
          response = { detail: "No draft" };
        }
      } else if (pathname === `/pages/${kitchenMorning.id}/revisions`) {
        response = { page_id: kitchenMorning.id, revisions, total: revisions.length };
      } else if (pathname.startsWith(`/pages/${kitchenMorning.id}/revisions/`)) {
        const id = pathname.split("/").pop();
        response = { ...revisions.find((revision) => revision.id === id), content: kitchenMorning };
      } else if (pathname === `/pages/${kitchenMorning.id}/sends`) {
        response = {
          page_id: kitchenMorning.id,
          total: 2,
          sends: [
            {
              at: "2026-11-17T15:41:00Z",
              outcome: "sent",
              via: "auto",
              board_id: board.id,
              board_name: board.name,
              count: 1,
            },
            {
              at: "2026-11-17T14:55:00Z",
              outcome: "held",
              via: "show_now",
              board_id: board.id,
              board_name: board.name,
            },
          ],
        };
      } else if (pathname === "/v1/schedules" || pathname === "/schedules") {
        response = {
          schedules: options.notScheduled
            ? []
            : [
                {
                  id: "s1",
                  page_id: kitchenMorning.id,
                  board_id: board.id,
                  start_time: "07:30",
                  end_time: "08:30",
                  day_pattern: "weekdays",
                  enabled: true,
                  created_at: "",
                },
              ],
          total: options.notScheduled ? 0 : 1,
          default_page_id: null,
          enabled: null,
        };
      } else if (pathname === "/schedules/active/page") {
        response = {
          page_id: showing,
          source: "schedule",
          schedule_enabled: true,
          current_time: "07:41",
          current_day: "friday",
          default_page_id: null,
          temporary_override: { active: false },
        };
      } else if (pathname === "/collections" || pathname === "/v1/collections") {
        response = { collections: [], total: 0 };
      } else if (pathname === "/outputs") {
        response = outputs;
      } else if (pathname === "/settings/plugins") {
        response = { transition_plugins_enabled: false, output_plugins_enabled: false, auto_update: false };
      } else if (pathname === "/plugins") {
        response = { plugins: [], total: 0, enabled_count: 0, plugin_system_enabled: true };
      } else if (pathname === "/plugins/registry") {
        response = { entries: [] };
      } else if (pathname === "/silence-status") {
        response = { active: false, holds_blocked_sends: false, held: null };
      } else if (pathname === "/v1/status") {
        response = { running: true, initialized: true, config_summary: {} };
      } else if (pathname === "/panels") {
        response = { panels: [], total: 0 };
      } else if (pathname === "/settings/all") {
        response = { display: { board_animations: "off", board_flap_speed: "standard" } };
      } else if (pathname === "/config") {
        response = { board_type: "black", refresh_interval: 60 };
      } else {
        await route.fulfill({ status: 404, json: { detail: `Unmocked Creator IDE fixture endpoint: ${pathname}` } });
        return;
      }
      await route.fulfill({ status, json: response });
    },
  );
  return store;
}
