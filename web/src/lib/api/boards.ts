// Boards domain: board instances + settings, FiestaPanel, board
// connection config, and the setup wizard's board endpoints.

import type { DeviceModel } from "@fiestaboard/ui";

import type { CanvasLayerJson } from "./canvas";
import { fetchApi } from "./core";
import type { GeneralConfig } from "./settings";
import type { Code62Glyph, DeviceType } from "./shared";
import type { BoardTokenJson } from "./templates";

export interface BoardStatus {
  configured: boolean;
  paused: boolean;
  active_page_id: string | null;
  /**
   * Why this board has no client, when it has none (issue #1749). A board
   * skipped at startup because of a bad config is surfaced here; the rest of
   * the fleet keeps running.
   */
  error?: string | null;
  /**
   * The board's connection summary as its output reads the board's settings
   * (plan D13 `status`): the board card's Connected / Not configured badge.
   * `null` when the output has nothing to say.
   */
  output_status?: OutputStatusSummary | null;
  /**
   * Per-display health (H12): when the hub last reached the board, how fast,
   * and the last failure. Absent from a hub that predates it.
   */
  health?: HealthSummary | null;
}

/** H12 per-display health, mirroring `src/outputs/health.py` `HealthSummary`. */
export interface HealthSummary {
  /** When the device last answered the hub (UTC ISO). For a Cloud API board, the cloud API answering. */
  last_connected_at: string | null;
  /** When a frame last landed (UTC ISO). */
  last_update_at: string | null;
  latency_ms: number | null;
  last_error_at: string | null;
  last_error:
    | "auth"
    | "unreachable"
    | "timeout"
    | "server_error"
    | "unexpected_status"
    | "blocked"
    | "invalid_request"
    | "write_failed"
    | "raised"
    | "bad_response"
    | "read_failed"
    | null;
  /** This hub process's last event for the board: true a contact, false a failure, null neither (always null for a FiestaPanel). */
  reachable: boolean | null;
  /** The hub is holding writes back after repeated failures. */
  breaker_open: boolean;
}

export interface OutputStatusSummary {
  state: "connected" | "not_configured";
  message: string;
}

export interface BoardCurrentMessageResponse {
  // characters/message are null for a secondary board that has no cached
  // content yet (board-state polling is primary-only; see issue #1247).
  characters: number[][] | null;
  /**
   * The same frame as rich cells (FiestaUI `BoardToken[][]`), present only
   * when FiestaBoard last sent it with cells (an LED output: colour, case and
   * icons `characters` cannot hold).
   */
  cells?: BoardTokenJson[][];
  /** A pixel-matrix board only: the page's canvases on that frame, drawn over `cells`. */
  layers?: CanvasLayerJson[];
  message: string | null;
  rows: number;
  cols: number;
  expected_characters: number[][] | null;
  cached_at: string | null;
  api_mode: "local" | "cloud";
  board_id?: string | null;
  /**
   * The last frame the board poll CONFIRMED another app put on this board,
   * kept after FiestaBoard repaints so it can still be saved (issue #1945).
   * Present only while the backend holds one (cleared by
   * `dismissExternalFrame`, a successful Restore, or after 24 h).
   */
  external_characters?: number[][] | null;
  /** ISO 8601 UTC time of the poll that confirmed `external_characters`. */
  external_detected_at?: string | null;
  /**
   * ISO 8601 UTC time a display that cannot read back what it shows (a
   * Divoom Pixoo) reported another app wrote it (issue #2354). Present ONLY
   * until FiestaBoard writes the board again; there is no frame to show or
   * compare, only that it changed.
   */
  overwritten_at?: string | null;
}

// ---- FiestaPanel (mirrors src/panels/models.py) ----

export interface PanelAutoDim {
  enabled: boolean;
  start: string; // "HH:MM" 24h
  end: string;
}

export type PanelBackdrop = "wall" | "dark" | "none";

/**
 * How the TV draws the board: split-flap tiles (every panel's look before the
 * setting existed, and the default) or an LED matrix. Each style is one device
 * model FiestaBoard declares, `fiestapanel_split_flap` / `fiestapanel_led_matrix`.
 */
export type MatrixLayout = "legacy" | "screen";
export type MatrixFont = "5x7" | "3x5";

export type MatrixSizing = "fill_tv" | "fit_panel" | "true_size";

export type PanelRenderStyle = "split_flap" | "led_matrix";

export interface Panel {
  id: string;
  /** Small sequential number behind the TV-typable /p/{n} viewer URL. */
  short_code: number;
  name: string;
  board_id: string;
  screen_diagonal_inches: number;
  /** Screen aspect ratio (width:height); 16:9 unless the owner said
   * otherwise. Optional for payloads cached before the field existed. */
  screen_aspect_w?: number;
  screen_aspect_h?: number;
  calibration_scale: number;
  /** Mechanical flip animation on the viewer; off = frames snap into place. */
  animations_enabled: boolean;
  /** Exactly one panel serves the reserved /p/display URL (HDMI kiosk). */
  is_display: boolean;
  backdrop: PanelBackdrop;
  auto_dim: PanelAutoDim;
  /** Absent on a payload from a server that predates it: read as `split_flap`. */
  render_style?: PanelRenderStyle;
  /** Unset preserves each viewer's existing sizing preference. */
  matrix_sizing?: MatrixSizing | null;
  matrix_pitch_mm?: number;
  matrix_layout?: MatrixLayout;
  matrix_font?: MatrixFont;
  created_at: string;
  updated_at: string;
  // Attached by the API from the panel's virtual board (null/true when the
  // board was deleted out from under the panel). rows/cols are the board's
  // auto-fit grid, for display in the app.
  device_type?: DeviceType | null;
  board_missing?: boolean;
  rows?: number | null;
  cols?: number | null;
  /** The same grid counted in Notes. Only set for a legacy `note_array`
   * panel board (fit in whole Note blocks); null for a `panel` board, which
   * is fit per character and generally not a whole number of Notes — a page
   * for it is a `panel` page with `grid_rows`/`grid_cols` = rows/cols. Null
   * when the board is gone; absent on a payload cached before the fields
   * existed. */
  notes_wide?: number | null;
  notes_tall?: number | null;
}

export interface PanelCreateRequest {
  name: string;
  screen_diagonal_inches: number;
  screen_aspect_w?: number;
  screen_aspect_h?: number;
}

export interface PanelUpdateRequest {
  /** Copy referenced content for this board only; never persisted as a setting. */
  copy_content?: boolean;
  name?: string;
  screen_diagonal_inches?: number;
  screen_aspect_w?: number;
  screen_aspect_h?: number;
  calibration_scale?: number;
  animations_enabled?: boolean;
  is_display?: boolean;
  backdrop?: PanelBackdrop;
  auto_dim?: PanelAutoDim;
  render_style?: PanelRenderStyle;
  /** Unset preserves each viewer's existing sizing preference. */
  matrix_sizing?: MatrixSizing | null;
  matrix_pitch_mm?: number;
  matrix_layout?: MatrixLayout;
  matrix_font?: MatrixFont;
}

/**
 * A schedule/active-page reference to a page that no longer fits the panel's
 * re-fit board (returned warn-only by PATCH /panels/{id} on a size change).
 */
export interface PanelIncompatibleReference {
  page_id: string;
  page_name: string;
  surface: "schedule" | "active_page";
  schedule_id: string | null;
}

/**
 * PATCH /panels/{id} — the updated panel, plus the warn-only references a
 * screen-size re-fit invalidated. `incompatible_references` is null when the
 * screen size did not change (it used to be an absent key).
 */
export interface PanelUpdateResult extends Panel {
  incompatible_references: PanelIncompatibleReference[] | null;
}

export interface PanelGeometryRequest {
  panel_id?: string;
  render_style: PanelRenderStyle;
  screen_diagonal_inches: number;
  screen_aspect_w: number;
  screen_aspect_h: number;
  matrix_layout: MatrixLayout;
  matrix_font: MatrixFont;
}

export interface PanelGeometry {
  rows: number;
  cols: number;
  device_model_spec: DeviceModel;
  geometry_key: string;
}

// Public viewer config served by GET /panel/{id} (no auth).
export interface PanelPublicConfig extends Panel {
  geometry_key?: string;
  geometry_error?: string | null;
  board_color: "black" | "white" | null;
  code62_glyph: "degree" | "heart" | null;
  /** The device model the render style draws as (`fiestapanel_split_flap` / `fiestapanel_led_matrix`). */
  device_model?: string | null;
  /** That model's document. FiestaUI does not build FiestaPanel's models in, so the viewer renders from this. */
  device_model_spec?: DeviceModel | null;
}

/** FiestaPi HDMI kiosk state (Settings → FiestaPanel; pi profile only). */
export interface HdmiKioskStatus {
  supported: boolean;
  status: "unsupported" | "unknown" | "in_progress" | "enabled" | "disabled" | "failed";
  // Always present; null when the platform cannot report one (no sidecar,
  // not a FiestaPi), so "off" and "unknown" stay distinguishable.
  enabled: boolean | null;
  action?: string;
  error?: string;
}

// Public frame served by GET /panel/{id}/frame (no auth).
export interface PanelFrame {
  geometry_key?: string;
  characters: number[][] | null;
  /**
   * The same frame as rich cells (FiestaUI `BoardToken[][]`), present only
   * when the frame has them (its board's output draws a rich character set).
   */
  cells?: BoardTokenJson[][];
  /** Pixel canvas layers, drawn over the cells by LED panels. */
  layers?: CanvasLayerJson[];
  message: string | null;
  rows: number;
  cols: number;
  updated_at: string | null;
}

// Configuration types
export interface BoardConfig {
  api_mode: "local" | "cloud";
  local_api_key: string;
  cloud_key: string;
  /** Note-array cloud token. Masked as "***" on read, like the other two. */
  note_array_token: string;
  host: string;
  transition_strategy: string | null;
  transition_interval_ms: number | null;
  transition_step_size: number | null;
}

// Backward compatibility alias
export type FiestaboardConfig = BoardConfig;

/**
 * One physical Note tile of a local-mode note array. Addresses the board's
 * slot at (row, col) — 0-indexed note coordinates — via its own Local API
 * endpoint. `local_api_key` is masked as "***" on read; sending "***" back
 * preserves the stored key for the tile at the same (row, col).
 */
export interface NoteArrayTile {
  row: number;
  col: number;
  host: string;
  /** Local API port (default 7000). */
  port?: number;
  local_api_key: string;
  enabled?: boolean;
}

/**
 * An LED board's layout choices (plan D23), the values FiestaUI's
 * `tileGap` / `blockPadding` take: `"fill"` lights the gutter between
 * same-colour tiles and block cells; `1` grows a block span's background one
 * pixel into the gutters and margin.
 */
export interface BoardLedLayout {
  tile_gap: "gap" | "fill";
  block_padding: 0 | 1;
  /**
   * The face the board draws text in — its text size: `"5x7"` (Large) or
   * `"3x5"` (Small). It sizes an LED board's grid (a Pixoo 64 is 8x10 in 5x7,
   * 10x16 in 3x5). Stored as `output_config.font`; absent from an older core.
   */
  font?: LedFontId;
}

/** An LED face, as FiestaUI names it: Large `"5x7"` or Small `"3x5"`. */
export type LedFontId = "5x7" | "3x5";

export interface BoardInstance {
  id: string;
  name: string;
  device_type: DeviceType;
  board_color: "black" | "white";
  /**
   * Which glyph this board's character-code-62 flap physically carries
   * (issue #1657). Flagship only — Note hardware has only ever had the heart.
   * Optional because boards saved before the setting existed have no value;
   * absent means "degree", the glyph every Flagship had before Vestaboard
   * swapped it, so an existing install renders exactly as it did.
   *
   * Display-only: both glyphs are code 62 on the wire.
   */
  code62_glyph?: Code62Glyph;
  enabled: boolean;
  // Per-board pause flag (issue #970). When true FiestaBoard does not
  // push anything to this board from any code path until it is resumed.
  paused?: boolean;
  /** Per-board schedule mode (issue #1242). Emitted on every GET /settings/board. */
  schedule_enabled?: boolean;
  /** Content refresh interval for this board, in seconds (10–3600; default 15). */
  polling_interval_seconds?: number;
  /** Local read-back interval for this board, in seconds (20–3600; default 30). */
  board_read_interval_local?: number;
  /** Network read-back interval for this board, in seconds (20–3600; default 180). */
  board_read_interval_cloud?: number;
  /** Keep manual content until the next schedule window after re-enabling. */
  schedule_defer_on_reenable?: boolean;
  /**
   * Put this board's content back when another app overwrites it (issue
   * #2354). Absent on boards saved before the setting existed, which means on.
   */
  auto_restore?: boolean;
  api_mode: "local" | "cloud" | "virtual";
  host: string;
  /** Local API port (default 7000). */
  port?: number;
  local_api_key: string;
  cloud_key: string;
  /** X-Vestaboard-Token for a Note array (note_array only). Masked as "***" on read. */
  note_array_token?: string;
  /** Number of Notes arranged horizontally (note_array only; default 1). */
  notes_wide?: number;
  /** Number of Notes arranged vertically (note_array only; default 1). */
  notes_tall?: number;
  /** Rows of characters (panel only — a FiestaPanel's auto-fit grid). */
  grid_rows?: number | null;
  /** Columns of characters (panel only — a FiestaPanel's auto-fit grid). */
  grid_cols?: number | null;
  /**
   * Local array mode (note_array + api_mode "local"): per-tile Local API
   * endpoints. Out-of-range tiles are preserved server-side across W×H
   * resizes; filter by the current dimensions when rendering.
   */
  tiles?: NoteArrayTile[];
  /**
   * The output that drives this board — `"vestaboard"`, `"fiestapanel"`, or
   * an output plugin's id. Stored since settings v4; absent on a board the UI
   * builds itself (the server derives it from `api_mode` then).
   */
  output?: string;
  /**
   * The FiestaUI device model the board resolves to (`"vestaboard_flagship"`,
   * `"divoom_pixoo64"`, ...); `null` when unknown (a FiestaPanel, for now).
   * Derived on every `GET /settings/board`; stored only for an output
   * plugin's board (the model it was created as).
   */
  device_model?: string | null;
  /**
   * The model's document, sent only when FiestaUI does not build the model in
   * (a FiestaPanel's, or an output plugin's own): a built-in resolves by id,
   * anything else only from this. Derived, never stored.
   */
  device_model_spec?: DeviceModel | null;
  /** The character set the board draws with, a FiestaUI id; `null` when unknown. Derived, never stored. */
  charset?: string | null;
  /**
   * An LED board's byte-changing layout choices, resolved against its model
   * (its `output_config` `tile_gap` / `block_padding` when the model allows
   * them, else the model's defaults), so its preview draws what the device
   * is sent. Sent only for an LED board. Derived, never stored.
   */
  led_layout?: BoardLedLayout | null;
  /**
   * The board's output settings, shaped by its output's settings schema
   * (`GET /outputs`); every secret reads back as `"***"`, and echoing `"***"`
   * on a PUT keeps the stored value. A Vestaboard's is its connection (the
   * same fields as the flat `api_mode`/`host`/... above, which the API still
   * returns for other clients); this app reads and writes only this half
   * (`toV4Write`), though the API accepts either. A FiestaPanel's is `{}`.
   */
  output_config?: Record<string, unknown>;
  /**
   * How this display changes its message (plan D21), from its device's menu:
   * a split-flap strategy (`"column"`...), `"plugin:<id>"`, an LED menu id
   * (`"flip"`, `"fade"`...) or `"none"`. Every display owns its transition
   * (settings v6; there is no install-wide one). Absent only on an LED board
   * migrated without a choice, where it means the device model's default.
   * A page's own override still wins.
   */
  transition?: string | null;
  /** Delay between animation steps in ms (0 = as fast as the board goes); absent = the device's default. */
  transition_step_interval_ms?: number | null;
  /** Columns or rows that move per step (≥ 1); absent = the device's default. */
  transition_step_size?: number | null;
}

/**
 * `GET | PATCH /v1/boards/{board}` — mirrors `BoardDetail` in src/v1/models.py.
 *
 * A deliberate projection of a board plus what it is doing right now. It is
 * NOT a replacement for `BoardInstance` (`GET /settings/board`): v1 drops the
 * connection credentials, per-tile wiring, board colour and code-62 glyph on
 * purpose, so anything configuring a board still reads the settings shape.
 */
export interface BoardDetail {
  id: string;
  name: string;
  device_type: DeviceType;
  rows: number;
  cols: number;
  is_primary: boolean;
  paused: boolean;
  schedule_enabled: boolean;
  /** Whether FiestaBoard puts this board's content back when another app overwrites it (#2354). */
  auto_restore: boolean;
  /** The output that drives this board: `"vestaboard"`, `"fiestapanel"`, or an installed output's id. */
  output: string;
  /** The FiestaUI device model the board is drawn as; `null` when unknown (a FiestaPanel, for now). */
  device_model?: string | null;
  /** The character set the board draws with, a FiestaUI id; `null` when unknown. */
  charset?: string | null;
  characters: number[][] | null;
  text: string | null;
  read_at: string | null;
  active_page_id: string | null;
  scheduled_page_id: string | null;
  resolved_page_id: string | null;
  /** Where `resolved_page_id` came from: a running override wins, then the Schedule (when on), then the pin. */
  source: "override" | "manual" | "schedule" | "none";
  default_page_id: string | null;
  override_expires_at: string | null;
  /**
   * H1: when this board's active override began (ISO 8601), or null. A
   * replaced override has a new value, so it identifies one run.
   */
  override_started_at?: string | null;
  /**
   * H2: when this board is next expected to change (ISO 8601 UTC, whole
   * seconds), or null when paused or nothing changes within 8 days. Plugin
   * triggers are never predicted. The web reads this; it never computes the
   * Schedule client-side.
   */
  next_change_at?: string | null;
  /** Why `next_change_at` is when it is. Null exactly when it is. */
  next_change_reason?: NextChangeReason | null;
  /** The page or collection in force after `next_change_at`, when the hub can know it. */
  next_page_id?: string | null;
  /**
   * The Schedule's own next hand-over, as if no override ran (BB-A-7): a
   * replacing override can still hold "until the next Schedule change".
   */
  schedule_next_change_at?: string | null;
  /** The page or collection the Schedule names after `schedule_next_change_at`; null in a gap. */
  schedule_next_page_id?: string | null;
  /** Up to three predicted changes, earliest first; the first is `next_change_at` (BB-A-23). */
  upcoming_changes?: UpcomingChange[];
  /** The page or collection the running override shows; null for a composed message or none (BB-A-8). */
  override_page_id?: string | null;
  /** H3: what the display can draw; `features.lowercase` false means capitals only. */
  drawing?: { source?: string; features?: Record<string, boolean> } | null;
}

/** One entry of `BoardDetail.upcoming_changes`. Mirrors `UpcomingChange` in src/v1/models.py. */
export interface UpcomingChange {
  at: string;
  reason: NextChangeReason;
  page_id: string | null;
}

/** H2's `next_change_reason`. Mirrors the Literal in src/v1/models.py. */
export type NextChangeReason = "override_ends" | "schedule" | "silence_starts" | "silence_ends" | "collection";

/**
 * `GET /triggers/active` — the highest-priority plugin trigger on the board,
 * or null. Triggers drive the PRIMARY board only and beat an override, so
 * while one shows an override is not on screen (H1 review carry).
 */
export interface ActiveTrigger {
  trigger_id: string;
  plugin_id: string;
  message?: string | null;
  priority: number;
  duration_seconds: number;
  activated_at: string;
  remaining_seconds: number;
}

/**
 * The `{board}` path segment of a v1 board route.
 *
 * v1 accepts the literal `primary` in place of an id, which is how an
 * id-less internal call ("no board_id" = the default board) is expressed:
 * `SettingsService.get_primary_board_id()` is the same resolution both sides
 * use. Non-empty string only — these wrappers get handed to TanStack Query
 * and event handlers as bare references (issue #1244).
 */
export function boardPathSegment(boardId?: string | null): string {
  return typeof boardId === "string" && boardId ? encodeURIComponent(boardId) : "primary";
}

export interface BoardSettings {
  board_type: "black" | "white" | null;
  boards: BoardInstance[];
  devices: DeviceType[]; // Computed from boards for backward compat
}

/**
 * A page moved onto a board's new grid when a save resized the board in
 * place (an LED board's text size). Mirrors `RetargetedPage` in
 * src/settings/models.py.
 */
export interface RetargetedPage {
  page_id: string;
  page_name: string;
  /** The page's size key before, e.g. `panel:10x16`. */
  from_size: string;
  /** The page's size key now, e.g. `panel:8x10`. */
  to_size: string;
}

/**
 * A schedule entry or active page whose page no longer fits a board a save
 * resized (warn-only). Mirrors `IncompatibleBoardReference`.
 */
export interface IncompatibleBoardReference {
  board_id: string;
  board_name: string;
  page_id: string;
  page_name: string;
  surface: "schedule" | "active_page";
  schedule_id: string | null;
}

/**
 * `PUT /settings/board`: the board settings, plus what a resize moved. Both
 * lists are null unless `boards` was saved (`BoardSettingsUpdateResponse`).
 */
export interface BoardSettingsUpdateResult extends BoardSettings {
  retargeted_pages?: RetargetedPage[] | null;
  incompatible_references?: IncompatibleBoardReference[] | null;
}

/**
 * Response from POST /settings/board/{id}/detect-size. Mirrors the Python
 * `classify_dimensions()` return shape. The note-grid fields are always
 * present and null for a flagship or a single Note. `matched_preset` is a
 * human-readable preset LABEL (not an id) or null — do not key UI off it;
 * match presets by (notes_wide, notes_tall) instead.
 */
export interface DetectBoardSizeResponse {
  device_type: DeviceType;
  rows: number;
  cols: number;
  notes_wide: number | null;
  notes_tall: number | null;
  matched_preset: string | null;
}

/**
 * Request for POST /settings/board/{id}/identify — flashes slot positions
 * onto local note-array tiles (monitor-arrangement style). `target: "tile"`
 * needs row/col; the optional host/port/local_api_key override identifies a
 * board whose tile has not been saved yet (row/col name the slot being
 * assigned).
 */
export interface BoardIdentifyRequest {
  target: "tile" | "all";
  row?: number;
  col?: number;
  host?: string;
  port?: number;
  local_api_key?: string;
}

export interface BoardIdentifyResponse {
  board_id: string;
  results: { row: number; col: number; success: boolean }[];
}

export interface FullConfig {
  board: BoardConfig;
  general: GeneralConfig;
  plugins: Record<string, Record<string, unknown>>;
  /**
   * On-disk schema version of `config.json`. Bookkeeping for the ordered
   * migration runner in `config_manager.py`; `/config/full` echoes the raw
   * config, so it surfaces here. The UI never reads or writes it.
   */
  schema_version?: number;
  /**
   * Pre-migration key still present in `config.json` on older installs;
   * `/config/full` echoes the raw config, so it can surface here.
   * `ConfigManager.get_board()` falls back to it (see config_manager.py).
   * This redeclared `board` — shadowing the required field above rather than
   * describing the legacy one.
   */
  board_legacy?: BoardConfig;
}

export interface ConfigValidationResponse {
  valid: boolean;
  is_first_run: boolean;
  errors: string[];
  missing_fields: string[];
}

/**
 * `POST /v1/boards/{board}/message`. A silenced board whose schedule holds
 * messages answers 202 with `held: true` (#1944): accepted, shown when
 * silence ends. A 409 (silenced, not held; or paused) is an error to fetchApi.
 */
export interface BoardMessageResponse {
  sent: boolean;
  silenced: boolean;
  held: boolean;
  reason: string | null;
  board_id: string;
  text: string;
}

/**
 * `POST /v1/boards/{board}/restore` (#2354): put back what this one board
 * should show after another app overwrote it. A paused or silenced board
 * answers 409, an error to fetchApi. `sent` means the board accepted the
 * write; no board reports its pixels, so `device_observed` is always false.
 */
export interface BoardRestoreResponse {
  board_id: string;
  page_id: string | null;
  sent: boolean;
  reason: string | null;
  device_observed: boolean;
}

/** H19: only identity hints go to the hub; saved credentials never come back. */
export interface ExistingBoardQuery {
  output?: string;
  host?: string;
  port?: number;
  cloud_key?: string;
  note_array_token?: string;
  exclude_board_id?: string;
}
export interface ExistingBoardMatch {
  board_id: string;
  name: string;
  output: string;
  matched: "host" | "cloud_key" | "note_array_token";
}

export const boardsApi = {
  checkExistingBoards: (query: ExistingBoardQuery) =>
    fetchApi<{ existing: ExistingBoardMatch[] }>("/config/board/existing", {
      method: "POST",
      body: JSON.stringify(query),
    }),
  /** `GET /v1/boards/{board}` (H2's next change rides on it). Omitted board → the primary. */
  getBoardDetail: (boardId?: string | null) => fetchApi<BoardDetail>(`/v1/boards/${boardPathSegment(boardId)}`),
  /** `GET /triggers/active`: the plugin alert on the primary board, if any. */
  getActiveTrigger: () => fetchApi<{ trigger: ActiveTrigger | null }>("/triggers/active"),
  /** Omitted board → the primary. */
  restoreBoard: (boardId?: string | null) =>
    fetchApi<BoardRestoreResponse>(`/v1/boards/${boardPathSegment(boardId)}/restore`, { method: "POST" }),
  sendBoardMessage: (boardId: string | null | undefined, body: { lines: string[]; override_silence?: boolean }) =>
    fetchApi<BoardMessageResponse>(`/v1/boards/${boardPathSegment(boardId)}/message`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  // Non-empty string only — see the getActivePage note (issue #1244).
  getBoardCurrentMessage: (boardId?: string) =>
    fetchApi<BoardCurrentMessageResponse>(
      typeof boardId === "string" && boardId
        ? `/board/current-message?board_id=${encodeURIComponent(boardId)}`
        : "/board/current-message",
    ),
  /** Forget the board's remembered external frame (issue #1945). Omitted board → the primary. */
  dismissExternalFrame: (boardId?: string) =>
    fetchApi<void>(
      typeof boardId === "string" && boardId
        ? `/board/external-frame?board_id=${encodeURIComponent(boardId)}`
        : "/board/external-frame",
      { method: "DELETE" },
    ),
  // Configuration endpoints
  getFullConfig: () => fetchApi<FullConfig>("/config/full"),
  getBoardConfig: () => fetchApi<{ config: BoardConfig; api_modes: string[] }>("/config/board"),
  updateBoardConfig: (config: Partial<BoardConfig>) =>
    fetchApi<{ status: string; config: BoardConfig }>("/config/board", {
      method: "PUT",
      body: JSON.stringify(config),
    }),
  // Backward compatibility aliases
  getFiestaboardConfig: () => fetchApi<{ config: BoardConfig; api_modes: string[] }>("/config/board"),
  updateFiestaboardConfig: (config: Partial<BoardConfig>) =>
    fetchApi<{ status: string; config: BoardConfig }>("/config/board", {
      method: "PUT",
      body: JSON.stringify(config),
    }),
  validateConfig: () => fetchApi<ConfigValidationResponse>("/config/validate"),
  // Board settings
  getBoardSettings: () => fetchApi<BoardSettings>("/settings/board"),
  updateBoardSettings: (updates: {
    board_type?: "black" | "white" | null;
    devices?: DeviceType[];
    boards?: BoardInstance[];
  }) =>
    fetchApi<BoardSettingsUpdateResult>("/settings/board", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    }),
  addBoard: (board: Partial<BoardInstance> & { device_type: DeviceType }) =>
    fetchApi<BoardSettings>("/settings/board/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(board),
    }),
  removeBoard: (boardId: string) =>
    fetchApi<BoardSettings>(`/settings/board/${boardId}`, {
      method: "DELETE",
    }),
  // Pausing moved to `PATCH /v1/boards/{board}` (issue #1930), which calls the
  // same `SettingsService.set_paused`. The response is the v1 BoardDetail
  // rather than `{ board_id, paused, board_settings }` — no caller read those
  // fields; the one consumer invalidates its queries instead.
  setBoardPaused: (boardId: string, paused: boolean) =>
    fetchApi<BoardDetail>(`/v1/boards/${boardPathSegment(boardId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused }),
    }),
  // ---- FiestaPanel ----
  resolvePanelGeometry: (data: PanelGeometryRequest) =>
    fetchApi<PanelGeometry>("/panels/geometry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  listPanels: () => fetchApi<{ panels: Panel[]; total: number }>("/panels"),
  // 201 with the bare panel (Phase 2 slice 8; was 200 + { status, panel }).
  createPanel: (data: PanelCreateRequest) =>
    fetchApi<Panel>("/panels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  // The bare panel, plus incompatible_references — always present, null unless
  // a screen-size change re-fit the board's grid.
  updatePanel: (panelId: string, data: PanelUpdateRequest) =>
    fetchApi<PanelUpdateResult>(`/panels/${encodeURIComponent(panelId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  deletePanel: (panelId: string) =>
    fetchApi<{ id: string }>(`/panels/${encodeURIComponent(panelId)}`, {
      method: "DELETE",
    }),
  getHdmiKiosk: () => fetchApi<HdmiKioskStatus>("/settings/hdmi-kiosk"),
  setHdmiKiosk: (enabled: boolean) =>
    fetchApi<{ status: string; action: string | null }>("/settings/hdmi-kiosk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    }),
  // Public viewer endpoints — reachable with no session (TV browsers).
  getPanel: (panelId: string) => fetchApi<PanelPublicConfig>(`/panel/${encodeURIComponent(panelId)}`),
  getPanelFrame: (panelId: string) => fetchApi<PanelFrame>(`/panel/${encodeURIComponent(panelId)}/frame`),
  detectBoardSize: (boardId: string) =>
    fetchApi<DetectBoardSizeResponse>(`/settings/board/${boardId}/detect-size`, {
      method: "POST",
    }),
  identifyBoardTile: (boardId: string, request: BoardIdentifyRequest) =>
    fetchApi<BoardIdentifyResponse>(`/settings/board/${boardId}/identify`, {
      method: "POST",
      body: JSON.stringify(request),
    }),
};
