import "@/styles/schedule-week.css";

import {
  Box,
  Button,
  DayChip,
  EmptyState,
  Flex,
  ListRow,
  ListRowGroup,
  Stack,
  Switch,
  Text,
  WeekCalendar,
  type WeekCalendarEntry,
  WeekCalendarInspector,
  WeekStrip,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { addDays, differenceInCalendarDays, format, isSameDay, startOfDay, startOfWeek } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { useLocale, useTranslations } from "@/i18n/translations";
import { api, type Collection, type Gap, isCollectionId, type Overlap, type Page, type ScheduleEntry } from "@/lib/api";
import {
  type ResolvedSilenceSchedule,
  schedulesToCalendarEvents,
  silenceToCalendarEvents,
} from "@/lib/schedule-calendar";
import { weeklyConflictRepair } from "@/lib/schedule-conflict-repair";

import { ScheduleAgenda, type ScheduleView, supportsDatedGaps, useSolarNote } from "./schedule-agenda";
import { ScheduleCopy } from "./schedule-copy";
import { useOverlapText } from "./schedule-entry-conflict";
import { ScheduleLookup } from "./schedule-lookup";
import { SchedulePagePreview } from "./schedule-page-preview";

interface Props {
  view: ScheduleView;
  /** Phone (07d `322:19169`): day chips first, the agenda next, week and lookup controls after it. */
  compact?: boolean;
  schedules: ScheduleEntry[];
  pages: Page[];
  collections: Collection[];
  boardId?: string;
  boardName?: string;
  timezone: string;
  defaultPageId?: string | null;
  gaps?: Gap[];
  overlaps?: Overlap[];
  silenceSchedule?: ResolvedSilenceSchedule | null;
  onEdit: (entry: ScheduleEntry) => void;
  onDelete: (id: string) => void;
  onToggleEnabled: (entry: ScheduleEntry, enabled: boolean) => void;
  onCreate: (start: Date, end: Date) => void;
  onSilenceClick: () => void;
  onRepair?: (entry: ScheduleEntry, startTime: string) => Promise<void>;
  /**
   * "Move or resize entries". A function is given the week the header names
   * (its Monday), so the drag grid draws that week and not another.
   */
  legacyCalendar?: React.ReactNode | ((weekStart: Date) => React.ReactNode);
  /** The Day/Week/List switcher, led into the one toolbar row (07d `322:9978`). */
  viewSwitcher?: React.ReactNode;
  /** Controls the frame does not draw but the page keeps (default page, issues; DD-W149), at the toolbar's right. */
  toolbarExtra?: React.ReactNode;
}
export function ScheduleWorkspace({
  view,
  compact = false,
  schedules,
  pages,
  collections,
  boardId,
  boardName,
  timezone,
  defaultPageId,
  gaps = [],
  overlaps = [],
  silenceSchedule,
  onEdit,
  onDelete,
  onToggleEnabled,
  onCreate,
  onSilenceClick,
  onRepair,
  legacyCalendar,
  viewSwitcher,
  toolbarExtra,
}: Props) {
  const t = useTranslations("schedule.agenda");
  const tSchedule = useTranslations("schedule");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const describeOverlap = useOverlapText(pages, collections);
  const [date, setDate] = useState(() => startOfDay(toZonedTime(new Date(), timezone)));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const lookupId = useId();
  // Monday-first, as 07d draws the week (`322:9978`, BB-FC-6). The app has no
  // first-day-of-week setting to defer to.
  const weekStart = startOfWeek(date, { weekStartsOn: 1 });
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  // A phone's day tray holds five days centred on the chosen one (07d
  // `322:19169`: "Thu 5 … Mon 9" in 358px); choosing an edge day moves it.
  const stripDays = compact ? [-2, -1, 0, 1, 2].map((offset) => addDays(date, offset)) : days;
  const column = (value: Date) => differenceInCalendarDays(startOfDay(value), weekStart);
  // "Mon 9", weekday first (07d day chips and week columns).
  const dayLabel = (day: Date) => `${day.toLocaleDateString(locale, { weekday: "short" })} ${day.getDate()}`;
  const needsSun = schedules.some(
    (entry) =>
      entry.start_type === "sunrise" ||
      entry.start_type === "sunset" ||
      entry.end_type === "sunrise" ||
      entry.end_type === "sunset",
  );
  const sun = useQuery({
    queryKey: ["schedule-sun-week", format(weekStart, "yyyy-MM-dd")],
    queryFn: () => api.getSunTimesWeek(format(weekStart, "yyyy-MM-dd")),
    enabled: needsSun,
    retry: false,
  });
  const sunTimesMap = sun.data?.location_configured ? sun.data.dates : undefined;
  const sunUnavailable = needsSun && (sun.isError || (!!sun.data && !sun.data.location_configured));
  const solarNote = useSolarNote();
  const current = useQuery({
    queryKey: ["schedule-agenda-active", boardId],
    queryFn: () => api.getActiveSchedule(boardId),
    refetchInterval: 30000,
  });
  const events = schedulesToCalendarEvents(schedules, weekStart, pages, collections, sunTimesMap);
  const silence = silenceSchedule?.enabled ? silenceToCalendarEvents(silenceSchedule, weekStart, pages) : [];
  const minute = (value: Date, day: Date) =>
    isSameDay(value, day) ? value.getHours() * 60 + value.getMinutes() : 1440;
  // An end at the end of the day (the calendar's 23:59:59.999) is midnight,
  // 1440, as the agenda says it: "12:00 AM", not "11:59 PM" (BB-C-6, B11).
  const endMinute = (value: Date, day: Date) => {
    const at = minute(value, day);
    return at === 1439 ? 1440 : at;
  };
  // A span that fills the day reads "All day" here as in the agenda (B11).
  const span = (start: number, end: number) =>
    start === 0 && end === 1440 ? t("allDay") : `${time(start)} – ${time(end)}`;
  const time = (value: number) =>
    new Date(2000, 0, 1, 0, value).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12: true });
  const entries: WeekCalendarEntry[] = events.map((event) => ({
    id: event.id,
    day: column(event.start),
    start: minute(event.start, event.start),
    end: endMinute(event.end, event.start),
    title: event.title,
    meta: [
      isCollectionId(event.resource.pageId) ? t("collection") : t("page"),
      solarNote(event.resource.originalSchedule, {
        sunUnavailable,
        formatTime: (hhmm) => time(Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))),
      }),
    ]
      .filter(Boolean)
      .join(" · "),
    conflict: (supportsDatedGaps(schedules) ? overlaps : []).some(
      (overlap) =>
        overlap.schedule1_id === event.resource.scheduleId || overlap.schedule2_id === event.resource.scheduleId,
    ),
    off: !event.resource.enabled,
  }));
  entries.push(
    ...silence.map((event) => ({
      id: event.id,
      day: column(event.start),
      start: minute(event.start, event.start),
      end: minute(event.end, event.start),
      title: t("silence"),
      kind: "silence" as const,
    })),
  );
  const defaultName =
    pages.find((page) => page.id === defaultPageId)?.name ??
    collections.find((collection) => collection.id === defaultPageId)?.name;
  const fallback = defaultName ?? t("noDefault");
  for (const [index, day] of days.entries()) {
    const dayName = day.toLocaleDateString("en-US", { weekday: "long" }).toLowerCase();
    for (const [gapIndex, gap] of (supportsDatedGaps(schedules) ? gaps : []).entries()) {
      if (!gap.days.some((name) => name.toLowerCase().slice(0, 3) === dayName.slice(0, 3))) continue;
      const toMinute = (value: string) => {
        const [hour, minutes] = value.split(":").map(Number);
        return hour * 60 + minutes;
      };
      const start = toMinute(gap.start_time);
      const end = toMinute(gap.end_time);
      if (end > start)
        entries.push({
          id: `gap-${index}-${gapIndex}`,
          day: index,
          start,
          end,
          title: `${t("gap")} · ${fallback}`,
          kind: "gap",
        });
    }
  }
  const selected = events.find((event) => event.id === selectedId);
  const selectedEntry = selected?.resource.originalSchedule;
  const conflict = selectedEntry
    ? (supportsDatedGaps(schedules) ? overlaps : []).find(
        (overlap) => overlap.schedule1_id === selectedEntry.id || overlap.schedule2_id === selectedEntry.id,
      )
    : undefined;
  const repairStart =
    selectedEntry && supportsDatedGaps(schedules) ? weeklyConflictRepair(selectedEntry, schedules, overlaps) : null;
  const today = toZonedTime(new Date(), timezone);
  const hasTimeline = schedules.length > 0 || silenceSchedule?.enabled;
  // Keep the chosen day chip on screen when the strip scrolls sideways (BB-C-3).
  const strip = useRef<HTMLDivElement>(null);
  const chosenDay = format(date, "yyyy-MM-dd");
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>('[aria-checked="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [chosenDay, view, lookupOpen]);
  const range = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", year: "numeric" }).formatRange(
    weekStart,
    addDays(weekStart, 6),
  );
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const lookupButton = (
    <Button
      variant="outline"
      aria-expanded={lookupOpen}
      aria-controls={lookupId}
      onClick={() => setLookupOpen(!lookupOpen)}
    >
      {lookupOpen && <ChevronLeft aria-hidden="true" />}
      {lookupOpen ? tCommon("back") : tSchedule("lookup.title")}
    </Button>
  );
  // 07d `322:9978`: ONE toolbar row — the view switcher and the bold range on
  // the left, Today on the right (BB-FC-6). The week arrows and "Which page
  // at…" are kept beside them (DD-W149).
  const controls = compact ? (
    // 07d `322:19169` draws nothing under the agenda; the tray moves the day,
    // so only what has no other home stays here (DD-W149, BB-FC-5).
    <Flex align="center" justify="end" gap="2" wrap>
      {toolbarExtra}
      {!lookupOpen && hasTimeline && !isSameDay(date, today) && (
        <Button variant="outline" onClick={() => setDate(startOfDay(today))}>
          {t("today")}
        </Button>
      )}
      {lookupButton}
    </Flex>
  ) : (
    <Flex role="toolbar" aria-label={tSchedule("title")} align="center" justify="between" gap="3" wrap>
      <Flex gap="3" align="center" wrap>
        {viewSwitcher}
        {!lookupOpen && hasTimeline && (
          <Flex gap="1" align="center">
            <Button size="icon" variant="ghost" aria-label={t("previous")} onClick={() => setDate(addDays(date, -7))}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Text size="lg" weight="semibold">
              {range}
            </Text>
            <Button size="icon" variant="ghost" aria-label={t("next")} onClick={() => setDate(addDays(date, 7))}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </Flex>
        )}
      </Flex>
      <Flex gap="2" align="center" wrap>
        {/* 07d draws no time zone line; the hub's zone shows only when it is
            not this browser's, the one case where times would read wrong. */}
        {timezone !== browserZone && (
          <Text size="sm" tone="muted" data-slot="schedule-timezone">
            {timezone}
          </Text>
        )}
        {toolbarExtra}
        {!lookupOpen && hasTimeline && (
          <Button variant="outline" onClick={() => setDate(startOfDay(today))}>
            {t("today")}
          </Button>
        )}
        {lookupButton}
      </Flex>
    </Flex>
  );
  return (
    <Stack gap="4">
      {!compact && controls}
      {!lookupOpen && view === "day" && hasTimeline && (
        <Box ref={strip} className="min-w-0">
          <WeekStrip
            // Kept on the scrolling pills (alpha.5 made the fixed-width tray
            // the default, BB-FC-4) until the FC-4 consume fits five days.
            variant="pills"
            aria-label={t("days")}
            value={format(date, "yyyy-MM-dd")}
            onValueChange={(value) => {
              const day = stripDays.find((candidate) => format(candidate, "yyyy-MM-dd") === value);
              if (day) setDate(day);
            }}
          >
            {stripDays.map((day) => (
              // Five two-digit dates ("Wed 18") need 8px sides to fit 358px;
              // the frame's 16 assumes one-digit dates (`322:19169`).
              <DayChip
                key={day.toISOString()}
                value={format(day, "yyyy-MM-dd")}
                className={compact ? "px-2" : undefined}
              >
                {dayLabel(day)}
              </DayChip>
            ))}
          </WeekStrip>
        </Box>
      )}
      {!lookupOpen && !supportsDatedGaps(schedules) && (gaps.length > 0 || overlaps.length > 0) && (
        <Text role="status" size="sm" tone="muted">
          {t("datedGapsUnavailable")}
        </Text>
      )}
      {/* A missing location is the Schedule page's banner, with its Settings link: said once (B12). */}
      {!lookupOpen && needsSun && sun.isError && (
        <Text role="status" size="sm" tone="muted">
          {t("sunUnavailable")}
        </Text>
      )}
      {lookupOpen ? (
        <Box id={lookupId} className="min-w-0">
          <ScheduleLookup
            key={boardId ?? "default"}
            boardId={boardId}
            pages={pages}
            collections={collections}
            timezone={timezone}
          />
        </Box>
      ) : (
        <Box className={selectedEntry ? "grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(20rem,1fr)]" : "min-w-0"}>
          <Stack gap="4" className="min-w-0">
            {schedules.length === 0 && (
              <EmptyState
                icon={Calendar}
                title={tSchedule("noSchedulesCreated")}
                description={defaultName ? t("gapUses", { name: defaultName }) : t("gapsNoDefault")}
                action={
                  <Stack gap="3" className="mx-auto w-full min-w-0 max-w-sm">
                    <SchedulePagePreview
                      pageId={defaultPageId}
                      pages={pages}
                      at={new Date().toISOString()}
                      boardId={boardId}
                      label={t("default")}
                    />
                    <Button
                      onClick={() => {
                        const start = new Date(date);
                        start.setHours(9, 0, 0, 0);
                        const end = new Date(date);
                        end.setHours(13, 0, 0, 0);
                        onCreate(start, end);
                      }}
                    >
                      {tSchedule("addSchedule")}
                    </Button>
                    <ScheduleCopy boardId={boardId} pages={pages} collections={collections} />
                  </Stack>
                }
                className="rounded-xl border bg-card py-10 [&>[data-slot=empty-state-action]]:w-full [&>[data-slot=empty-state-action]]:min-w-0"
              />
            )}
            {view === "calendar" && schedules.length > 0 ? (
              <>
                {legacy ? (
                  typeof legacyCalendar === "function" ? (
                    legacyCalendar(weekStart)
                  ) : (
                    legacyCalendar
                  )
                ) : (
                  // Narrow windows scroll the week sideways rather than squeeze seven
                  // columns: 60rem keeps a day ~130px, enough for an entry's name
                  // (at 40rem, 31 of 38 names were cut at 800px). Focusing an entry
                  // scrolls it in; the hour scale stays pinned (schedule-week.css).
                  <Box data-testid="schedule-week-scroll" className="min-w-0 overflow-x-auto overscroll-x-contain">
                    <WeekCalendar
                      aria-label={t("calendar")}
                      // Scheduled blocks and gaps read apart (styles/schedule-week.css).
                      className="schedule-week-grid min-w-[60rem]"
                      days={days.map((day) => ({
                        id: format(day, "yyyy-MM-dd"),
                        label: dayLabel(day),
                        name: day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" }),
                      }))}
                      entries={entries}
                      selectedId={selectedId}
                      startHour={entries.some((entry) => entry.start < 360) ? 0 : 6}
                      endHour={entries.some((entry) => entry.end > 1380) ? 24 : 23}
                      // 40px an hour leaves an hour-long block room for its name and kind.
                      hourHeight={40}
                      formatTime={time}
                      // "6 AM", not "6:00 AM" (07d `322:9978`).
                      formatHour={(hour) =>
                        new Date(2000, 0, 1, hour).toLocaleTimeString(locale, { hour: "numeric", hour12: true })
                      }
                      labels={{ conflict: t("overlap"), off: t("off") }}
                      now={
                        days.some((day) => isSameDay(day, today))
                          ? { day: column(today), minute: today.getHours() * 60 + today.getMinutes() }
                          : null
                      }
                      onSelect={(entry) => {
                        if (entry.kind === "silence") onSilenceClick();
                        else if (entry.kind !== "gap") setSelectedId(entry.id);
                      }}
                      onCreate={(range) => {
                        const start = new Date(days[range.day]);
                        start.setMinutes(range.start);
                        const end = new Date(days[range.day]);
                        end.setMinutes(range.end);
                        onCreate(start, end);
                      }}
                    />
                  </Box>
                )}
                {legacyCalendar && (
                  <Button variant="ghost" onClick={() => setLegacy(!legacy)}>
                    {legacy ? t("calendar") : t("legacy")}
                  </Button>
                )}
              </>
            ) : view === "calendar" || !hasTimeline ? null : (
              (view === "day" ? [date] : days).map((day) => (
                <ScheduleAgenda
                  key={day.toISOString()}
                  date={day}
                  schedules={schedules}
                  pages={pages}
                  collections={collections}
                  gaps={gaps}
                  overlaps={supportsDatedGaps(schedules) ? overlaps : []}
                  defaultPageId={defaultPageId}
                  silenceSchedule={silenceSchedule}
                  sunTimesMap={sunTimesMap}
                  sunUnavailable={sunUnavailable}
                  now={today}
                  activePageId={
                    current.data?.source === "schedule" && !current.data.temporary_override?.active
                      ? current.data.page_id
                      : null
                  }
                  onEdit={onEdit}
                  onSilenceClick={onSilenceClick}
                  // The phone's tray already names the day (07d `322:19169`).
                  showDate={!compact}
                />
              ))
            )}
          </Stack>
          {selectedEntry && (
            <WeekCalendarInspector
              title={selected!.title}
              description={`${span(minute(selected!.start, selected!.start), endMinute(selected!.end, selected!.start))} · ${boardName ?? ""}`}
              conflict={conflict ? describeOverlap(conflict, selectedEntry.id, schedules) : undefined}
              conflictActions={
                repairStart && onRepair ? (
                  <Stack gap="2">
                    <Button
                      variant="outline"
                      disabled={repairing}
                      onClick={async () => {
                        setRepairing(true);
                        try {
                          await onRepair(selectedEntry, repairStart);
                        } finally {
                          setRepairing(false);
                        }
                      }}
                    >
                      {t("repairStart", {
                        time: time(Number(repairStart.slice(0, 2)) * 60 + Number(repairStart.slice(3))),
                      })}
                    </Button>
                    <Text size="xs" tone="muted">
                      {t("repairRepeats")}
                    </Text>
                  </Stack>
                ) : undefined
              }
              preview={
                <SchedulePagePreview
                  pageId={selectedEntry.page_id}
                  pages={pages}
                  at={fromZonedTime(selected!.start, timezone).toISOString()}
                  boardId={boardId}
                  label={t("page")}
                />
              }
              actions={
                <Flex gap="2">
                  <Button variant="outline" onClick={() => onEdit(selectedEntry)}>
                    {t("edit")}
                  </Button>
                  <Button variant="ghost" onClick={() => onDelete(selectedEntry.id)}>
                    {t("delete")}
                  </Button>
                </Flex>
              }
            >
              <ListRowGroup>
                <ListRow title={t("page")} meta={selected!.title} />
                <ListRow title={t("display")} meta={boardName} />
                <ListRow
                  title={t("repeat")}
                  meta={tSchedule(
                    selectedEntry.recurrence_type === "annual_date"
                      ? "scheduleEntryForm.recurrenceAnnual"
                      : selectedEntry.recurrence_type === "one_off_date"
                        ? "scheduleEntryForm.recurrenceOneOff"
                        : "scheduleEntryForm.recurrenceWeekly",
                  )}
                />
                <ListRow
                  title={tSchedule("scheduleEntryForm.enabledLabel")}
                  trailing={
                    <Switch
                      checked={selectedEntry.enabled}
                      onCheckedChange={(enabled) => onToggleEnabled(selectedEntry, enabled)}
                      aria-label={tSchedule("toggleEnabledAriaLabel", { pageName: selected!.title })}
                    />
                  }
                />
              </ListRowGroup>
            </WeekCalendarInspector>
          )}
        </Box>
      )}
      {compact && controls}
    </Stack>
  );
}
