// Schedules domain: schedule CRUD/validation, default page,
// temporary overrides, and the silence (quiet hours) feature.

import { type BoardDetail, boardPathSegment } from "./boards";
import { fetchApi } from "./core";
import type { Page } from "./pages";
import type { LineMetadata } from "./shared";
import type { TemplateRenderResponse } from "./templates";

export interface SilenceStatus {
  enabled: boolean;
  active: boolean;
  start_time_utc: string;
  end_time_utc: string;
  current_time_utc: string;
  next_change_utc: string;
  seconds_until_next_change?: number | null;
  mode?: string;
  page_id?: string | null;
  indicator_text?: string;
  indicator_position?: string;
  /** Echo of the requested board (issue #1788); null when unscoped. */
  board_id?: string | null;
  /**
   * ISO-8601 instant of the next change (#1943) — while `active`, when
   * silence ends. Format it in the viewer's local time.
   */
  ends_at_utc?: string | null;
  /** The board's `show_queued_on_exit`: sends during silence are held (#1944). */
  holds_blocked_sends?: boolean;
  /** The send this board is holding until silence ends, if any (#1944). */
  held?: HeldSendSummary | null;
}

export interface HeldSendSummary {
  kind: string;
  preview: string;
  queued_at: string;
}

// Schedule types
export type DayPattern = "all" | "weekdays" | "weekends" | "custom";
export type TimeType = "fixed" | "sunrise" | "sunset";
export type RecurrenceType = "weekly" | "annual_date" | "one_off_date";

export interface ScheduleEntry {
  id: string;
  revision?: string;
  edit_protocol?: "schedule-revision-v1";
  board_id?: string; // Optional; "" or omitted = default board
  page_id: string;
  start_time: string; // HH:MM format
  end_time?: string | null; // HH:MM format or null (open-ended)
  day_pattern: DayPattern;
  custom_days?: string[]; // Only used when day_pattern is "custom"
  enabled: boolean;
  // Recurrence: "weekly" (day-of-week, default) | "annual_date" (MM-DD, repeats yearly)
  // | "one_off_date" (YYYY-MM-DD). Date-specific recurrences override weekly.
  recurrence_type?: RecurrenceType;
  annual_date?: string | null; // "MM-DD"
  annual_end_date?: string | null; // "MM-DD" (optional, for multi-day windows)
  one_off_date?: string | null; // "YYYY-MM-DD"
  one_off_end_date?: string | null; // "YYYY-MM-DD" (optional)
  // Sun schedule fields
  start_type?: TimeType; // "fixed" | "sunrise" | "sunset" (default: "fixed")
  start_sun_offset?: number; // minutes (positive=after, negative=before)
  end_type?: TimeType;
  end_sun_offset?: number;
  // Resolved sun times (computed by server for today)
  resolved_start_time?: string; // HH:MM - actual start time for today
  resolved_end_time?: string | null; // HH:MM - actual end time for today
  created_at: string;
  updated_at?: string;
}

export interface ScheduleCreate {
  board_id?: string;
  page_id: string;
  start_time: string;
  end_time?: string | null; // null for open-ended schedule
  day_pattern?: DayPattern; // defaults to "all" server-side
  custom_days?: string[] | null;
  enabled?: boolean; // Defaults to true
  recurrence_type?: RecurrenceType;
  annual_date?: string | null;
  annual_end_date?: string | null;
  one_off_date?: string | null;
  one_off_end_date?: string | null;
  start_type?: TimeType;
  start_sun_offset?: number;
  end_type?: TimeType;
  end_sun_offset?: number;
}

export interface ScheduleUpdate {
  expected_revision?: string;
  board_id?: string;
  page_id?: string;
  start_time?: string;
  end_time?: string | null; // null to clear end_time
  day_pattern?: DayPattern;
  /** null clears a stale list when the entry leaves "custom" (the hub keeps an omitted one). */
  custom_days?: string[] | null;
  enabled?: boolean;
  recurrence_type?: RecurrenceType;
  annual_date?: string | null;
  annual_end_date?: string | null;
  one_off_date?: string | null;
  one_off_end_date?: string | null;
  start_type?: TimeType;
  start_sun_offset?: number;
  end_type?: TimeType;
  end_sun_offset?: number;
}

export interface SchedulesResponse {
  schedules: ScheduleEntry[];
  total: number;
  // Both per-board fields are null on the cross-board listing
  // (`board_id=*`), which has no single board to answer for.
  default_page_id: string | null;
  default_page_revision?: string;
  default_page_edit_protocol?: "schedule-default-revision-v1";
  enabled: boolean | null;
}

export interface Overlap {
  schedule1_id: string;
  schedule2_id: string;
  /** The hub's English fallback; the web builds localized text from the fields below. */
  conflict_description: string;
  /** Days the windows share, Monday first (hubs before 11.0 omit these four). */
  days?: string[];
  /** The shared minutes on the first of `days`, "HH:MM" ("00:00" end = midnight). */
  start_time?: string | null;
  end_time?: string | null;
  /** The entry the hub shows during the overlap. */
  winner_id?: string | null;
}

/** The id an unsaved entry carries in a candidate validation. */
export const CANDIDATE_SCHEDULE_ID = "candidate";

export interface Gap {
  start_time: string;
  end_time: string;
  days: string[];
}

export interface ScheduleValidationResult {
  valid: boolean;
  overlaps: Overlap[];
  gaps: Gap[];
}

/** Mirrors `TemporaryOverride` in src/settings/service.py. */
export interface TemporaryOverrideStatus {
  active: boolean;
  page_id: string | null;
  // Null when the override is indefinite — it runs until it is cancelled
  // (issue #1787), which is what a manual-mode one-off message needs.
  expires_at: string | null;
  remaining_seconds: number | null;
  revert_mode: "schedule" | "blank" | "page" | null;
  revert_page_id: string | null;
  // Inline one-off content, set instead of page_id
  template?: string[] | null;
  line_metadata?: LineMetadata[] | null;
  device_type?: string | null;
  notes_wide?: number | null;
  notes_tall?: number | null;
  /** Panel only: rows × cols of characters. */
  grid_rows?: number | null;
  grid_cols?: number | null;
  /** H1: the display this answer is about (one override per display). */
  board_id?: string | null;
  /** H1: when this override run began; a replaced override has a new one. */
  started_at?: string | null;
}

/**
 * An override carries exactly one of `page_id` or `template`; the server
 * rejects both-or-neither with a 422. `duration_minutes` is optional —
 * omitting it makes the override indefinite.
 */
export type SetTemporaryOverrideRequest = {
  /** H1: the display to override; omit for the primary. */
  board_id?: string;
  duration_minutes?: number;
  revert_mode?: "schedule" | "blank" | "page";
  revert_page_id?: string;
} & (
  | { page_id: string; template?: never }
  | {
      page_id?: never;
      template: string[];
      line_metadata?: LineMetadata[];
      device_type?: string;
      notes_wide?: number;
      notes_tall?: number;
      /** Panel only (required for a panel): rows × cols of characters. */
      grid_rows?: number;
      grid_cols?: number;
    }
);

export interface ActiveScheduleResponse {
  /** H8 read-only instant and quiet-hours answer from the hub. */
  at?: string | null;
  silenced?: boolean;
  page_id: string | null;
  // When page_id is a collection, the member page the collection is currently
  // rendering on the board (issue #1513). Equals page_id for plain pages.
  resolved_page_id?: string | null;
  // Seconds until that collection may switch pages, so the client can re-poll
  // on the collection's own cadence instead of a fixed timer. Null when the
  // active reference can't rotate (plain page, or a single-page collection).
  resolved_next_check_seconds?: number | null;
  source: "schedule" | "manual" | "none";
  schedule_enabled: boolean;
  // Always present; null in manual mode, when there is no clock reading to
  // report and no per-board default to name.
  current_time: string | null;
  current_day: string | null;
  default_page_id: string | null;
  temporary_override: TemporaryOverrideStatus;
}

/**
 * What POST/PUT /v1/schedules answer with: the schedule, plus the non-fatal
 * page<->board size mismatches of issue #1245. `warnings` is always present
 * and empty when there is nothing to report — reads (GET, list) do not carry
 * it, because compatibility is computed against the payload being written.
 */
export interface ScheduleWriteResponse extends ScheduleEntry {
  warnings: string[];
}

/** DELETE /v1/schedules/{id} answers with the id it removed. */
export interface ScheduleDeleteResponse {
  id: string;
}

export type SilenceMode = "indicator" | "freeze" | "page";

export interface SilenceScheduleConfig {
  enabled: boolean;
  start_time: string;
  end_time: string;
  mode: SilenceMode;
  page_id: string | null;
  indicator_text: string | null;
  indicator_position: string | null;
  /** Hold sends refused during silence and show them when it ends (#1944). */
  show_queued_on_exit?: boolean;
  /**
   * Per-board overrides (issue #1788): board_id -> partial override. The keys
   * above are the install-wide default every board without an entry resolves
   * to. Read it through `resolveSilenceConfig` rather than indexing directly.
   */
  by_board?: Record<string, Partial<Omit<SilenceScheduleConfig, "by_board">>>;
}

export interface SilenceScheduleSettings {
  config?: Partial<SilenceScheduleConfig>;
}

/** Schedule re-enabling behavior for one board. */
export interface ScheduleBehaviorSettings {
  /**
   * When true, turning schedule mode back on leaves the board on its manual
   * page until the schedule reaches its next window, instead of repainting
   * the moment the toggle flips.
   */
  defer_on_reenable: boolean;
}

export const schedulesApi = {
  // Temporary override endpoints
  /** H1: one display's override; omitted board → the primary. */
  getTemporaryOverride: (boardId?: string | null) =>
    fetchApi<TemporaryOverrideStatus>(
      typeof boardId === "string" && boardId
        ? `/settings/temporary-override?board_id=${encodeURIComponent(boardId)}`
        : "/settings/temporary-override",
    ),
  setTemporaryOverride: (request: SetTemporaryOverrideRequest) =>
    fetchApi<TemporaryOverrideStatus>("/settings/temporary-override", {
      method: "POST",
      body: JSON.stringify(request),
    }),
  /** H1: cancel one display's override; omitted board → the primary. */
  clearTemporaryOverride: (boardId?: string | null) =>
    fetchApi<{ revert_mode: string | null }>(
      typeof boardId === "string" && boardId
        ? `/settings/temporary-override?board_id=${encodeURIComponent(boardId)}`
        : "/settings/temporary-override",
      { method: "DELETE" },
    ),
  // Schedule CRUD lives on /v1 (issue #1930): `/v1/schedules*` delegates to the
  // same handlers `/schedules*` does — including the sun-time enrichment and
  // the #1245 size warnings — so only the path moved.
  getSchedules: (boardId?: string) =>
    fetchApi<SchedulesResponse>(boardId ? `/v1/schedules?board_id=${encodeURIComponent(boardId)}` : "/v1/schedules"),

  createSchedule: (data: ScheduleCreate) =>
    fetchApi<ScheduleWriteResponse>("/v1/schedules", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  updateSchedule: (scheduleId: string, data: ScheduleUpdate) =>
    fetchApi<ScheduleWriteResponse>(`/v1/schedules/${scheduleId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  deleteSchedule: (scheduleId: string, expectedRevision?: string) =>
    fetchApi<ScheduleDeleteResponse>(
      `/v1/schedules/${scheduleId}${expectedRevision ? `?expected_revision=${encodeURIComponent(expectedRevision)}` : ""}`,
      {
        method: "DELETE",
      },
    ),

  /** H6 preview used by H8: renders cached data at the requested clock, never sends. */
  previewSchedulePage: (
    page: Page,
    at: string,
    boardId?: string,
    values?: Record<string, unknown>,
    missing?: string[],
  ) =>
    fetchApi<TemplateRenderResponse>("/templates/render", {
      method: "POST",
      body: JSON.stringify({
        template: page.template,
        line_metadata: page.line_metadata,
        device_type: page.device_type,
        notes_wide: page.notes_wide,
        notes_tall: page.notes_tall,
        grid_rows: page.grid_rows,
        grid_cols: page.grid_cols,
        canvases: page.canvases,
        board_id: boardId,
        preview: { at, data: "cached", ...(values ? { values } : {}), ...(missing ? { missing } : {}) },
      }),
    }),

  getActiveSchedule: (boardId?: string, at?: string) => {
    const query = new URLSearchParams();
    if (typeof boardId === "string" && boardId) query.set("board_id", boardId);
    if (at) query.set("at", at);
    return fetchApi<ActiveScheduleResponse>(`/schedules/active/page${query.size ? `?${query}` : ""}`);
  },

  /**
   * Overlaps and gaps. With `candidate`, the hub also checks that unsaved
   * entry (replacing `candidateId`, an edit) and stores nothing.
   */
  validateSchedules: (boardId?: string, candidate?: ScheduleCreate, candidateId?: string) =>
    fetchApi<ScheduleValidationResult>("/schedules/validate", {
      method: "POST",
      body: JSON.stringify({
        ...(boardId != null && { board_id: boardId }),
        ...(candidate && { candidate }),
        ...(candidateId && { candidate_id: candidateId }),
      }),
    }),

  // Both of these are per-board settings, so v1 puts them on the board rather
  // than on /schedules: `PATCH /v1/boards/{board}` calls the same
  // `ScheduleService.set_default_page` / `SettingsService.set_schedule_enabled`
  // (and the same page-exists 404) that the /schedules setters did. The
  // response widens from `{default_page_id}` / `{enabled}` to the whole
  // BoardDetail; no caller read the old body.
  setDefaultPage: async (pageId: string | null, boardId?: string, expectedRevision?: string) =>
    expectedRevision
      ? fetchApi<{ default_page_id: string | null; revision: string; edit_protocol: "schedule-default-revision-v1" }>(
          "/schedules/default-page",
          {
            method: "PUT",
            body: JSON.stringify({ page_id: pageId, board_id: boardId, expected_revision: expectedRevision }),
          },
        )
      : fetchApi<BoardDetail>(`/v1/boards/${boardPathSegment(boardId)}`, {
          method: "PATCH",
          body: JSON.stringify({ default_page_id: pageId }),
        }),

  setScheduleEnabled: (enabled: boolean, boardId?: string) =>
    fetchApi<BoardDetail>(`/v1/boards/${boardPathSegment(boardId)}`, {
      method: "PATCH",
      body: JSON.stringify({ schedule_enabled: enabled }),
    }),
  // Silence mode status (optional boardId reads that board's window).
  // boardId is only honored when it's a non-empty string: this wrapper is
  // handed to TanStack Query as a bare reference, which would otherwise pass
  // the query context as boardId (issue #1244).
  getSilenceStatus: (boardId?: string) =>
    fetchApi<SilenceStatus>(
      typeof boardId === "string" && boardId
        ? `/silence-status?board_id=${encodeURIComponent(boardId)}`
        : "/silence-status",
    ),

  // Discard the send a board is holding until silence ends (#1944).
  // Omitted board → the primary board.
  discardHeldSend: (boardId?: string) =>
    fetchApi<{ board_id: string; discarded: boolean }>(
      typeof boardId === "string" && boardId
        ? `/silence-queue?board_id=${encodeURIComponent(boardId)}`
        : "/silence-queue",
      { method: "DELETE" },
    ),

  // Silence schedule (system feature, not a plugin).
  // board_id targets one board (issue #1788); omitted writes the install-wide
  // layer. It goes in the BODY, mirroring PUT /settings/active-page.
  updateSilenceSchedule: (data: {
    enabled: boolean;
    start_time: string;
    end_time: string;
    mode?: "indicator" | "freeze" | "page";
    page_id?: string | null;
    indicator_text?: string | null;
    indicator_position?: string | null;
    show_queued_on_exit?: boolean;
    board_id?: string;
  }) =>
    fetchApi<{ config: Record<string, unknown>; board_id: string | null }>("/settings/silence-schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),

  // Per-board schedule behavior. Omitted boardId targets the primary board.
  // PUT takes a StrictBool server-side, so
  // a non-boolean is refused with 422 rather than coerced.
  getScheduleSettings: (boardId?: string) =>
    fetchApi<ScheduleBehaviorSettings>(
      typeof boardId === "string" && boardId
        ? `/schedules/settings?board_id=${encodeURIComponent(boardId)}`
        : "/schedules/settings",
    ),

  setScheduleSettings: (settings: ScheduleBehaviorSettings, boardId?: string) =>
    fetchApi<ScheduleBehaviorSettings>("/schedules/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...settings, ...(boardId ? { board_id: boardId } : {}) }),
    }),
};
