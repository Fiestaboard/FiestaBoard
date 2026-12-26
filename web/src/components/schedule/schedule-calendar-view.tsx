import "react-big-calendar/lib/css/react-big-calendar.css";
import "react-big-calendar/lib/addons/dragAndDrop/styles.css";
import "@/styles/calendar.css";

import {
  Box,
  Button,
  Flex,
  Slider,
  Text,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { addDays, format, getDay, isSameDay, parse, startOfWeek } from "date-fns";
import { enUS } from "date-fns/locale/en-US";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, dateFnsLocalizer, Views } from "react-big-calendar";
import withDragAndDropImport, { type EventInteractionArgs } from "react-big-calendar/lib/addons/dragAndDrop";

import type { Collection, Overlap, Page, ScheduleEntry } from "@/lib/api";
import { api } from "@/lib/api";
import {
  type CalendarEvent,
  extractTimeFromDate,
  type ResolvedSilenceSchedule,
  schedulesToCalendarEvents,
  silenceToCalendarEvents,
} from "@/lib/schedule-calendar";

import { ScheduleEvent } from "./schedule-event";

// Setup the localizer with date-fns
const locales = {
  "en-US": enUS,
};

// Monday-first, as the Schedule's week header and Week view draw it: the grid
// and the header name the same seven days.
const WEEK_STARTS_ON = 1;
const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek: (date: Date) => startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON }),
  getDay,
  locales,
});

// The dragAndDrop addon is a Babel-compiled CJS file (`exports.default`).
// Vite 8 resolves a default import of CJS to `module.exports` itself (Node
// semantics — see the "Consistent CommonJS Interop" migration note), so the
// import is the `{ __esModule, default }` exports object there, while older
// bundlers hand us the unwrapped function. Calling the object sent the
// /schedule route chunk into React Router's reload-on-failed-module loop
// (#1381). Unwrap whichever shape we were given.
const withDragAndDrop = ((withDragAndDropImport as unknown as { default?: typeof withDragAndDropImport }).default ??
  withDragAndDropImport) as typeof withDragAndDropImport;

// Create DnD-enabled calendar
const DnDCalendar = withDragAndDrop<CalendarEvent>(Calendar);

// Day names for mobile navigation indicator, in the grid's (Monday-first) order
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Zoom presets: [label, px-per-hour, step-minutes, timeslots]
// step × timeslots = minutes per visual group.
// We keep step=15 at lower zoom levels (4 timeslots = 1 hour group) to limit
// DOM nodes. Only the highest levels drop to step=5 or step=1 where the grid
// is expanded enough to justify per-minute resolution.
const ZOOM_PRESETS: [string, number, number, number][] = [
  ["1×", 28, 15, 4], // compact — 7 px / slot
  ["2×", 48, 15, 4],
  ["3×", 72, 15, 4],
  ["4×", 100, 15, 4],
  ["6×", 150, 5, 3], // switch to 5-min grid
  ["8×", 240, 5, 3],
  ["12×", 360, 5, 3],
  ["16×", 480, 1, 1], // minute-level
  ["24×", 720, 1, 1],
];
const DEFAULT_ZOOM = 0;
const MAX_ZOOM = ZOOM_PRESETS.length - 1;
const ZOOM_STORAGE_KEY = "schedule-calendar-zoom";

/** What a drag or resize changes; a field left out is kept as stored. */
export interface ScheduleTimeChange {
  start_time?: string;
  end_time?: string | null;
}

interface ScheduleCalendarViewProps {
  /**
   * The first day (a Monday) of the week to draw: the week the Schedule's
   * header names, so a dated entry is moved in the week it is shown in.
   * Defaults to this week.
   */
  weekStart?: Date;
  schedules: ScheduleEntry[];
  pages: Page[];
  collections?: Collection[];
  overlaps?: Overlap[];
  silenceSchedule?: ResolvedSilenceSchedule | null;
  onEventClick: (schedule: ScheduleEntry) => void;
  onSlotSelect: (start: Date, end: Date) => void;
  /** A drop or resize, with the entry as drawn (its revision guards the write). */
  onEventTimeChange: (schedule: ScheduleEntry, change: ScheduleTimeChange) => void;
  /** A drop onto another day: refused, since only the clock times can change here. */
  onMoveRejected?: () => void;
  onSilenceClick?: () => void;
}

export function ScheduleCalendarView({
  weekStart: weekStartProp,
  schedules,
  pages,
  collections = [],
  overlaps = [],
  silenceSchedule = null,
  onEventClick,
  onSlotSelect,
  onEventTimeChange,
  onMoveRejected,
  onSilenceClick,
}: ScheduleCalendarViewProps) {
  // Track mobile state
  const [isMobile, setIsMobile] = useState(false);
  const [mobileStartDay, setMobileStartDay] = useState(0); // 0 = Sunday
  // Typed as HTMLElement (not HTMLDivElement) to satisfy Box's ref contract; only used as a ref target.
  const containerRef = useRef<HTMLElement>(null);

  // Zoom state – persisted to localStorage
  const [zoomIndex, setZoomIndex] = useState<number>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem(ZOOM_STORAGE_KEY);
      const n = saved !== null ? parseInt(saved, 10) : NaN;
      if (!isNaN(n) && n >= 0 && n < ZOOM_PRESETS.length) return n;
    }
    return DEFAULT_ZOOM;
  });

  useEffect(() => {
    localStorage.setItem(ZOOM_STORAGE_KEY, String(zoomIndex));
  }, [zoomIndex]);

  const [, hourHeight, zoomStep, zoomTimeslots] = ZOOM_PRESETS[zoomIndex];
  const slotHeight = Math.round(hourHeight / zoomTimeslots);

  const handleZoomIn = useCallback(() => setZoomIndex((i) => Math.min(i + 1, MAX_ZOOM)), []);
  const handleZoomOut = useCallback(() => setZoomIndex((i) => Math.max(i - 1, 0)), []);
  const handleSliderChange = useCallback((values: number[]) => setZoomIndex(values[0]), []);

  // Check for mobile viewport
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  // The host's week (dated entries only appear in theirs); keyed by day so a
  // fresh Date for the same week neither recomputes nor refetches.
  const weekKey = format(startOfWeek(weekStartProp ?? new Date(), { weekStartsOn: WEEK_STARTS_ON }), "yyyy-MM-dd");
  const weekStart = useMemo(() => parse(weekKey, "yyyy-MM-dd", new Date()), [weekKey]);

  // Calculate the date to show based on mobile navigation
  const displayDate = useMemo(() => {
    if (!isMobile) return weekStart;
    return addDays(weekStart, mobileStartDay);
  }, [weekStart, isMobile, mobileStartDay]);

  // Fetch sunrise/sunset times for today (used for slot markers)
  const [sunTimes, setSunTimes] = useState<{ sunrise: string | null; sunset: string | null } | null>(null);
  // Per-day sun times for the visible week (used for correct event positioning)
  const [sunTimesMap, setSunTimesMap] = useState<Record<string, { sunrise: string; sunset: string }> | undefined>(
    undefined,
  );
  useEffect(() => {
    const weekStartStr = format(weekStart, "yyyy-MM-dd");
    api
      .getSunTimes()
      .then((data) => {
        if (data.location_configured) {
          setSunTimes({ sunrise: data.sunrise, sunset: data.sunset });
        }
      })
      .catch(() => {
        /* ignore */
      });
    api
      .getSunTimesWeek(weekStartStr)
      .then((data) => {
        if (data.location_configured) {
          setSunTimesMap(data.dates);
        }
      })
      .catch(() => {
        /* ignore if location not configured or API unavailable */
      });
  }, [weekStart]);

  // Transform schedules to calendar events
  const events = useMemo(() => {
    const scheduleEvents = schedulesToCalendarEvents(schedules, weekStart, pages, collections, sunTimesMap);
    const silenceEvents = silenceToCalendarEvents(silenceSchedule, weekStart, pages);
    return [...scheduleEvents, ...silenceEvents];
  }, [schedules, weekStart, pages, collections, sunTimesMap, silenceSchedule]);

  // Get IDs of schedules that have overlaps
  const overlappingScheduleIds = useMemo(() => {
    const ids = new Set<string>();
    for (const overlap of overlaps) {
      ids.add(overlap.schedule1_id);
      ids.add(overlap.schedule2_id);
    }
    return ids;
  }, [overlaps]);

  // Handle event click
  const handleSelectEvent = useCallback(
    (event: CalendarEvent) => {
      if (event.resource.kind === "silence") {
        onSilenceClick?.();
        return;
      }
      onEventClick(event.resource.originalSchedule);
    },
    [onEventClick, onSilenceClick],
  );

  // Handle slot selection (clicking empty time)
  const handleSelectSlot = useCallback(
    ({ start, end }: { start: Date; end: Date }) => {
      onSlotSelect(start, end);
    },
    [onSlotSelect],
  );

  // Handle event drag (move) or resize
  const handleEventDropOrResize = useCallback(
    (kind: "drop" | "resize", { event, start, end }: EventInteractionArgs<CalendarEvent>) => {
      // Silence events are read-only — guard even though draggable/resizable
      // accessors should prevent this from firing.
      if (event.resource.kind === "silence") return;
      const startDate = new Date(start);
      const endDate = new Date(end);
      const orig = event.resource.originalSchedule;

      // Only the clock times are the calendar's to change. A drop on another
      // day would rewrite the original day's times (and, for a repeating
      // entry, every day's) while the entry stayed off the day it was dropped
      // on, so it is refused, out loud.
      if (!isSameDay(startDate, event.start)) {
        onMoveRejected?.();
        return;
      }

      const startTime = extractTimeFromDate(startDate);
      const endTime = extractTimeFromDate(endDate);

      if (event.resource.isMidnightSplit) {
        if (event.resource.splitPart === "evening") {
          // Evening part: end is always pinned to the midnight boundary.
          // Only the start time can be changed; the stored end is kept.
          onEventTimeChange(orig, { start_time: startTime });
        } else {
          // Morning part: start must stay at midnight (00:00)
          if (startTime !== "00:00") {
            return; // Revert – can't change midnight boundary
          }
          onEventTimeChange(orig, { end_time: endTime });
        }
        return;
      }
      // An open-ended entry is drawn to the end of the day. It stays
      // open-ended unless its end edge is what was dragged.
      const keepsOpenEnd = orig.end_time == null && (kind === "drop" || endDate.getTime() === event.end.getTime());
      onEventTimeChange(orig, keepsOpenEnd ? { start_time: startTime } : { start_time: startTime, end_time: endTime });
    },
    [onEventTimeChange, onMoveRejected],
  );
  const handleEventDrop = useCallback(
    (args: EventInteractionArgs<CalendarEvent>) => handleEventDropOrResize("drop", args),
    [handleEventDropOrResize],
  );
  const handleEventResize = useCallback(
    (args: EventInteractionArgs<CalendarEvent>) => handleEventDropOrResize("resize", args),
    [handleEventDropOrResize],
  );
  // Enter or Space on a focused entry opens it, as a click does.
  const handleKeyPressEvent = useCallback(
    (event: CalendarEvent, e: React.SyntheticEvent) => {
      const key = (e as React.KeyboardEvent).key;
      if (key !== "Enter" && key !== " ") return;
      e.preventDefault();
      handleSelectEvent(event);
    },
    [handleSelectEvent],
  );

  // Mobile navigation handlers
  const handlePrevDays = useCallback(() => {
    setMobileStartDay((prev) => Math.max(0, prev - 3));
  }, []);

  const handleNextDays = useCallback(() => {
    setMobileStartDay((prev) => Math.min(4, prev + 3)); // Max 4 so we show days 4-6 (Thu-Sat)
  }, []);

  // Custom event prop getter for styling
  const eventPropGetter = useCallback(
    (event: CalendarEvent) => {
      if (event.resource.kind === "silence") {
        return { className: "schedule-event schedule-event-silence" };
      }
      const isOverlapping = overlappingScheduleIds.has(event.resource.scheduleId);
      const isDisabled = !event.resource.enabled;

      return {
        className: `schedule-event ${isOverlapping ? "schedule-event-conflict" : ""} ${isDisabled ? "schedule-event-disabled" : ""}`,
      };
    },
    [overlappingScheduleIds],
  );

  // Custom slot prop getter: hover styling + sun time markers
  const slotPropGetter = useCallback(
    (slotDate: Date) => {
      const classes = ["schedule-slot"];
      if (sunTimes) {
        const slotH = slotDate.getHours();
        const slotM = slotDate.getMinutes();
        if (sunTimes.sunrise) {
          const [sunH, sunM] = sunTimes.sunrise.split(":").map(Number);
          if (slotH === sunH && Math.floor(slotM / zoomStep) * zoomStep === Math.floor(sunM / zoomStep) * zoomStep) {
            classes.push("sun-slot-sunrise");
          }
        }
        if (sunTimes.sunset) {
          const [sunH, sunM] = sunTimes.sunset.split(":").map(Number);
          if (slotH === sunH && Math.floor(slotM / zoomStep) * zoomStep === Math.floor(sunM / zoomStep) * zoomStep) {
            classes.push("sun-slot-sunset");
          }
        }
      }
      return { className: classes.join(" ") };
    },
    [sunTimes, zoomStep],
  );

  // Custom components - just the event renderer, no toolbar needed for template
  const components = useMemo(
    () => ({
      event: ScheduleEvent,
      toolbar: () => null,
    }),
    [],
  );

  // Full 24 hours
  const minTime = useMemo(() => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    return date;
  }, []);

  const maxTime = useMemo(() => {
    const date = new Date();
    date.setHours(23, 59, 59, 999);
    return date;
  }, []);

  // CSS variable overrides derived from current zoom level
  const calendarStyle = useMemo<React.CSSProperties>(
    () =>
      ({
        "--rbc-hour-height": `${hourHeight}px`,
        "--rbc-slot-height": `${slotHeight}px`,
      }) as React.CSSProperties,
    [hourHeight, slotHeight],
  );

  // Get visible days label for mobile
  const _visibleDaysLabel = useMemo(() => {
    const endDay = Math.min(mobileStartDay + 2, 6);
    return `${DAY_NAMES[mobileStartDay]} - ${DAY_NAMES[endDay]}`;
  }, [mobileStartDay]);

  return (
    <TooltipProvider>
      <Box className="schedule-calendar-wrapper flex flex-col sm:h-full">
        {/* Top bar: mobile day navigation (left) + zoom slider (right).
            flex-wrap: day nav + zoom together exceed narrow phone widths;
            wrapping drops the zoom control to its own line instead of
            pushing it off-screen. */}
        <Flex wrap align="center" justify="between" className="gap-y-1 mb-2 px-1">
          {/* Mobile day navigation */}
          {isMobile ? (
            <Flex align="center" gap="1">
              <Button
                variant="ghost"
                size="sm"
                onClick={handlePrevDays}
                disabled={mobileStartDay === 0}
                className="h-8 px-2"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Flex gap="1">
                {DAY_NAMES.map((day, idx) => (
                  <button
                    key={day}
                    onClick={() => setMobileStartDay(Math.min(idx, 4))}
                    className={`w-7 h-7 rounded-full text-xs font-medium transition-colors ${
                      idx >= mobileStartDay && idx < mobileStartDay + 3
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {day[0]}
                  </button>
                ))}
              </Flex>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleNextDays}
                disabled={mobileStartDay >= 4}
                className="h-8 px-2"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </Flex>
          ) : (
            <Box />
          )}

          {/* Zoom slider */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Flex align="center" gap="2" className="ml-auto">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleZoomOut}
                  disabled={zoomIndex === 0}
                  className="h-7 w-7 p-0"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </Button>
                <Slider
                  value={[zoomIndex]}
                  min={0}
                  max={MAX_ZOOM}
                  step={1}
                  onValueChange={handleSliderChange}
                  className="w-24"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleZoomIn}
                  disabled={zoomIndex === MAX_ZOOM}
                  className="h-7 w-7 p-0"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </Button>
                <Text as="span" weight="medium" tone="muted" className="text-[10px] w-8 tabular-nums">
                  {ZOOM_PRESETS[zoomIndex][0]}
                </Text>
              </Flex>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {zoomStep === 1 ? "1-minute grid" : `${zoomStep}-minute grid`}
            </TooltipContent>
          </Tooltip>
        </Flex>

        <Box
          ref={containerRef}
          className={`schedule-calendar-container flex-1 min-h-0 ${isMobile ? "schedule-calendar-mobile" : ""}`}
          data-start-day={mobileStartDay}
          style={calendarStyle}
        >
          <DnDCalendar
            localizer={localizer}
            events={events}
            startAccessor="start"
            endAccessor="end"
            date={displayDate}
            view={Views.WEEK}
            views={[Views.WEEK]}
            defaultView={Views.WEEK}
            onSelectEvent={handleSelectEvent}
            onSelectSlot={handleSelectSlot}
            onKeyPressEvent={handleKeyPressEvent}
            onEventDrop={handleEventDrop}
            onEventResize={handleEventResize}
            selectable
            resizable
            step={zoomStep}
            timeslots={zoomTimeslots}
            min={minTime}
            max={maxTime}
            eventPropGetter={eventPropGetter}
            slotPropGetter={slotPropGetter}
            components={components}
            toolbar={false}
            formats={{
              timeGutterFormat: (date: Date) =>
                zoomStep <= 5 ? format(date, "h:mma").toLowerCase() : format(date, "ha").toLowerCase(),
              eventTimeRangeFormat: ({ start, end }: { start: Date; end: Date }) =>
                `${format(start, "h:mm a")} - ${format(end, "h:mm a")}`,
              dayHeaderFormat: (date: Date) => format(date, "EEE"),
            }}
            tooltipAccessor={(event: CalendarEvent) =>
              `${event.title}\n${format(event.start, "h:mm a")} - ${format(event.end, "h:mm a")}`
            }
            draggableAccessor={(event: CalendarEvent) =>
              event.resource.kind !== "silence" && !event.resource.isMidnightSplit
            }
            resizableAccessor={(event: CalendarEvent) => event.resource.kind !== "silence"}
            longPressThreshold={150}
          />
        </Box>
      </Box>
    </TooltipProvider>
  );
}
