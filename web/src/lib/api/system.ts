// System domain: service status/start/stop, version + self-update,
// debug tools, MQTT, backup/restore, and FiestaPi WiFi.

import { apiUrl } from "../base-path";
import type { BoardStatus } from "./boards";
import { apiErrorFrom, fetchApi, redirectToLoginIfNeeded } from "./core";

// Types for API responses
export interface StatusResponse {
  running: boolean;
  initialized: boolean;
  config_summary: ConfigSummary;
  /** Per-board status keyed by board id (issue #1244). */
  boards?: Record<string, BoardStatus>;
}

export interface ConfigSummary {
  weather_enabled: boolean;
  home_assistant_enabled: boolean;
  guest_wifi_enabled: boolean;
  star_trek_quotes_enabled: boolean;
  transition_strategy?: string | null;
  transition_interval_ms?: number | null;
  transition_step_size?: number | null;
  [key: string]: boolean | string | number | null | undefined;
}

/** `GET /health`: the unauthenticated liveness probe (`src/service_api/models.py` `HealthResponse`). */
export interface HealthResponse {
  status: string;
  service_running: boolean;
  version: string;
  /**
   * Store files that were unusable at startup and moved aside as
   * `<name>.corrupt-<timestamp>` in the data directory (#2733), until the
   * hub's quarantine notice is removed. Absent from a hub that predates it.
   */
  quarantined_stores?: string[];
}

// Debug types. Bare bodies with no `{ status: "success" }` envelope since the
// Phase 2 debug slice; failures arrive as real status codes and `fetchApi`
// throws them (a paused board is 409, a throttled write 429, an unreachable
// board 503).
export interface DebugActionResponse {
  message: string;
}

export interface DebugInfoResponse {
  message: string;
  debug_info: string;
}

export interface DebugTestResponse {
  message: string;
  /** Always true on the 200 path — an unreachable board is a 503. */
  connected: boolean;
  latency_ms: number;
}

/**
 * One probe in a diagnostics run. Every field is always present: probes report
 * different subsets (DNS has hostname/ip, the port check host/port, the HTTP
 * checks url/status_code) and the API now sends an explicit null for the ones
 * a given probe does not produce, rather than omitting the key.
 */
export interface DiagnosticStepResult {
  ok: boolean;
  hostname: string | null;
  ip: string | null;
  url: string | null;
  host: string | null;
  port: number | null;
  status_code: number | null;
  latency_ms: number | null;
  error: string | null;
}

export interface VestaboardDiagnostics {
  ok: boolean;
  mode: "local" | "cloud" | null;
  steps: Record<string, DiagnosticStepResult>;
  error: string | null;
}

export interface DiagnosticRecommendation {
  summary: string;
  steps: string[];
}

export interface NetworkDiagnosticsResult {
  dns: DiagnosticStepResult;
  internet: DiagnosticStepResult;
  vestaboard: VestaboardDiagnostics;
  overall_ok: boolean;
  recommendations: DiagnosticRecommendation[];
}

/** `GET /debug/network-diagnostics` returns the verdict itself. */
export type NetworkDiagnosticsResponse = NetworkDiagnosticsResult;

/** The board client's content-dedupe cache, as every client reports it. */
export interface CacheStatus {
  has_cached_text: boolean;
  has_cached_characters: boolean;
  skip_unchanged_enabled: boolean;
  cached_text_preview: string | null;
}

export interface DebugSystemInfo {
  board_ip: string;
  server_ip: string;
  uptime_seconds: number | null;
  uptime_formatted: string;
  connection_mode: string;
  version: string;
  timestamp: string;
  cache_status: CacheStatus | null;
  board_configured: boolean;
  service_running: boolean;
}

export interface MqttSettings {
  enabled: boolean;
  broker_host: string;
  broker_port: number;
  username: string;
  password: string;
  external_url: string;
}

export interface VersionResponse {
  package_version: string;
  build_version: string;
  /**
   * The version actually running — show THIS. On a beta build
   * `package_version` is the stale stable number compiled into
   * the image, not what the box is on.
   */
  running_version: string;
  is_dev: boolean;
  hardware_model: string | null;
}

export interface UpdateCheckResponse {
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  package_url: string;
  error: string | null;
  is_production: boolean;
}

export interface UpdateStatusResponse {
  updater_available: boolean;
  auto_update_enabled: boolean;
  auto_update_interval: AutoUpdateInterval;
  /**
   * True when an external supervisor (the Home Assistant add-on) owns
   * updates. FiestaBoard cannot update itself in that case, so all
   * update-available notifications are hidden. Sourced from the server's
   * `_managed_externally()` check.
   */
  managed_externally: boolean;
  profile: "docker" | "pi";
  sidecar_url: string;
  /**
   * What the fiestaupdater sidecar advertises it can do. Empty for any
   * sidecar predating the field — nothing on a running box refreshes the
   * sidecar (the Pi pulls it once per boot), so absence is how a too-old
   * sidecar is detected rather than guessing from release dates.
   */
  updater_capabilities: string[];
  /**
   * True when the sidecar is reachable but predates #1977, which stopped
   * `pull_policy: always` from undoing a retag on recreate. Channel switches
   * and rollbacks may not stick. Remedy: reboot (Pi) or
   * `docker compose pull fiestaupdater` (Docker).
   */
  updater_stale: boolean;
  last_check: string | null;
  last_update: string | null;
  /**
   * Outcome of the most recent /update or /rollback attempt, as recorded by
   * the fiestaupdater sidecar. The sidecar owns this state, so it survives
   * the FiestaBoard container being torn down and recreated — which makes it
   * the only trustworthy "did the update actually finish?" signal available
   * to the UI. `null` when the sidecar is unreachable.
   */
  last_update_status: UpdateAttemptStatus | null;
  last_update_action: "update" | "rollback" | null;
  /** Sidecar error code, e.g. "pull_failed" | "recreate_failed" | "retag_failed". */
  last_update_error: string | null;
  last_update_previous_digest: string | null;
  /** Attempt identity/freshness; older API versions may omit this field. */
  last_update_started_at?: string | null;
  last_update_completed_at: string | null;
}

/**
 * Sidecar-reported lifecycle of an update/rollback attempt.
 * `none` means no attempt has ever been recorded.
 */
export type UpdateAttemptStatus = "in_progress" | "success" | "rolled_back" | "rollback_failed" | "failed" | "none";

export type AutoUpdateInterval = "daily" | "weekly" | "monthly" | "manual";

export const AUTO_UPDATE_INTERVALS: AutoUpdateInterval[] = ["daily", "weekly", "monthly", "manual"];

export interface UpdateApplyResponse {
  status: "queued" | "manual";
  mode: "sidecar" | "manual";
  previous_digest: string | null;
  hint?: string | null;
}

export interface SystemActionResponse {
  status: "queued";
  action: "restart" | "shutdown";
}

/**
 * `POST /start` and `POST /stop` (Phase 2 Task 8 conventions pass).
 *
 * Replaces the `{ status: "already_running" | "started" | "not_running" |
 * "stopped" }` envelope: `running` is the state the caller asked about, and
 * `changed` says whether this request is what put it there.
 */
export interface ServiceStateResponse {
  running: boolean;
  changed: boolean;
  message: string;
}

// ── WiFi (FiestaPi only) ──────────────────────────────────────────────────
export interface WifiCapability {
  available: boolean;
  reason: string | null;
}

export interface WifiNetwork {
  ssid: string;
  signal: number;
  security: string;
  in_use: boolean;
}

export interface SavedWifiNetwork {
  name: string;
  autoconnect: boolean;
}

export interface WifiStatus {
  connected: boolean;
  ssid: string | null;
  ip_address: string | null;
  gateway: string | null;
  signal: number | null;
  internet_reachable: boolean;
}

export interface WifiConnectPayload {
  ssid: string;
  password?: string;
  hidden?: boolean;
}

export interface WifiConnectResponse {
  status: WifiStatus;
  connectivity_confirmed: boolean;
  message: string;
}

/** Which release channel an install follows (#1955). */
export type ReleaseChannel = "stable" | "beta" | "alpha";

export interface ReleaseChannelResponse {
  channel: ReleaseChannel;
  running_channel: ReleaseChannel;
  running_version: string;
  channel_versions: Partial<Record<ReleaseChannel, string | null>>;
  available_channels: string[];
  can_switch: boolean;
  /** Why switching is unavailable, when it is. */
  reason: string | null;
}

export interface ReleaseChannelSwitchResponse {
  status: string;
  channel: string;
  tag: string;
  settings_snapshot: Record<string, unknown> | null;
  /**
   * Leaving the beta only. Whether the configuration captured when the box
   * joined was rolled back before the image flipped. `false` means the stable
   * build may come up on data it refuses to read and the user has to restore
   * a backup by hand — surface `warning` when this is false.
   */
  settings_restored?: boolean | null;
  /** Human-readable caveat to show the user, e.g. no join snapshot existed. */
  warning?: string | null;
}

export const systemApi = {
  // Queries (read-only)
  // `GET /v1/status` is `GET /status`'s own handler behind a new path.
  getStatus: () => fetchApi<StatusResponse>("/v1/status"),
  getConfig: () => fetchApi<ConfigSummary>("/config"),
  getHealth: () => fetchApi<HealthResponse>("/health"),
  // Mutations (actions)
  startService: () => fetchApi<ServiceStateResponse>("/start", { method: "POST" }),
  stopService: () => fetchApi<ServiceStateResponse>("/stop", { method: "POST" }),
  forceRefresh: () =>
    fetchApi<{ message: string; sent: boolean }>("/force-refresh", {
      method: "POST",
    }),
  // Version endpoint
  getVersion: () => fetchApi<VersionResponse>("/version"),

  // System management endpoints
  checkForUpdate: () => fetchApi<UpdateCheckResponse>("/system/update-check"),

  // Self-update sidecar endpoints (5.0+)
  getUpdateStatus: () => fetchApi<UpdateStatusResponse>("/system/update/status"),

  applyUpdate: () => fetchApi<UpdateApplyResponse>("/system/update", { method: "POST" }),

  setAutoUpdate: (enabled: boolean) =>
    fetchApi<{ enabled: boolean; interval: AutoUpdateInterval }>("/system/update/auto", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),

  setAutoUpdateInterval: (interval: AutoUpdateInterval) =>
    fetchApi<{ enabled: boolean; interval: AutoUpdateInterval }>("/system/update/auto", {
      method: "POST",
      body: JSON.stringify({ interval }),
    }),

  restartSystem: () => fetchApi<SystemActionResponse>("/system/restart", { method: "POST" }),

  shutdownSystem: () => fetchApi<SystemActionResponse>("/system/shutdown", { method: "POST" }),
  // Debug endpoints
  blankBoard: () => fetchApi<DebugActionResponse>("/debug/blank", { method: "POST" }),

  fillBoard: (characterCode: number) =>
    fetchApi<DebugActionResponse>("/debug/fill", {
      method: "POST",
      body: JSON.stringify({ character_code: characterCode }),
    }),

  showDebugInfo: () => fetchApi<DebugInfoResponse>("/debug/info", { method: "POST" }),

  testDebugConnection: () => fetchApi<DebugTestResponse>("/debug/test-connection", { method: "POST" }),

  clearBoardCache: () => fetchApi<DebugActionResponse>("/debug/clear-cache", { method: "POST" }),

  getBoardCacheStatus: () => fetchApi<CacheStatus>("/debug/cache-status"),

  getDebugSystemInfo: () => fetchApi<DebugSystemInfo>("/debug/system-info"),

  getNetworkDiagnostics: () => fetchApi<NetworkDiagnosticsResponse>("/debug/network-diagnostics"),

  getMqttSettings: () => fetchApi<MqttSettings>("/settings/mqtt"),

  updateMqttSettings: (updates: Partial<MqttSettings>) =>
    fetchApi<MqttSettings>("/settings/mqtt", {
      method: "PUT",
      body: JSON.stringify(updates),
    }),

  getMqttStatus: () => fetchApi<{ enabled: boolean; connected: boolean; running: boolean }>("/mqtt/status"),
  // Backup & Restore.
  exportBackupUrl: () => apiUrl("/backup/export"),

  /**
   * Fetch the backup file before anything is saved (BB-C-7). Pointing the
   * browser at the export URL instead navigates the whole tab to the
   * browser's error page when the hub is unreachable, and cannot tell a
   * 4xx/5xx from a file. Rejects with ApiError for an error response and
   * with the fetch's own error (TypeError/TimeoutError) when unreachable.
   */
  exportBackup: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch(apiUrl("/backup/export"), {
      credentials: "include",
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      redirectToLoginIfNeeded(res);
      throw await apiErrorFrom(res);
    }
    const disposition = res.headers.get("content-disposition") ?? "";
    const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? "fiestaboard-backup.json";
    return { blob: await res.blob(), filename };
  },

  importBackup: (payload: unknown, reinstallPlugins: boolean = true) =>
    fetchApi<{
      restored_files: string[];
      skipped_files: string[];
      ignored_sections?: string[];
      pre_restore_backup_suffix: string;
      pre_restore_backup_files: string[];
      plugins: {
        attempted: string[];
        installed: string[];
        already_present: string[];
        failed: { plugin_id: string; error: string }[];
        manual_reinstall_required: {
          plugin_id: string;
          reason: string;
          repository_url: string;
        }[];
      };
      reload_errors: string[];
    }>(`/backup/import?reinstall_plugins=${reinstallPlugins ? "true" : "false"}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  // ── WiFi (FiestaPi only) ────────────────────────────────────────────────
  getWifiCapability: () => fetchApi<WifiCapability>("/network/wifi/capability"),
  getWifiStatus: () => fetchApi<WifiStatus>("/network/wifi/status"),
  scanWifi: () =>
    fetchApi<WifiNetwork[]>("/network/wifi/scan", {
      method: "POST",
      // Scans take several seconds with --rescan auto on cold cache.
      timeoutMs: 45_000,
    }),
  getSavedWifi: () => fetchApi<SavedWifiNetwork[]>("/network/wifi/saved"),
  connectWifi: (payload: WifiConnectPayload) =>
    fetchApi<WifiConnectResponse>("/network/wifi/connect", {
      method: "POST",
      body: JSON.stringify(payload),
      // connect = nmcli add + up + nm-online (up to ~30s wait).
      timeoutMs: 90_000,
    }),
  disconnectWifi: () => fetchApi<WifiStatus>("/network/wifi/disconnect", { method: "POST" }),
  forgetWifi: (conName: string) =>
    fetchApi<{ name: string }>(`/network/wifi/saved/${encodeURIComponent(conName)}`, { method: "DELETE" }),

  // Release channel (#1955). Opting in lives on stable; this build carries
  // both directions because the API takes the target channel either way.
  getReleaseChannel: () => fetchApi<ReleaseChannelResponse>("/system/channel"),

  getReleaseChannelVersions: () =>
    fetchApi<{ channel_versions: Partial<Record<ReleaseChannel, string | null>> }>("/system/channel/versions"),

  setReleaseChannel: (channel: ReleaseChannel, confirmMajorUpgrade = false) =>
    fetchApi<ReleaseChannelSwitchResponse>("/system/channel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel, confirm_major_upgrade: confirmMajorUpgrade }),
    }),
};
