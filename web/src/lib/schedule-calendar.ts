/**
 * Utilities for transforming schedule entries to react-big-calendar events
 */

import {
  addDays,
  eachDayOfInterval,
  endOfDay,
  format,
  getDay,
  isSameDay,
  setHours,
  setMinutes,
  startOfWeek,
} from "date-fns";

import type { Collection, Page, ScheduleEntry, SilenceMode } from "./api";
import { isCollectionId } from "./api";

/**
 * The last moment of the 7-day week that begins at `weekStart`, whichever day
 * that is: the Schedule passes a Sunday, the editor timeline a Monday (BB-FP-19).
 */
function weekEndOf(weekStart: Date): Date {
  return endOfDay(lastDayOf(weekStart));
}

/** The last day of the 7-day week that begins at `weekStart`. */
function lastDayOf(weekStart: Date): Date {
  return addDays(weekStart, 6);
}

interface BaseCalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
}

export interface ScheduleEventResource {
  kind: "schedule";
  scheduleId: string;
  pageId: string;
  pageName: string;
  enabled: boolean;
  dayPattern: string;
  originalSchedule: ScheduleEntry;
  /** True when the event is one half of a midnight-split schedule */
  isMidnightSplit?: boolean;
  /** Which half of the split: "evening" ends at 00:00, "morning" starts at 00:00 */
  splitPart?: "evening" | "morning";
}

export interface SilenceEventResource {
  kind: "silence";
  mode: SilenceMode;
  indicatorText: string | null;
  /** Page name when mode === "page", otherwise null */
  pageName: string | null;
  /** Local-time HH:MM start/end as configured by the user (for display) */
  startTimeLocal: string;
  endTimeLocal: string;
  isMidnightSplit?: boolean;
  splitPart?: "evening" | "morning";
}

export interface ScheduleCalendarEvent extends BaseCalendarEvent {
  resource: ScheduleEventResource;
}

export interface SilenceCalendarEvent extends BaseCalendarEvent {
  resource: SilenceEventResource;
}

/**
 * Calendar event type for react-big-calendar. Discriminated on resource.kind.
 */
export type CalendarEvent = ScheduleCalendarEvent | SilenceCalendarEvent;

/**
 * Map of day names to day-of-week numbers (0 = Sunday, 1 = Monday, etc.)
 */
const DAY_NAME_TO_NUMBER: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

/**
 * Get weekday numbers (1-5 for Mon-Fri)
 */
const WEEKDAY_NUMBERS = [1, 2, 3, 4, 5];

/**
 * Get weekend numbers (0 for Sunday, 6 for Saturday)
 */
const WEEKEND_NUMBERS = [0, 6];

/**
 * All day numbers
 */
const ALL_DAY_NUMBERS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Parse time string "HH:MM" to hours and minutes
 */
function parseTime(time: string): { hours: number; minutes: number } {
  const [hours, minutes] = time.split(":").map(Number);
  return { hours, minutes };
}

/**
 * Apply a minute offset to an HH:MM time string, clamping to 00:00–23:59.
 */
function applyOffset(time: string, offsetMinutes: number): string {
  const { hours, minutes } = parseTime(time);
  const total = Math.max(0, Math.min(23 * 60 + 59, hours * 60 + minutes + offsetMinutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

/**
 * Resolve the HH:MM time for a schedule's start or end on a specific day.
 * Uses the per-day sun times map for sun-based schedules; falls back to
 * the resolved or stored time when location is not configured.
 */
function resolveTimeForDay(
  type: string | undefined,
  offset: number,
  fallback: string,
  dateStr: string,
  sunTimesMap?: Record<string, { sunrise: string; sunset: string }>,
): { hours: number; minutes: number } {
  if ((type === "sunrise" || type === "sunset") && sunTimesMap?.[dateStr]) {
    const base = type === "sunrise" ? sunTimesMap[dateStr].sunrise : sunTimesMap[dateStr].sunset;
    return parseTime(applyOffset(base, offset));
  }
  return parseTime(fallback);
}

/**
 * Get applicable day numbers for a schedule entry
 */
function getApplicableDays(schedule: ScheduleEntry): number[] {
  switch (schedule.day_pattern) {
    case "all":
      return ALL_DAY_NUMBERS;
    case "weekdays":
      return WEEKDAY_NUMBERS;
    case "weekends":
      return WEEKEND_NUMBERS;
    case "custom":
      return (schedule.custom_days || [])
        .map((day) => DAY_NAME_TO_NUMBER[day.toLowerCase()])
        .filter((num) => num !== undefined);
    default:
      return ALL_DAY_NUMBERS;
  }
}

/**
 * Check whether a date falls in an MM-DD range, handling year-boundary wrap.
 */
function mmddInRange(todayMMDD: string, startMMDD: string, endMMDD?: string | null): boolean {
  if (!endMMDD || endMMDD === startMMDD) return todayMMDD === startMMDD;
  if (startMMDD <= endMMDD) return startMMDD <= todayMMDD && todayMMDD <= endMMDD;
  return todayMMDD >= startMMDD || todayMMDD <= endMMDD;
}

/**
 * Decide whether a schedule applies on the given calendar day, accounting for
 * the recurrence type (weekly day-of-week, annual MM-DD, or one-off YYYY-MM-DD).
 */
function scheduleAppliesOnDay(schedule: ScheduleEntry, day: Date): boolean {
  const recurrence = schedule.recurrence_type || "weekly";
  if (recurrence === "annual_date") {
    if (!schedule.annual_date) return false;
    const mm = String(day.getMonth() + 1).padStart(2, "0");
    const dd = String(day.getDate()).padStart(2, "0");
    return mmddInRange(`${mm}-${dd}`, schedule.annual_date, schedule.annual_end_date);
  }
  if (recurrence === "one_off_date") {
    if (!schedule.one_off_date) return false;
    const iso = format(day, "yyyy-MM-dd");
    const end = schedule.one_off_end_date || schedule.one_off_date;
    return schedule.one_off_date <= iso && iso <= end;
  }
  return getApplicableDays(schedule).includes(getDay(day));
}

/**
 * Get page name by ID from pages array
 */
function getPageName(pageId: string, pages: Page[], collections?: Collection[]): string {
  if (isCollectionId(pageId) && collections) {
    const collection = collections.find((c) => c.id === pageId);
    return collection ? `${collection.name}` : pageId;
  }
  const page = pages.find((p) => p.id === pageId);
  return page?.name || pageId;
}

/**
 * Transform a single schedule entry into calendar events for a given week
 */
export function scheduleToCalendarEvents(
  schedule: ScheduleEntry,
  weekStart: Date,
  pages: Page[],
  collections?: Collection[],
  sunTimesMap?: Record<string, { sunrise: string; sunset: string }>,
): ScheduleCalendarEvent[] {
  const events: ScheduleCalendarEvent[] = [];
  const weekEnd = weekEndOf(weekStart);
  const daysInWeek = eachDayOfInterval({ start: weekStart, end: weekEnd });

  const pageName = getPageName(schedule.page_id, pages, collections);

  for (const day of daysInWeek) {
    if (!scheduleAppliesOnDay(schedule, day)) continue;

    const dateStr = format(day, "yyyy-MM-dd");

    // Resolve start/end times for this specific day using the per-day sun times map
    const startTime = resolveTimeForDay(
      schedule.start_type,
      schedule.start_sun_offset ?? 0,
      schedule.resolved_start_time || schedule.start_time,
      dateStr,
      sunTimesMap,
    );

    const rawEndFallback =
      schedule.resolved_end_time !== undefined ? (schedule.resolved_end_time ?? null) : (schedule.end_time ?? null);
    const resolvedEnd = rawEndFallback
      ? resolveTimeForDay(schedule.end_type, schedule.end_sun_offset ?? 0, rawEndFallback, dateStr, sunTimesMap)
      : null;
    // Entry ends are exclusive, but the hub reads an end of 23:59 (the latest
    // time the pickers offer) as "through the end of the day", the same as an
    // open-ended entry (END_OF_DAY in src/schedules/models.py), so it is drawn
    // to the end of the day and never rolls over midnight.
    const endTime = resolvedEnd && !(resolvedEnd.hours === 23 && resolvedEnd.minutes === 59) ? resolvedEnd : null;

    const isMidnightRollover = endTime
      ? endTime.hours < startTime.hours || (endTime.hours === startTime.hours && endTime.minutes <= startTime.minutes)
      : false;

    const eventStart = setMinutes(setHours(day, startTime.hours), startTime.minutes);

    if (isMidnightRollover && endTime) {
      // Split into two events at the midnight boundary
      const nextDay = addDays(day, 1);

      // For a repeating weekly schedule, the week's last day's morning
      // continuation wraps to this week's first day instead of next week's
      // (Saturday → Sunday on the Schedule, Sunday → Monday on the editor
      // timeline; BB-FP-19).
      // Date-specific (annual / one-off) events don't repeat, so the wrap
      // is just the actual next calendar day.
      const recurrence = schedule.recurrence_type || "weekly";
      const morningDay = recurrence === "weekly" && isSameDay(day, lastDayOf(weekStart)) ? weekStart : nextDay;

      // Evening part: start_time → end of day (23:59:59.999)
      // Use endOfDay instead of midnight-next-day so react-big-calendar
      // keeps the event within the same day column (RBC bug #2617)
      const eveningEnd = endOfDay(day);
      events.push({
        id: `${schedule.id}-${format(day, "yyyy-MM-dd")}-evening`,
        title: pageName,
        start: eventStart,
        end: eveningEnd,
        resource: {
          kind: "schedule",
          scheduleId: schedule.id,
          pageId: schedule.page_id,
          pageName,
          enabled: schedule.enabled,
          dayPattern: schedule.day_pattern,
          originalSchedule: schedule,
          isMidnightSplit: true,
          splitPart: "evening",
        },
      });

      // Morning part: midnight → end_time
      const morningStart = setMinutes(setHours(morningDay, 0), 0);
      const morningEnd = setMinutes(setHours(morningDay, endTime.hours), endTime.minutes);
      events.push({
        id: `${schedule.id}-${format(morningDay, "yyyy-MM-dd")}-morning`,
        title: pageName,
        start: morningStart,
        end: morningEnd,
        resource: {
          kind: "schedule",
          scheduleId: schedule.id,
          pageId: schedule.page_id,
          pageName,
          enabled: schedule.enabled,
          dayPattern: schedule.day_pattern,
          originalSchedule: schedule,
          isMidnightSplit: true,
          splitPart: "morning",
        },
      });
    } else {
      // Normal same-day event (open-ended or ending 23:59 — use end-of-day)
      const eventEnd = endTime ? setMinutes(setHours(day, endTime.hours), endTime.minutes) : endOfDay(day);
      events.push({
        id: `${schedule.id}-${format(day, "yyyy-MM-dd")}`,
        title: pageName,
        start: eventStart,
        end: eventEnd,
        resource: {
          kind: "schedule",
          scheduleId: schedule.id,
          pageId: schedule.page_id,
          pageName,
          enabled: schedule.enabled,
          dayPattern: schedule.day_pattern,
          originalSchedule: schedule,
        },
      });
    }
  }

  return events;
}

/**
 * Transform all schedule entries into calendar events for a given week
 */
export function schedulesToCalendarEvents(
  schedules: ScheduleEntry[],
  weekStart: Date,
  pages: Page[],
  collections?: Collection[],
  sunTimesMap?: Record<string, { sunrise: string; sunset: string }>,
): ScheduleCalendarEvent[] {
  const allEvents: ScheduleCalendarEvent[] = [];

  for (const schedule of schedules) {
    const events = scheduleToCalendarEvents(schedule, weekStart, pages, collections, sunTimesMap);
    allEvents.push(...events);
  }

  return allEvents;
}

/**
 * Resolved silence-schedule data ready for calendar rendering.
 * Times are already converted to the user's local timezone as HH:MM.
 */
export interface ResolvedSilenceSchedule {
  enabled: boolean;
  startTimeLocal: string;
  endTimeLocal: string;
  mode: SilenceMode;
  indicatorText: string | null;
  pageId: string | null;
}

/**
 * Synthesize calendar events for the silence schedule across the visible
 * week. Mirrors the midnight-split handling used for regular schedules so
 * a silence window like 22:00 → 06:00 shows as evening + morning halves.
 */
export function silenceToCalendarEvents(
  silence: ResolvedSilenceSchedule | null,
  weekStart: Date,
  pages: Page[],
): SilenceCalendarEvent[] {
  if (!silence || !silence.enabled) return [];
  const { hours: sH, minutes: sM } = parseTime(silence.startTimeLocal);
  const { hours: eH, minutes: eM } = parseTime(silence.endTimeLocal);
  // Same-time start/end means no silence window — render nothing.
  if (sH === eH && sM === eM) return [];

  const events: SilenceCalendarEvent[] = [];
  const weekEnd = weekEndOf(weekStart);
  const daysInWeek = eachDayOfInterval({ start: weekStart, end: weekEnd });
  const isMidnightRollover = eH < sH || (eH === sH && eM <= sM);
  const pageName =
    silence.mode === "page" && silence.pageId ? (pages.find((p) => p.id === silence.pageId)?.name ?? null) : null;

  const resourceBase = {
    kind: "silence" as const,
    mode: silence.mode,
    indicatorText: silence.indicatorText,
    pageName,
    startTimeLocal: silence.startTimeLocal,
    endTimeLocal: silence.endTimeLocal,
  };

  for (const day of daysInWeek) {
    const eventStart = setMinutes(setHours(day, sH), sM);

    if (isMidnightRollover) {
      // The week's last day's morning continuation wraps to its first day so
      // the event stays in the visible template view (same trick as regular
      // schedule midnight splits).
      const morningDay = isSameDay(day, lastDayOf(weekStart)) ? weekStart : addDays(day, 1);

      events.push({
        id: `silence-${format(day, "yyyy-MM-dd")}-evening`,
        title: "Silence",
        start: eventStart,
        end: endOfDay(day),
        resource: { ...resourceBase, isMidnightSplit: true, splitPart: "evening" },
      });

      const morningStart = setMinutes(setHours(morningDay, 0), 0);
      const morningEnd = setMinutes(setHours(morningDay, eH), eM);
      events.push({
        id: `silence-${format(morningDay, "yyyy-MM-dd")}-morning`,
        title: "Silence",
        start: morningStart,
        end: morningEnd,
        resource: { ...resourceBase, isMidnightSplit: true, splitPart: "morning" },
      });
    } else {
      const eventEnd = setMinutes(setHours(day, eH), eM);
      events.push({
        id: `silence-${format(day, "yyyy-MM-dd")}`,
        title: "Silence",
        start: eventStart,
        end: eventEnd,
        resource: { ...resourceBase },
      });
    }
  }

  return events;
}

/**
 * Get the start of the current week (Sunday)
 */
export function getCurrentWeekStart(): Date {
  return startOfWeek(new Date(), { weekStartsOn: 0 });
}

/**
 * Format a date range for the calendar header
 */
export function formatWeekRange(weekStart: Date): string {
  const weekEnd = weekEndOf(weekStart);
  const startMonth = format(weekStart, "MMMM");
  const endMonth = format(weekEnd, "MMMM");
  const year = format(weekStart, "yyyy");

  if (startMonth === endMonth) {
    return `${startMonth} ${format(weekStart, "d")}-${format(weekEnd, "d")}, ${year}`;
  }

  return `${format(weekStart, "MMMM d")} - ${format(weekEnd, "MMMM d")}, ${year}`;
}

/**
 * Format day pattern for display
 */
export function formatDayPattern(schedule: ScheduleEntry): string {
  if (schedule.recurrence_type === "annual_date" && schedule.annual_date) {
    return schedule.annual_end_date
      ? `${schedule.annual_date} – ${schedule.annual_end_date} (annual)`
      : `${schedule.annual_date} (annual)`;
  }
  if (schedule.recurrence_type === "one_off_date" && schedule.one_off_date) {
    return schedule.one_off_end_date
      ? `${schedule.one_off_date} – ${schedule.one_off_end_date}`
      : schedule.one_off_date;
  }
  switch (schedule.day_pattern) {
    case "all":
      return "Every day";
    case "weekdays":
      return "Weekdays";
    case "weekends":
      return "Weekends";
    case "custom":
      if (!schedule.custom_days || schedule.custom_days.length === 0) {
        return "No days selected";
      }
      return schedule.custom_days.map((d) => d.charAt(0).toUpperCase() + d.slice(1, 3)).join(", ");
    default:
      return "";
  }
}

/**
 * Number of brand colors available for schedule events.
 * Maps to CSS variables --schedule-color-0 through --schedule-color-5
 * defined in calendar.css with light/dark mode variants.
 */
const SCHEDULE_COLOR_COUNT = 6;

/**
 * Hash a string to a consistent integer
 */
function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return Math.abs(hash);
}

/**
 * Generate a consistent brand color for a schedule based on its ID.
 * Returns a CSS variable reference that adapts to light/dark mode.
 * Text/border color - optimized for contrast in each mode.
 */
export function getPageColor(pageId: string): string {
  const index = hashString(pageId) % SCHEDULE_COLOR_COUNT;
  return `var(--schedule-color-${index})`;
}

/**
 * Get a lighter version of the brand color for event backgrounds.
 * Returns a CSS variable reference that adapts to light/dark mode.
 */
export function getPageColorLight(pageId: string): string {
  const index = hashString(pageId) % SCHEDULE_COLOR_COUNT;
  return `var(--schedule-bg-${index})`;
}

/**
 * Check if an event is on a specific day
 */
export function isEventOnDay(event: CalendarEvent, date: Date): boolean {
  return isSameDay(event.start, date);
}

/**
 * Extract time from a date for pre-filling the schedule form
 */
export function extractTimeFromDate(date: Date): string {
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes();
  return `${hours}:${minutes.toString().padStart(2, "0")}`;
}

/**
 * Get the day name from a date
 */
export function getDayNameFromDate(date: Date): string {
  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  return dayNames[getDay(date)];
}
