import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";

import { useLocale, useTranslations } from "@/i18n/translations";
import { api } from "@/lib/api";
import { scheduleTimezone } from "@/lib/schedule-timezone";

/**
 * When an edit was saved, the way Docs says it (UX-1-3): "just now", "2 min
 * ago" within the hour, "6:15 AM" today, "yesterday 7:16 AM", else
 * "Nov 20, 7:16 AM". One helper for every "Saved …" / "Draft saved …" the
 * editor shows; `editTimeTitle` is the full timestamp for a `title`.
 */
export interface EditTimeWords {
  justNow: () => string;
  minutesAgo: (count: number) => string;
  yesterday: (time: string) => string;
}

const MINUTE = 60_000;

function clock(date: Date, locale: string): string {
  return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatEditTime(
  at: Date | string,
  { locale, now = new Date(), words }: { locale: string; now?: Date; words: EditTimeWords },
): string {
  const date = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(date.getTime())) return typeof at === "string" ? at : "";
  const elapsed = now.getTime() - date.getTime();
  // A clock a little ahead of the hub's still reads "just now".
  if (elapsed < MINUTE) return words.justNow();
  if (elapsed < 60 * MINUTE) return words.minutesAgo(Math.floor(elapsed / MINUTE));
  const days = Math.round((startOfDay(now) - startOfDay(date)) / (24 * 60 * MINUTE));
  if (days === 0) return clock(date, locale);
  if (days === 1) return words.yesterday(clock(date, locale));
  return date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The full timestamp, for the `title` of a relative time. */
export function editTimeTitle(at: Date | string, locale: string): string {
  const date = typeof at === "string" ? new Date(at) : at;
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(locale, { dateStyle: "full", timeStyle: "short" });
}

/** The current time, re-read every `intervalMs`, so "2 min ago" keeps counting. */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/**
 * `formatEditTime` with the editor's words and a clock that keeps counting:
 * the same "2 min ago" / "yesterday 7:16 AM" for Sent and History as the
 * header's "Saved …" (UX-1-3, FABLE-2650).
 */
export function useFormatEditTime(): (at: Date | string) => string {
  const t = useTranslations("editorHeader");
  const locale = useLocale();
  const now = useNow();
  return useCallback(
    (at: Date | string) =>
      formatEditTime(at, {
        locale,
        now,
        words: {
          justNow: () => t("justNow"),
          minutesAgo: (count) => t("minutesAgo", { count }),
          yesterday: (time) => t("yesterday", { time }),
        },
      }),
    [t, locale, now],
  );
}

/**
 * The hub's zone (`general.timezone`), the clock every time that belongs to a
 * board is said on (F7-1): a Show now's end in the sheet, its toast, the
 * header and the state line, as the library card and the delete confirm say
 * it. Read under the Settings page's key, so a zone saved there refreshes
 * them; undefined until it is known.
 */
export function useHubTimezone(enabled = true): string | undefined {
  const settings = useQuery({ queryKey: ["all-settings"], queryFn: api.getAllSettings, enabled });
  return settings.data ? scheduleTimezone(settings.data.general?.timezone).zone : undefined;
}

/** "5:00 PM" for an instant on the hub's clock (this device's when `timezone` is unset). */
export function formatHubClock(at: Date, locale: string | undefined, timezone?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: timezone }).format(at);
  } catch {
    return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(at);
  }
}

/** This device's clock reads `at` differently from the hub's: a time on screen then says whose it is. */
export function hubClockDiffers(at: Date, timezone: string | undefined): boolean {
  if (!timezone) return false;
  return formatHubClock(at, "en-GB", timezone) !== formatHubClock(at, "en-GB");
}

/**
 * F8-6: a time on the hub's clock, said once with whose clock it is when this
 * device reads the instant differently ("9:06 PM (Den TV’s time)", as the
 * Show now sheet says it); the time alone where the two agree.
 */
export function formatBoardClock(
  at: Date,
  locale: string | undefined,
  timezone: string | undefined,
  board: string | null | undefined,
  suffix: (time: string, board: string) => string,
): string {
  const time = formatHubClock(at, locale, timezone);
  return board && hubClockDiffers(at, timezone) ? suffix(time, board) : time;
}
