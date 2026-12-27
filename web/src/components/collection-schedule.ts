import { useQuery } from "@tanstack/react-query";

import { formatDays, formatWindow } from "@/components/ide/ide-format";
import { queryKeys } from "@/hooks/use-board";
import type { ScheduleEntry } from "@/lib/api";
import { api } from "@/lib/api";

type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * "40 min" / "1 hr" / "2 min 15 sec" in the reader's locale, from whole
 * seconds: each unit that is not zero, largest first (B14: never "135 sec").
 */
export function formatDurationLabel(seconds: number, locale: string): string {
  const whole = Math.max(0, Math.round(seconds));
  const parts = (
    [
      ["hour", Math.floor(whole / 3600)],
      ["minute", Math.floor((whole % 3600) / 60)],
      ["second", whole % 60],
    ] as const
  )
    .filter(([, amount]) => amount > 0)
    .map(([unit, amount]) =>
      new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(amount),
    );
  if (parts.length === 0)
    return new Intl.NumberFormat(locale, { style: "unit", unit: "second", unitDisplay: "short" }).format(0);
  return new Intl.ListFormat(locale, { type: "unit", style: "narrow" }).format(parts);
}

/** Every board's schedule entries (the hub answers "*" with all of them). */
export function useAllSchedules() {
  return useQuery({
    queryKey: queryKeys.schedules("*"),
    queryFn: () => api.getSchedules("*"),
    retry: false,
    staleTime: 60_000,
  });
}

/**
 * "Weekdays 6:00 AM–9:00 AM" for the enabled entries that schedule this
 * Collection (the first one, plus "+N more"), or null when none do.
 * `tIde` is the creatorIde namespace, which owns the day-pattern words.
 */
export function collectionScheduleSummary(
  collectionId: string,
  schedules: readonly ScheduleEntry[] | undefined,
  t: Translate,
  tIde: Translate,
  locale: string,
): string | null {
  const entries = (schedules ?? []).filter((entry) => entry.enabled && entry.page_id === collectionId);
  if (entries.length === 0) return null;
  const first = `${formatDays(entries[0], tIde, locale)} ${formatWindow(entries[0], locale)}`;
  return entries.length > 1 ? t("scheduleSummaryMore", { summary: first, count: entries.length - 1 }) : first;
}
