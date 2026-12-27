import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Box,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Flex,
  Heading,
  Label,
  PageCard,
  PageHeader,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Stack,
  Switch,
  Text,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, AlertTriangle, Calendar as CalendarIcon, MapPin, Plus } from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";

import { useCurrentBoard } from "@/components/current-board-context";
import { defaultScheduleView, type ScheduleView } from "@/components/schedule/schedule-agenda";
import type { ScheduleTimeChange } from "@/components/schedule/schedule-calendar-view";
import { ScheduleEntryAdapter as ScheduleEntryForm } from "@/components/schedule/schedule-entry-adapter";
import { ScheduleEntryConflict, useOverlapText } from "@/components/schedule/schedule-entry-conflict";
import { ScheduleWorkspace } from "@/components/schedule/schedule-workspace";
import { type ScheduleFormHandle, useScheduleEditorBridge } from "@/components/schedule-editor-bridge-context";
import { FlatPage } from "@/components/section-shell";
import { UnsavedSettingsGuard } from "@/components/settings/unsaved-settings-guard";
import Link from "@/components/smart-link";
import { useBelowRail } from "@/hooks/use-below-rail";
import { queryKeys } from "@/hooks/use-board";
import { useCollections } from "@/hooks/use-board";
import { useFormatPreferences } from "@/hooks/use-format-preferences";
import { useRouter, useSearchParams } from "@/hooks/use-router";
import { useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import {
  api,
  type DayPattern,
  isCollectionId,
  type ScheduleCreate,
  type ScheduleEntry,
  type ScheduleUpdate,
  type SilenceMode,
} from "@/lib/api";
import { ApiError } from "@/lib/api/core";
import { collectionFitsBoard, pagesCompatibleWithBoard } from "@/lib/board-dimensions";
import { useDocumentTitle } from "@/lib/document-title";
import { extractTimeFromDate, getDayNameFromDate, type ResolvedSilenceSchedule } from "@/lib/schedule-calendar";
import { orderScheduleDays } from "@/lib/schedule-overlap";
import { scheduleTimezone } from "@/lib/schedule-timezone";
import { resolveSilenceConfig } from "@/lib/silence-config";
import { utcToLocalTime } from "@/lib/timezone-utils";
import { cn } from "@/lib/utils";

// Lazy load ScheduleCalendarView since it includes react-big-calendar (~150KB+)
const ScheduleCalendarViewLazy = lazy(() =>
  import("@/components/schedule").then((mod) => ({ default: mod.ScheduleCalendarView })),
);
function ScheduleCalendarView(props: React.ComponentProps<typeof ScheduleCalendarViewLazy>) {
  return (
    <Suspense
      fallback={
        <Stack gap="4">
          <Skeleton className="h-96 w-full" />
        </Stack>
      }
    >
      <ScheduleCalendarViewLazy {...props} />
    </Suspense>
  );
}

type ViewMode = ScheduleView;

function subscribeScheduleWidth(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}
function scheduleWidth() {
  return window.innerWidth;
}

const SCHEDULE_VIEW_MODE_KEY = "schedule-view-mode";
/** The owner of a form opened before any display loaded: the primary, by definition. */
const PRIMARY_OWNER = "@primary";
/** A form not yet bound to a display (opened before the displays loaded). */
const UNBOUND_OWNER = "@unbound";

/** Pre-fill for the entry form, from a calendar slot, the AI drawer, or the URL. */
interface PrefillData {
  startTime?: string;
  endTime?: string;
  dayPattern?: DayPattern;
  customDays?: string[];
  pageId?: string;
}

/**
 * Read the `prefill_*` query params the AI drawer sets when it navigates here
 * from another page. Returns null when there is nothing to prefill.
 */
function readUrlPrefill(searchParams: URLSearchParams): PrefillData | null {
  const pageId = searchParams.get("prefill_page_id");
  const startTime = searchParams.get("prefill_start");
  if (!pageId && !startTime) return null;

  const rawDayPattern = searchParams.get("prefill_days");
  const dayPattern: DayPattern | undefined =
    rawDayPattern === "all" ||
    rawDayPattern === "weekdays" ||
    rawDayPattern === "weekends" ||
    rawDayPattern === "custom"
      ? rawDayPattern
      : undefined;

  return {
    pageId: pageId ?? undefined,
    startTime: startTime ?? undefined,
    endTime: searchParams.get("prefill_end") ?? undefined,
    dayPattern,
  };
}
const NO_DEFAULT_PAGE = "__none__";

export default function SchedulePage() {
  const t = useTranslations("schedule");
  const tMeta = useTranslations("metadata");
  // The tab names the screen (2.4.2).
  useDocumentTitle(tMeta("titleFormat", { name: t("title") }));
  const tCommon = useTranslations("common");
  const tAgenda = useTranslations("schedule.agenda");
  const tDays = useTranslations("daySelector");
  const tIntegrations = useTranslations("integrations");
  const belowRail = useBelowRail();
  const queryClient = useQueryClient();

  // The breakpoint chooses a default until the reader explicitly chooses a view.
  const [preferredView, setPreferredView] = useState<ViewMode | null>(() => {
    const saved = typeof window === "undefined" ? null : localStorage.getItem(SCHEDULE_VIEW_MODE_KEY);
    return saved === "list" || saved === "calendar" || saved === "day" ? saved : null;
  });
  const width = useSyncExternalStore(subscribeScheduleWidth, scheduleWidth, () => 900);
  // A phone shows the Day agenda only (07d draws Day and the entry sheet at
  // 390; a seven-column week is unreadable there, BB-C-4).
  const viewMode = belowRail ? "day" : (preferredView ?? defaultScheduleView(width));
  const setViewMode = (value: ViewMode) => {
    setPreferredView(value);
    localStorage.setItem(SCHEDULE_VIEW_MODE_KEY, value);
  };
  // Handle URL params set by the AI drawer when navigating from outside. Read
  // once, in a state initializer rather than a mount effect: the effect version
  // rendered the page without the form and then popped it open
  // (react-hooks/set-state-in-effect, issue #1568).
  const router = useRouter();
  const searchParams = useSearchParams();
  const [urlPrefill] = useState(() => readUrlPrefill(searchParams));

  const [showForm, setShowForm] = useState(urlPrefill !== null);
  const [editingSchedule, setEditingSchedule] = useState<ScheduleEntry | null>(null);
  const [deleteScheduleId, setDeleteScheduleId] = useState<string | null>(null);
  const deleteRevision = useRef<string | undefined>(undefined);

  // The open draft is protected: every way out of the sheet (X, Escape, an
  // outside click, Cancel, another entry, the AI bridge, a route change, a
  // reload) asks Keep editing / Discard while it differs from what it
  // opened with. A clean draft closes at once.
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  const handleDirtyChange = useCallback((dirty: boolean) => {
    draftDirtyRef.current = dirty;
    setDraftDirty(dirty);
  }, []);
  /** What Discard goes on to do (close, or open another entry); null while nothing is asked. */
  const [pendingDiscard, setPendingDiscard] = useState<(() => void) | null>(null);
  const pendingDiscardRef = useRef(false);
  const askDiscard = useCallback((next: () => void) => {
    pendingDiscardRef.current = true;
    setPendingDiscard(() => next);
  }, []);
  const settleDiscard = useCallback(() => {
    pendingDiscardRef.current = false;
    setPendingDiscard(null);
  }, []);
  /** Bumped per opened form: a save completes only the form it was sent from. */
  const formGeneration = useRef(0);
  const editingIdRef = useRef<string | null>(null);
  /** The AI walkthrough opened this form; it may close it without asking. */
  const bridgeOwned = useRef(false);
  /** The display the open form belongs to: never saved or deleted under another. */
  const openedOnBoard = useRef<{ id: string | undefined; name: string | undefined }>({
    id: UNBOUND_OWNER,
    name: undefined,
  });
  /**
   * The primary when the form / delete confirmation opened. An entry with no
   * board_id is the default slot's, i.e. the primary's: if the primary changes
   * it is no longer the selected display's entry (P1 reviews of 84f6e6de /
   * 945a861b). Residual: a change the client never sees needs a server-side
   * ownership + revision check.
   */
  const openedPrimary = useRef<string | undefined>(undefined);
  const deletePrimary = useRef<{ primary: string | undefined; slot: boolean }>({ primary: undefined, slot: false });
  /** The display a delete confirmation was asked on (workspace or sheet). */
  const deleteFrom = useRef<{ id: string | undefined; name: string | undefined }>({ id: undefined, name: undefined });
  /** Entries with a delete in flight: locked, and not reopened until it answers. */
  const [pendingDeletes, setPendingDeletes] = useState<ReadonlySet<string>>(() => new Set());

  // Board selection is shared app-wide via the sidebar selector so Schedule and
  // Dashboard stay in sync and the choice persists across reloads (#1248).
  const {
    currentBoardId,
    currentBoard,
    boards,
    isLoading: displaysLoading = false,
    isError: displaysFailed = false,
  } = useCurrentBoard();
  // No write goes out while the display list is unknown: an unscoped write
  // would land on the default display whatever is selected. Unknown means
  // still loading, or the read failed; a list that loaded empty is an install
  // with no displays, whose entries go to the default slot as before
  // (FABLE-2717 S1: "none" was treated as "loading" forever).
  const displaysUnknown = boards.length === 0 && (displaysLoading || displaysFailed);
  // Single-board installs hit the unscoped (default-board) endpoints exactly as
  // before; only multi-board installs scope requests by the selected board id.
  const effectiveBoardId = boards.length > 1 ? currentBoardId || undefined : undefined;
  // Read by callbacks that outlive a render (the bridge, openForm).
  const effectiveBoardIdRef = useRef(effectiveBoardId);
  /**
   * The display a request lands on, independent of API scoping: an unscoped
   * request goes to the primary (boards[0]). A form opened before any display
   * loaded belongs to "the primary", whatever its id turns out to be (round-2
   * review: a single-board draft must stay savable when a second display
   * appears with the same one selected).
   */
  const ownerOf = (scoped: string | undefined, primary: string | undefined) => scoped ?? primary ?? UNBOUND_OWNER;
  const primaryIdRef = useRef(boards[0]?.id);
  const sameOwner = (a: string | undefined, b: string | undefined) => {
    const primary = primaryIdRef.current;
    const norm = (owner: string | undefined) => (owner === PRIMARY_OWNER ? primary : owner);
    return norm(a) === norm(b);
  };
  const currentBoardNameRef = useRef(currentBoard?.name);
  /**
   * What the repair's Undo checks when it is clicked (reviews of ecb55bc4 and
   * 3b6438a5). Its toast outlives this page (the toast host is app-wide), so
   * the snapshot is synchronised at commit (a layout effect: no click can land
   * between a committed display change and this update) and says whether the
   * page is still mounted; a page that left takes its Undo toasts with it.
   */
  const undoLive = useRef({ mounted: false, boards, scoped: effectiveBoardId, unknown: displaysUnknown });
  const undoToasts = useRef(new Set<string | number>());
  useLayoutEffect(() => {
    undoLive.current.boards = boards;
    undoLive.current.scoped = effectiveBoardId;
    undoLive.current.unknown = displaysUnknown;
  });
  useLayoutEffect(() => {
    const live = undoLive.current;
    const shown = undoToasts.current;
    live.mounted = true;
    return () => {
      live.mounted = false;
      for (const id of shown) toast.dismiss(id);
      shown.clear();
    };
  }, []);
  const pendingDeletesRef = useRef(pendingDeletes);
  const editingScheduleRef = useRef(editingSchedule);
  const tRef = useRef(t);
  useEffect(() => {
    effectiveBoardIdRef.current = effectiveBoardId;
    primaryIdRef.current = boards[0]?.id;
    editingScheduleRef.current = editingSchedule;
    // A form opened outside openForm (URL prefill: Pages' "Add to Schedule",
    // the AI drawer) belongs to the display selected when it opened: bound
    // here once the displays are known (no switch is possible before then).
    // Same for anything opened before the displays were known: it belongs to
    // the display then selected (a remembered secondary included), pinned to
    // that id — never "whichever is primary later" (reviews of 599ca548/4dc87c01).
    if (boards.length > 0) {
      const named = (id: string) => ({ id, name: boards.find((entry) => entry.id === id)?.name });
      const unbound = (id: string | undefined) => id === UNBOUND_OWNER || id === PRIMARY_OWNER;
      // An existing entry came from the unscoped (default display's) list: it
      // is that display's (or its own board_id's), never the remembered
      // selection's (review of 0f7871cb). Likewise a delete confirmation.
      if (unbound(openedOnBoard.current.id)) {
        openedOnBoard.current = editingIdRef.current
          ? named(editingScheduleRef.current?.board_id || boards[0].id)
          : { id: ownerOf(effectiveBoardId, boards[0]?.id), name: currentBoard?.name };
      }
      if (unbound(deleteFrom.current.id)) deleteFrom.current = named(boards[0].id);
      if (openedPrimary.current === undefined) openedPrimary.current = boards[0].id;
      if (deletePrimary.current.primary === undefined) deletePrimary.current.primary = boards[0].id;
    }
    currentBoardNameRef.current = currentBoard?.name;
    pendingDeletesRef.current = pendingDeletes;
    tRef.current = t;
  });

  // Pre-fill data when creating from calendar slot selection or AI navigation
  const [prefillData, setPrefillData] = useState<PrefillData | null>(urlPrefill);

  // Register with the schedule editor bridge so the AI drawer can open the
  // form directly when the user is already on this page.
  const { register, unregister } = useScheduleEditorBridge();
  // A fresh key per opened form so nothing from a previous edit lingers in
  // the fields.
  const [formInstance, setFormInstance] = useState(0);
  const formRef = useRef<ScheduleFormHandle | null>(null);

  const openForm = useCallback((entry: ScheduleEntry | null, prefill: PrefillData | null, bridge = false) => {
    if (entry && pendingDeletesRef.current.has(entry.id)) {
      toast.error(tRef.current("entryBeingDeleted"));
      return;
    }
    openedPrimary.current = primaryIdRef.current;
    openedOnBoard.current = {
      id: ownerOf(effectiveBoardIdRef.current, primaryIdRef.current),
      name: currentBoardNameRef.current,
    };
    formGeneration.current += 1;
    editingIdRef.current = entry?.id ?? null;
    bridgeOwned.current = bridge;
    draftDirtyRef.current = false;
    setDraftDirty(false);
    setEditingSchedule(entry);
    setPrefillData(prefill);
    setFormInstance((n) => n + 1);
    setShowForm(true);
  }, []);
  const closeForm = useCallback(() => {
    editingIdRef.current = null;
    bridgeOwned.current = false;
    draftDirtyRef.current = false;
    setDraftDirty(false);
    setShowForm(false);
    setEditingSchedule(null);
    setPrefillData(null);
  }, []);
  /** Run `next` now, or once the user agrees to drop the changed draft. */
  const guarded = useCallback(
    (next: () => void) => {
      if (draftDirtyRef.current) askDiscard(next);
      else next();
    },
    [askDiscard],
  );

  useEffect(() => {
    // The walkthrough never writes into, replaces or closes the user's own
    // changed draft: an open asks first (and lends no form meanwhile), a close
    // leaves it alone.
    const userDraft = () => draftDirtyRef.current && !bridgeOwned.current;
    register({
      openEmpty: () => {
        const open = () => openForm(null, null, true);
        if (userDraft()) askDiscard(open);
        else open();
      },
      openEntry: (scheduleId) => {
        // The list query is declared further down; read the cache instead.
        // Only the current display's own list: never another display's entry.
        const entry = queryClient
          .getQueryData<{ schedules?: ScheduleEntry[] }>(["schedules", effectiveBoardIdRef.current ?? "default"])
          ?.schedules?.find((s) => s.id === scheduleId);
        if (!entry) return;
        // Staged on this display: if the display changes before it runs (the
        // user answering a discard question meanwhile), it does not run.
        const stagedOn = ownerOf(effectiveBoardIdRef.current, primaryIdRef.current);
        const open = () => {
          if (!sameOwner(stagedOn, ownerOf(effectiveBoardIdRef.current, primaryIdRef.current))) return;
          openForm(entry, null, true);
        };
        if (userDraft()) askDiscard(open);
        else open();
      },
      close: () => {
        if (!userDraft()) closeForm();
      },
      // Never the user's own changed draft — not while asking, and not after
      // they chose Keep editing (follow-up review of 54964fadb).
      getForm: () => (pendingDiscardRef.current || userDraft() ? null : formRef.current),
    });
    return () => unregister();
  }, [register, unregister, queryClient, openForm, closeForm, askDiscard]);

  // The AI drawer navigates here with prefill_* query params. `urlPrefill` was
  // read in the state initializer above; all that is left is scrubbing the
  // params from the URL, which has to stay in an effect because navigating
  // during render is not allowed.
  useEffect(() => {
    if (urlPrefill) {
      router.replace("/schedule", { scroll: false });
    }
  }, [urlPrefill, router]);

  // Fetch schedules (scoped by board when multi-board). keepPreviousData holds
  // the outgoing board's list on screen while the new board's loads, so
  // switching boards plays the slide transition instead of collapsing the
  // whole page to a skeleton and replaying its entrance animation.
  // The previous display's list is never shown (or acted on) under the newly
  // chosen display's name while its own list loads (follow-up review of
  // 54964fadb): a held placeholder is treated as still loading.
  const {
    data: loadedSchedules,
    isLoading: listLoading,
    isPlaceholderData: showingPreviousBoard,
  } = useQuery({
    queryKey: ["schedules", effectiveBoardId ?? "default"],
    queryFn: () => api.getSchedules(effectiveBoardId || undefined),
    placeholderData: keepPreviousData,
  });
  const schedulesData = showingPreviousBoard ? undefined : loadedSchedules;
  // Only the first load collapses the page to a skeleton. While a newly chosen
  // display's list loads, the page (and an open sheet, with its draft and
  // guard) stays mounted so the switch slides instead of remounting; only the
  // workspace waits, and the board-level controls are unavailable.
  const isLoading = listLoading;
  const switchingDisplay = showingPreviousBoard;

  // Fetch pages for form
  const { data: pagesData } = useQuery({
    queryKey: ["pages"],
    queryFn: api.getPages,
  });

  // Fetch collections for form
  const { data: collectionsData } = useCollections();
  const describeOverlap = useOverlapText(pagesData?.pages ?? [], collectionsData?.collections ?? []);
  const { formatTime } = useFormatPreferences();

  // Fetch location settings (needed for sunrise/sunset schedule resolution)
  const { data: locationData } = useQuery({
    queryKey: ["location-settings"],
    queryFn: api.getLocationSettings,
  });

  // Fetch validation (scoped by board)
  const { data: validation } = useQuery({
    queryKey: ["schedules", "validation", effectiveBoardId ?? "default"],
    queryFn: () => api.validateSchedules(effectiveBoardId || undefined),
    enabled: (schedulesData?.schedules.length || 0) > 0,
    placeholderData: keepPreviousData,
  });

  // Fetch silence schedule + user timezone so we can render the silence window
  // as a read-only overlay on the calendar/list views. Reuses the same query
  // key as the settings page so a save there refreshes both pages.
  const { data: allSettings } = useQuery({
    queryKey: ["all-settings"],
    queryFn: api.getAllSettings,
  });

  const timezoneInfo = scheduleTimezone(allSettings?.general?.timezone);
  const timezone = timezoneInfo.zone;
  const resolvedSilenceSchedule = useMemo<ResolvedSilenceSchedule | null>(() => {
    // Silence settings are board-scoped even for single-board installs.
    const config = resolveSilenceConfig(allSettings?.silence_schedule?.config, currentBoardId || undefined);
    if (!config || !config.start_time || !config.end_time) return null;
    const startLocal = utcToLocalTime(config.start_time, timezone);
    const endLocal = utcToLocalTime(config.end_time, timezone);
    if (!startLocal || !endLocal) return null;
    const rawMode = (config.mode as string | undefined) ?? "indicator";
    const mode: SilenceMode = rawMode === "freeze" || rawMode === "page" ? rawMode : "indicator";
    return {
      enabled: !!config.enabled,
      startTimeLocal: startLocal,
      endTimeLocal: endLocal,
      mode,
      indicatorText: config.indicator_text ?? null,
      pageId: config.page_id ?? null,
    };
  }, [allSettings, currentBoardId, timezone]);

  const handleSilenceClick = useCallback(() => {
    router.push("/settings?section=scheduling#silence-schedule");
  }, [router]);

  // Toggle schedule (per board when multi-board)
  const toggleSchedule = useMutation({
    mutationFn: (enabled: boolean) => api.setScheduleEnabled(enabled, effectiveBoardId || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      toast.success(schedulesData?.enabled ? t("toastScheduleDisabled") : t("toastScheduleEnabled"));
    },
    onError: () => {
      toast.error(t("toastToggleFailed"));
    },
  });

  // BB-C-1: a save that leaves the entry overlapping another one is not a
  // plain success. Ask the hub (after the write) and say which entry shows.
  const announceSaved = async (saved: ScheduleEntry, savedMessage: string) => {
    try {
      const { overlaps } = await api.validateSchedules(effectiveBoardId || undefined);
      const mine = overlaps.filter((item) => item.schedule1_id === saved.id || item.schedule2_id === saved.id);
      if (mine.length) {
        const entries = [...(schedulesData?.schedules ?? []).filter((entry) => entry.id !== saved.id), saved];
        toast.warning(t("toastSavedWithOverlap"), {
          description: mine.map((item) => describeOverlap(item, saved.id, entries)).join(" "),
          duration: 10000,
        });
        return;
      }
    } catch {
      // The write succeeded; an unreachable check must not turn it into an error.
    }
    toast.success(savedMessage);
  };

  // Create schedule (include board_id when multi-board)
  const createSchedule = useMutation({
    mutationFn: (data: ScheduleCreate) =>
      api.createSchedule({ ...data, ...(effectiveBoardId && { board_id: effectiveBoardId }) }),
    // Never retried: a lost answer to a create that landed would make a duplicate.
    retry: false,
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      // The sheet closes in handleSubmit, and only the form that sent this.
      void announceSaved(saved, t("toastCreated"));
    },
    onError: (error: Error) => {
      // mutateAsync already rejects to the form, which keeps the draft and
      // shows the error; rethrowing here only made an unhandled rejection.
      toast.error(error.message || t("toastCreateFailed"));
    },
  });

  // Update schedule (the entry sheet only; a drag has its own, moveSchedule)
  const updateSchedule = useMutation({
    mutationFn: ({ id, data }: { id: string; data: ScheduleUpdate }) => api.updateSchedule(id, data),
    retry: false,
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      void announceSaved(saved, t("toastUpdated"));
    },
    onError: (error: Error) => {
      // mutateAsync already rejects to the form, which keeps the draft and
      // shows the error; rethrowing here only made an unhandled rejection.
      toast.error(error.message || t("toastUpdateFailed"));
    },
  });

  // A drag or resize in "Move or resize entries". Separate from the form's
  // save so a late drag never closes or replaces whatever sheet is open now.
  // It carries the revision the calendar drew, so it cannot overwrite a
  // newer edit made elsewhere: the hub answers 412, and the calendar reloads.
  const moveSchedule = useMutation({
    mutationFn: ({ entry, change }: { entry: ScheduleEntry; change: ScheduleTimeChange }) =>
      api.updateSchedule(entry.id, {
        ...change,
        ...(entry.edit_protocol === "schedule-revision-v1" && entry.revision
          ? { expected_revision: entry.revision }
          : {}),
      }),
    retry: false,
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      void announceSaved(saved, t("toastUpdated"));
    },
    onError: (error: Error) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      toast.error(
        error instanceof ApiError && error.status === 412
          ? t("toastMoveConflict")
          : error.message || t("toastUpdateFailed"),
      );
    },
  });

  // Delete schedule
  // A delete carries the revision and the form it was confirmed from, so a late
  // answer closes only that form and clears only its own confirmation.
  const deleteSchedule = useMutation({
    mutationFn: ({ id, revision }: { id: string; revision?: string; generation: number }) =>
      revision ? api.deleteSchedule(id, revision) : api.deleteSchedule(id),
    retry: false,
    onMutate: ({ id }) => setPendingDeletes((current) => new Set([...current, id])),
    onSettled: (_result, _error, { id }) =>
      setPendingDeletes((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      }),
    onSuccess: (_result, { id, generation }) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      // Gone now, not when the refreshed list arrives: a cached row can't be
      // reopened (or deleted again) in between (round-2 review).
      queryClient.setQueriesData<{ schedules?: ScheduleEntry[] }>({ queryKey: ["schedules"] }, (data) =>
        data && Array.isArray(data.schedules)
          ? { ...data, schedules: data.schedules.filter((entry) => entry.id !== id) }
          : data,
      );
      toast.success(t("toastDeleted"));
      setDeleteScheduleId((open) => (open === id ? null : open));
      // The entry the sheet was editing is gone (its fields were locked while
      // the delete was out, so no newer edit goes with it).
      if (editingIdRef.current === id && formGeneration.current === generation) closeForm();
    },
    onError: (error: Error) => {
      toast.error(error.message || t("toastDeleteFailed"));
    },
  });

  // Set default page (per board when multi-board)
  const setDefaultPage = useMutation({
    mutationFn: (pageId: string | null) => {
      const revision =
        schedulesData?.default_page_edit_protocol === "schedule-default-revision-v1"
          ? schedulesData.default_page_revision
          : undefined;
      return revision
        ? api.setDefaultPage(pageId, effectiveBoardId || undefined, revision)
        : api.setDefaultPage(pageId, effectiveBoardId || undefined);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      toast.success(t("toastDefaultPageUpdated"));
    },
    onError: (error: Error) => {
      toast.error(error.message || t("toastDefaultPageFailed"));
    },
  });

  const handleSubmit = async (data: ScheduleCreate | ScheduleUpdate) => {
    const generation = formGeneration.current;
    // An entry is never written under another display's name: not one owned
    // by another display, nor one opened before the display changed.
    // Nothing is written before the displays are known: an unscoped write
    // would land on the default display whatever is selected.
    if (displaysUnknown) {
      const message = t(displaysFailed && !displaysLoading ? "displaysReadFailed" : "displaysLoading");
      toast.error(message);
      throw new Error(message);
    }
    const primaryNow = boards[0]?.id;
    // A default-slot entry (no board_id) is the primary's: with several
    // displays it is written only while the primary is the selected one,
    // however it was opened (review of 5c76c02e: a cached row opened after
    // the primary changed).
    if (editingSchedule && !editingSchedule.board_id && boards.length > 1 && effectiveBoardId !== primaryNow) {
      const message = t("entryOtherDisplay", { display: boards[0]?.name ?? "" });
      toast.error(message);
      throw new Error(message);
    }
    if (editingSchedule && !editingSchedule.board_id && openedPrimary.current && openedPrimary.current !== primaryNow) {
      const message = t("entryOtherDisplay", {
        display: boards.find((entry) => entry.id === openedPrimary.current)?.name ?? openedOnBoard.current.name ?? "",
      });
      toast.error(message);
      throw new Error(message);
    }
    if (
      (editingSchedule?.board_id && effectiveBoardId && editingSchedule.board_id !== effectiveBoardId) ||
      (openedOnBoard.current.id !== UNBOUND_OWNER &&
        !sameOwner(openedOnBoard.current.id, ownerOf(effectiveBoardId, boards[0]?.id)))
    ) {
      const message = t("entryOtherDisplay", { display: openedOnBoard.current.name ?? "" });
      toast.error(message);
      throw new Error(message);
    }
    if (editingSchedule) {
      await updateSchedule.mutateAsync({
        id: editingSchedule.id,
        data: {
          ...data,
          ...(editingSchedule.edit_protocol === "schedule-revision-v1" && editingSchedule.revision
            ? { expected_revision: editingSchedule.revision }
            : {}),
        },
      });
    } else {
      await createSchedule.mutateAsync(data as ScheduleCreate);
    }
    // Saved. Close the form that sent it — not one opened since (a slow save
    // that lands after the user moved on must not take their new draft).
    if (formGeneration.current === generation) closeForm();
  };

  /**
   * Why a one-tap write (the workspace's overlap repair, its undo) to *entry*
   * may not go out now, or null. Nothing is written before the displays are
   * known, and a default-slot entry (no board_id) is the primary's: with
   * several displays it is written only while the primary is selected.
   */
  const quickWriteRefusal = (entry: ScheduleEntry): string | null => {
    if (displaysUnknown) return t(displaysFailed && !displaysLoading ? "displaysReadFailed" : "displaysLoading");
    if (!entry.board_id && boards.length > 1 && effectiveBoardId !== boards[0]?.id) {
      return t("entryOtherDisplay", { display: boards[0]?.name ?? "" });
    }
    return null;
  };

  const handleRepair = async (entry: ScheduleEntry, startTime: string) => {
    const refusal = quickWriteRefusal(entry);
    if (refusal) {
      toast.error(refusal);
      return;
    }
    // Only the start changes. A default-slot entry keeps no board_id (the hub
    // keeps what is not sent); stamping the selected display moved it out of
    // the default slot, onto a non-primary display even.
    const owner = entry.board_id ? { board_id: entry.board_id } : {};
    // Where the repair was made: its Undo runs later (a toast action), so it
    // re-reads the displays then and is refused if the selection or the
    // primary changed meanwhile (review of ecb55bc4: the Undo used this
    // render's displays and restored the start on another display's entry).
    const repairedOn = { primary: boards[0]?.id, selected: ownerOf(effectiveBoardId, boards[0]?.id) };
    // A refused Undo says so plainly (not "switch back to … to save or
    // delete it", which is the entry sheet's message and wrong here).
    const undoStillValid = (): boolean => {
      const { boards: live, scoped, unknown } = undoLive.current;
      // No displays now: valid only if there were none at the repair either
      // (the default slot, FABLE-2717 S1), never while the list is unknown.
      if (live.length === 0) return !unknown && repairedOn.primary === undefined;
      const primaryNow = live[0]?.id;
      if (ownerOf(scoped, primaryNow) !== repairedOn.selected) return false;
      if (!entry.board_id && primaryNow !== repairedOn.primary) return false;
      if (!entry.board_id && live.length > 1 && scoped !== primaryNow) return false;
      return true;
    };
    const invalidate = () => {
      queryClient.invalidateQueries({ queryKey: ["schedules"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage() });
    };
    try {
      const changed = await api.updateSchedule(entry.id, {
        start_time: startTime,
        ...owner,
        ...(entry.edit_protocol === "schedule-revision-v1" && entry.revision
          ? { expected_revision: entry.revision }
          : {}),
      });
      invalidate();
      // Answered after the page left: say it was repaired, offer no Undo.
      if (!undoLive.current.mounted) {
        toast.success(tAgenda("repaired"));
        return;
      }
      const toastId: string | number = toast.success(tAgenda("repaired"), {
        duration: 6000,
        onDismiss: () => undoToasts.current.delete(toastId),
        onAutoClose: () => undoToasts.current.delete(toastId),
        action: {
          label: tAgenda("undo"),
          onClick: async () => {
            undoToasts.current.delete(toastId);
            // Left the page (its toast was taken away; a click racing that
            // writes nothing) or the displays changed since the repair.
            if (!undoLive.current.mounted) return;
            if (!undoStillValid()) {
              toast.error(tRef.current("undoRepairUnavailable"));
              return;
            }
            try {
              await api.updateSchedule(entry.id, {
                start_time: entry.start_time,
                ...owner,
                ...(changed.edit_protocol === "schedule-revision-v1" && changed.revision
                  ? { expected_revision: changed.revision }
                  : {}),
              });
              invalidate();
            } catch (error) {
              toast.error(error instanceof Error ? error.message : tAgenda("repairFailed"));
            }
          },
        },
      });
      if (toastId != null) undoToasts.current.add(toastId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tAgenda("repairFailed"));
    }
  };

  const handleEdit = useCallback(
    (schedule: ScheduleEntry) => guarded(() => openForm(schedule, null)),
    [guarded, openForm],
  );

  const handleDelete = useCallback(
    (id: string) => {
      const schedule = schedulesData?.schedules.find((entry) => entry.id === id);
      deleteRevision.current = schedule?.edit_protocol === "schedule-revision-v1" ? schedule.revision : undefined;
      deleteFrom.current = { id: ownerOf(effectiveBoardId, boards[0]?.id), name: currentBoard?.name };
      deletePrimary.current = { primary: boards[0]?.id, slot: !schedule?.board_id };
      setDeleteScheduleId(id);
    },
    [schedulesData, effectiveBoardId, boards, currentBoard?.name],
  );

  const toggleScheduleEnabled = useMutation({
    mutationFn: ({ id, enabled, revision }: { id: string; enabled: boolean; revision?: string }) =>
      api.updateSchedule(id, { enabled, ...(revision ? { expected_revision: revision } : {}) }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["schedules"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "active"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: ["schedules", "validation"], refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      toast.success(variables.enabled ? t("toastEntryEnabled") : t("toastEntryDisabled"));
    },
    onError: (error: Error) => {
      toast.error(error.message || t("toastUpdateFailed"));
    },
  });

  const handleToggleEnabled = useCallback(
    (schedule: ScheduleEntry, enabled: boolean) => {
      toggleScheduleEnabled.mutate({
        id: schedule.id,
        enabled,
        revision: schedule.edit_protocol === "schedule-revision-v1" ? schedule.revision : undefined,
      });
    },
    [toggleScheduleEnabled],
  );

  const handleAdd = useCallback(() => guarded(() => openForm(null, null)), [guarded, openForm]);

  /** X, Escape, an outside click and Cancel: ask first if the draft changed. */
  const handleCloseForm = () => guarded(closeForm);

  // Handle calendar slot selection (clicking on empty time)
  const handleSlotSelect = useCallback(
    (start: Date, end: Date) => {
      const prefill: PrefillData = {
        startTime: extractTimeFromDate(start),
        endTime: extractTimeFromDate(end),
        dayPattern: "custom",
        customDays: [getDayNameFromDate(start)],
      };
      guarded(() => openForm(null, prefill));
    },
    [guarded, openForm],
  );

  // Handle calendar event click
  const handleEventClick = useCallback(
    (schedule: ScheduleEntry) => {
      handleEdit(schedule);
    },
    [handleEdit],
  );

  // Handle calendar event time change (drag/resize)
  const { mutate: moveEntry } = moveSchedule;
  const handleEventTimeChange = useCallback(
    (entry: ScheduleEntry, change: ScheduleTimeChange) => moveEntry({ entry, change }),
    [moveEntry],
  );
  const handleMoveRejected = useCallback(() => toast.error(t("toastMoveOtherDay")), [t]);

  const getPageName = (pageId: string): string => {
    if (isCollectionId(pageId)) {
      const collection = collectionsData?.collections?.find((c) => c.id === pageId);
      return collection ? `${collection.name} ${t("collectionSuffix")}` : pageId;
    }
    return pagesData?.pages.find((p) => p.id === pageId)?.name || pageId;
  };

  const formatDaysCompact = (days: string[]): string => {
    if (!days || days.length === 0) return "";

    const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday"];
    const weekends = ["saturday", "sunday"];
    const allDays = [...weekdays, ...weekends];

    const hasAllWeekdays = weekdays.every((d) => days.includes(d));
    const hasAllWeekends = weekends.every((d) => days.includes(d));
    const hasAllDays = allDays.every((d) => days.includes(d));

    if (hasAllDays) return t("everyDay");
    if (hasAllWeekdays && days.length === 5) return t("weekdays");
    if (hasAllWeekends && days.length === 2) return t("weekends");

    return orderScheduleDays(days)
      .map((d) => tDays(`dayLabels.${d}`))
      .join(", ");
  };

  // The entry sheet's subtitle names the display and when the entry repeats,
  // as 07d's sheet does ("Kitchen board · repeats on weekends", 322:20318).
  const entrySummary = (entry: ScheduleEntry) => {
    const days: Record<string, string[]> = {
      all: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
      weekdays: ["monday", "tuesday", "wednesday", "thursday", "friday"],
      weekends: ["saturday", "sunday"],
    };
    const repeat =
      entry.recurrence_type === "annual_date"
        ? t("scheduleEntryForm.recurrenceAnnual")
        : entry.recurrence_type === "one_off_date"
          ? t("scheduleEntryForm.recurrenceOneOff")
          : formatDaysCompact(entry.day_pattern === "custom" ? (entry.custom_days ?? []) : days[entry.day_pattern]);
    return [currentBoard?.name, repeat].filter(Boolean).join(" · ") || t("editScheduleDescription");
  };

  if (isLoading) {
    return (
      <FlatPage>
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64 w-full" />
      </FlatPage>
    );
  }

  const schedules = schedulesData?.schedules || [];
  const pages = pagesData?.pages || [];
  const defaultPageId = schedulesData?.default_page_id;
  const locationConfigured = locationData?.latitude != null && locationData?.longitude != null;
  const hasSunSchedules = schedules.some((s) => s.start_type !== "fixed" || s.end_type !== "fixed");
  const scheduleEnabled = schedulesData?.enabled || false;
  const hasOverlaps = (validation?.overlaps?.length || 0) > 0;
  const hasGaps = (validation?.gaps?.length || 0) > 0;

  const isCalendarMode = viewMode === "calendar";
  const modeSwitch = (
    <Switch
      id="schedule-mode"
      data-testid="schedule-enabled-toggle"
      checked={scheduleEnabled}
      // A board-level setting: unavailable until the displays are known (an
      // unscoped write would go to the primary, whatever is selected).
      disabled={toggleSchedule.isPending || displaysUnknown || switchingDisplay}
      onCheckedChange={(enabled) => toggleSchedule.mutate(enabled)}
      aria-label={scheduleEnabled ? t("disableScheduleMode") : t("enableScheduleMode")}
      {...anchorProps("schedule.mode")}
    />
  );
  // "Add entry", 44px on a phone (07d `322:19169`), 36 beside the title (`322:9978`).
  const addButton = (
    <Button
      variant="brand"
      size={belowRail ? "touch" : "default"}
      onClick={handleAdd}
      className="btn-lift"
      {...anchorProps("schedule.add")}
    >
      <Plus className="h-4 w-4 mr-1" />
      {t("addSchedule")}
    </Button>
  );
  const issueCount = hasOverlaps ? (validation?.overlaps?.length ?? 0) : (validation?.gaps?.length ?? 0);
  // BB-C-2: conflicts no longer hide gaps; the badge names both.
  const issueLabel = [
    hasOverlaps && t("conflictsCountTooltip", { count: validation?.overlaps?.length ?? 0 }),
    hasGaps && t("gapsCountTooltip", { count: validation?.gaps?.length ?? 0 }),
  ]
    .filter(Boolean)
    .join(", ");

  // Day/Week/List leads the one toolbar row the workspace draws (07d `322:9978`).
  const viewSwitcher = belowRail ? undefined : (
    <SegmentedControl
      aria-label={tAgenda("view")}
      value={viewMode}
      onValueChange={(value) => {
        if (value === "day" || value === "list" || value === "calendar") setViewMode(value);
      }}
    >
      <SegmentedControlItem value="day">{tAgenda("day")}</SegmentedControlItem>
      <SegmentedControlItem value="calendar">{tAgenda("week")}</SegmentedControlItem>
      <SegmentedControlItem value="list">{tAgenda("list")}</SegmentedControlItem>
    </SegmentedControl>
  );
  // The default page for gaps and the conflicts/gaps badge have no place in
  // 07d but are the only home of those settings; they ride at the toolbar's
  // right (DD-W149).
  const toolbarExtra = (
    <TooltipProvider>
      <Flex align="center" gap="2">
        {/* Default page for gaps */}
        <Select
          value={defaultPageId || NO_DEFAULT_PAGE}
          disabled={displaysUnknown}
          onValueChange={(value) => setDefaultPage.mutate(value === NO_DEFAULT_PAGE ? null : value)}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <SelectTrigger
                {...anchorProps("schedule.default-page")}
                data-testid="gap-default-select"
                className="h-8 w-[150px] text-xs"
                aria-label={t("gapDefaultTooltip")}
              >
                <SelectValue placeholder={t("gapDefaultPlaceholder")} />
              </SelectTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("gapDefaultTooltip")}</TooltipContent>
          </Tooltip>
          <SelectContent>
            <SelectItem value={NO_DEFAULT_PAGE}>{t("noDefault")}</SelectItem>
            {/* Only what fits the board, by the entry picker's rule; the
                current default stays so the Select never goes blank (B8). */}
            {pages
              .filter(
                (page) => page.id === defaultPageId || !currentBoard || pagesCompatibleWithBoard(page, currentBoard),
              )
              .map((page) => (
                <SelectItem key={page.id} value={page.id}>
                  {page.name}
                </SelectItem>
              ))}
            {collectionsData?.collections
              ?.filter(
                (collection) =>
                  collection.id === defaultPageId ||
                  !currentBoard ||
                  collectionFitsBoard(collection, pages, currentBoard),
              )
              .map((collection) => (
                <SelectItem key={collection.id} value={collection.id}>
                  {collection.name} {t("collectionSuffix")}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>

        {/* Validation indicator — floating icon that opens a detail dropdown */}
        {(hasOverlaps || hasGaps) && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={issueLabel}
                    className={`relative h-8 w-8 p-0 ${hasOverlaps ? "text-destructive hover:text-destructive" : "text-warning hover:text-warning"}`}
                  >
                    {hasOverlaps ? <AlertCircle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                    <Flex
                      align="center"
                      justify="center"
                      inline
                      className={cn(
                        "absolute -top-1 -right-1 h-4 min-w-4 px-0.5 text-xs font-bold rounded-full",
                        hasOverlaps
                          ? "bg-destructive text-destructive-foreground"
                          : "bg-warning text-warning-foreground",
                      )}
                    >
                      {issueCount}
                    </Flex>
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">{issueLabel}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-80">
              {hasOverlaps && (
                <>
                  <DropdownMenuLabel className="text-destructive">{t("scheduleConflictsLabel")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {validation?.overlaps?.map((overlap, i) => (
                    <DropdownMenuItem
                      key={i}
                      className="text-xs whitespace-normal cursor-default focus:bg-transparent"
                      variant="destructive"
                    >
                      {describeOverlap(overlap, null, schedules) || t("unknownConflict")}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
              {hasOverlaps && hasGaps && <DropdownMenuSeparator />}
              {hasGaps && (
                <>
                  <DropdownMenuLabel className="text-warning">{t("scheduleGapsLabel")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-xs cursor-default focus:bg-transparent">
                    {t("gapsInSchedule", { count: validation?.gaps?.length ?? 0 })}{" "}
                    {defaultPageId ? (
                      <>
                        {t("defaultLabel")}{" "}
                        <Text as="span" size="xs" weight="medium">
                          {getPageName(defaultPageId)}
                        </Text>
                      </>
                    ) : (
                      <Text as="span" size="xs" tone="muted">
                        {t("noDefaultPageSet")}
                      </Text>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {validation?.gaps?.map((gap, i) => {
                    if (!gap?.days || !gap?.start_time || !gap?.end_time) return null;
                    return (
                      <DropdownMenuItem key={i} className="text-xs cursor-default focus:bg-transparent">
                        <Text as="span" size="xs" tone="muted" className="mr-2">
                          {formatDaysCompact(gap.days)}
                        </Text>
                        {formatTime(gap.start_time)} – {formatTime(gap.end_time)}
                      </DropdownMenuItem>
                    );
                  })}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </Flex>
    </TooltipProvider>
  );

  return (
    // The flat page grammar (BB-FH-13): FlatPage spaces the header and the
    // gap under it; the route sets none of that itself.
    <FlatPage>
      {/* ── Page header ── On a phone, 07d's Schedule · Day (322:19169): the
          title with Add beside it, then one Schedule Mode row (BB-C-3). */}
      {belowRail ? (
        <Stack gap="3" className="flex-shrink-0">
          <Flex align="center" justify="between" gap="3">
            <Heading level={1} size="3xl">
              {t("title")}
            </Heading>
            {addButton}
          </Flex>
          <Flex align="center" justify="between" gap="3">
            <Label htmlFor="schedule-mode" className="font-semibold">
              {tAgenda("mode")}
              {currentBoard?.name && (
                <Text as="span" data-testid="active-board-indicator">
                  {` · ${currentBoard.name}`}
                </Text>
              )}
            </Label>
            {modeSwitch}
          </Flex>
        </Stack>
      ) : (
        // 07d `322:9978`: the title, and on its right "Schedule Mode"
        // (muted) with its switch and "Add entry" (BB-FC-6).
        <PageHeader icon={CalendarIcon} title={t("title")} className="flex-shrink-0" description={null}>
          <Flex align="center" gap="3">
            <Label htmlFor="schedule-mode" className="font-normal text-muted-foreground">
              {tAgenda("mode")}
              {/* With more than one display, say whose schedule this is. */}
              {boards.length > 1 && currentBoard?.name && (
                <Text as="span" data-testid="active-board-indicator">
                  {` · ${currentBoard.name}`}
                </Text>
              )}
            </Label>
            {modeSwitch}
            {addButton}
          </Flex>
        </PageHeader>
      )}

      {/* The page's body: one grammar gap between the warning and the workspace. */}
      <Stack className="gap-(--page-gap)">
        {/* The display list did not load: say so (writes wait for it, FABLE-2717 S1). */}
        {displaysFailed && boards.length === 0 && (
          <Text role="alert" size="sm" tone="destructive">
            {t("displaysReadFailed")}
          </Text>
        )}
        {/* ── Location warning (sun schedules without location configured) ── */}
        {hasSunSchedules && !locationConfigured && (
          <Flex
            align="start"
            gap="2.5"
            className="rounded-md border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 px-3.5 py-2.5 text-sm text-amber-800 dark:text-amber-300 flex-shrink-0"
          >
            <MapPin className="h-4 w-4 mt-0.5 shrink-0" />
            <Text as="span" tone="warning">
              {t("locationWarning")}{" "}
              <Link href="/settings" className="font-medium underline underline-offset-2 hover:no-underline">
                {t("configureLocationLink")}
              </Link>
              .
            </Text>
          </Flex>
        )}

        <Box {...anchorProps("schedule.root")}>
          {allSettings && !switchingDisplay ? (
            <>
              {timezoneInfo.fallback && (
                <Text role="status" size="sm" tone="muted">
                  {t("lookup.timezoneFallback")}
                </Text>
              )}
              <ScheduleWorkspace
                key={`${effectiveBoardId ?? "default"}:${timezone}`}
                view={viewMode}
                compact={belowRail}
                schedules={schedules}
                pages={pages}
                collections={collectionsData?.collections ?? []}
                boardId={effectiveBoardId}
                boardName={currentBoard?.name}
                timezone={timezone}
                defaultPageId={defaultPageId}
                gaps={validation?.gaps}
                overlaps={validation?.overlaps}
                silenceSchedule={resolvedSilenceSchedule}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onToggleEnabled={handleToggleEnabled}
                onRepair={handleRepair}
                onSilenceClick={handleSilenceClick}
                onCreate={handleSlotSelect}
                viewSwitcher={viewSwitcher}
                toolbarExtra={toolbarExtra}
                legacyCalendar={(weekStart) => (
                  <Box className="h-[36rem]">
                    <ScheduleCalendarView
                      weekStart={weekStart}
                      schedules={schedules}
                      pages={pages}
                      collections={collectionsData?.collections}
                      overlaps={validation?.overlaps}
                      silenceSchedule={resolvedSilenceSchedule}
                      onEventClick={handleEventClick}
                      onSlotSelect={handleSlotSelect}
                      onEventTimeChange={handleEventTimeChange}
                      onMoveRejected={handleMoveRejected}
                      onSilenceClick={handleSilenceClick}
                    />
                  </Box>
                )}
              />
            </>
          ) : (
            <Skeleton className="h-64 w-full" />
          )}
        </Box>
      </Stack>

      {/* Form Tray */}
      <Sheet
        open={showForm}
        onOpenChange={(open) => {
          // The delete or discard question on top answers for itself.
          if (!open && !deleteScheduleId && !pendingDiscard) handleCloseForm();
        }}
      >
        <SheetContent
          side={belowRail ? "bottom" : "right"}
          grabber={belowRail}
          // A side sheet runs the full height (a 90dvh cap left it short of the bottom in landscape, BB-C-5).
          className={belowRail ? "w-full max-h-[90dvh]" : "w-full sm:max-w-xl overflow-y-auto"}
          {...anchorProps("schedule.form")}
        >
          <SheetHeader>
            <SheetTitle>{editingSchedule ? t("editScheduleTitle") : t("addScheduleTitle")}</SheetTitle>
            <SheetDescription>
              {editingSchedule ? entrySummary(editingSchedule) : t("addScheduleDescription")}
            </SheetDescription>
          </SheetHeader>
          {pagesData && (
            <ScheduleEntryForm
              key={formInstance}
              ref={formRef}
              layout={belowRail ? "compact" : "default"}
              schedule={editingSchedule || undefined}
              pages={pagesData.pages}
              collections={collectionsData?.collections}
              onSubmit={handleSubmit}
              onCancel={handleCloseForm}
              onDirtyChange={handleDirtyChange}
              locked={!!editingSchedule && pendingDeletes.has(editingSchedule.id)}
              // The user's own change makes a walkthrough-opened form theirs.
              onUserChange={() => {
                bridgeOwned.current = false;
              }}
              onDelete={
                editingSchedule
                  ? () => {
                      // The sheet stays open under the confirmation: Cancel or
                      // a failed delete returns to the draft as it was.
                      deleteRevision.current =
                        editingSchedule.edit_protocol === "schedule-revision-v1" ? editingSchedule.revision : undefined;
                      // The sheet's entry belongs to the display it was opened on.
                      deleteFrom.current = { ...openedOnBoard.current };
                      deletePrimary.current = { primary: openedPrimary.current, slot: !editingSchedule.board_id };
                      setDeleteScheduleId(editingSchedule.id);
                    }
                  : undefined
              }
              prefillPageId={prefillData?.pageId}
              prefillStartTime={prefillData?.startTime}
              prefillEndTime={prefillData?.endTime}
              prefillDayPattern={prefillData?.dayPattern}
              prefillCustomDays={prefillData?.customDays}
              sunUnavailable={locationData !== undefined && !locationConfigured}
              notice={(draft) => (
                <ScheduleEntryConflict
                  draft={draft}
                  editingId={editingSchedule?.id}
                  boardId={effectiveBoardId}
                  schedules={schedulesData?.schedules ?? []}
                  pages={pagesData.pages}
                  collections={collectionsData?.collections ?? []}
                  onFix={(field, time) => {
                    // Accepting a repair is the user's own change.
                    bridgeOwned.current = false;
                    formRef.current?.setField(field, time);
                  }}
                />
              )}
            />
          )}
        </SheetContent>
      </Sheet>

      {/* Discard a changed draft? */}
      <AlertDialog
        open={pendingDiscard !== null}
        onOpenChange={(open) => {
          if (!open) settleDiscard();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("discardDraftTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("discardDraftDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tIntegrations("keepEditing")}</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                const next = pendingDiscard;
                settleDiscard();
                closeForm();
                next?.();
              }}
            >
              {t("discardDraft")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Leaving the route or reloading with a changed draft. */}
      <UnsavedSettingsGuard
        dirty={draftDirty}
        title={t("discardDraftTitle")}
        description={t("discardDraftDescription")}
      />

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={!!deleteScheduleId}
        onOpenChange={(open) => {
          if (!open) setDeleteScheduleId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteScheduleTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteScheduleConfirmation")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!deleteScheduleId) return;
                if (displaysUnknown) {
                  toast.error(t(displaysFailed && !displaysLoading ? "displaysReadFailed" : "displaysLoading"));
                  return;
                }
                // Every confirmation carries the display it was asked on.
                if (!sameOwner(deleteFrom.current.id, ownerOf(effectiveBoardId, boards[0]?.id))) {
                  toast.error(t("entryOtherDisplay", { display: deleteFrom.current.name ?? "" }));
                  return;
                }
                // A default-slot entry follows the primary: refused once it changed.
                if (
                  deletePrimary.current.slot &&
                  deletePrimary.current.primary &&
                  deletePrimary.current.primary !== boards[0]?.id
                ) {
                  toast.error(
                    t("entryOtherDisplay", {
                      display: boards.find((entry) => entry.id === deletePrimary.current.primary)?.name ?? "",
                    }),
                  );
                  return;
                }
                // …and, with several displays, is deleted only while the primary
                // is selected (a cached row opened after the primary changed).
                if (deletePrimary.current.slot && boards.length > 1 && effectiveBoardId !== boards[0]?.id) {
                  toast.error(t("entryOtherDisplay", { display: boards[0]?.name ?? "" }));
                  return;
                }
                // One delete per entry at a time.
                if (pendingDeletes.has(deleteScheduleId)) return;
                deleteSchedule.mutate({
                  id: deleteScheduleId,
                  revision: deleteRevision.current,
                  generation: formGeneration.current,
                });
              }}
            >
              {tCommon("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </FlatPage>
  );
}
