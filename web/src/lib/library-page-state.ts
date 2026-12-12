"use client";

import type { PreviewDisplayState } from "@fiestaboard/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { formatInTimeZone, toZonedTime } from "date-fns-tz";
import { useMemo } from "react";

import { nextShowing } from "@/components/ide/ide-timeline";
import { HUB_REFRESH_MS, ideKeys } from "@/components/ide/use-creator-ide";
import { useBoardSettings, useCollections, usePages } from "@/hooks/use-board";
import type { ActiveScheduleResponse, BoardInstance, Collection, Page, ScheduleEntry } from "@/lib/api";
import { api } from "@/lib/api";
import { pageHistoryApi } from "@/lib/api/page-history";
import { derivePreviewDisplay } from "@/lib/ide/edit-state";
import { showsOnModel } from "@/lib/ide/shows-on";
import { scheduleTimezone } from "@/lib/schedule-timezone";

/**
 * What a library card says about a page (Z-3, Figma 466:76032): the editor's
 * display chip and its detail, and whether the hub holds a draft for it.
 */
export interface LibraryPageState {
  display: PreviewDisplayState;
  /** The board showing the page now, when it is live. */
  liveBoard: string | null;
  /** "HH:MM" end of what shows it now; null when open-ended. */
  liveUntil: string | null;
  /** Manual Mode holds it on the board until another page is chosen. */
  pinned: boolean;
  /** The entry whose window the card names when the page is scheduled and not live. */
  window: ScheduleEntry | null;
  /**
   * When that window next opens, as the hub's wall clock (read it with local
   * getters, e.g. `toLocaleDateString(locale, { weekday })`); null when only
   * the first enabled entry is known.
   */
  windowAt: Date | null;
  /** The window opens on the hub's today, so the card names no day. */
  windowToday: boolean;
  /** `GET /pages/drafts` lists the page. */
  hasDraft: boolean;
  /**
   * Every board showing the page now (F6-4). `held`: a Show now holds it
   * there, and Stop ends it. `pinned`: Manual Mode holds it until another
   * page is chosen; a delete moves the board on to another page itself.
   */
  showing: LibraryShowing[];
}

export interface LibraryShowing {
  boardId: string;
  boardName: string;
  /** "HH:MM" end of what shows it; null when open-ended. */
  until: string | null;
  held: boolean;
  pinned: boolean;
}

export interface LibraryStateInput {
  schedules: readonly ScheduleEntry[];
  collections: readonly Collection[];
  boards: readonly BoardInstance[];
  active: Readonly<Record<string, ActiveScheduleResponse | undefined>>;
  draftPageIds: ReadonlySet<string>;
  pages: Page[];
  now?: Date;
  /**
   * The hub's IANA zone (`general.timezone`). Schedules run on the hub's
   * clock: "next window" and "today" are read there, not in the browser
   * (#2686 follow-up). Unset reads the browser's clock.
   */
  timezone?: string;
}

/**
 * One page's card state, derived exactly as the editor's state line derives
 * it: the Shows on model (Show now and Manual Mode pins = Live, schedules and
 * collections = Scheduled) through `derivePreviewDisplay`, and the next window
 * the editor's phone header names.
 */
export function libraryPageState(pageId: string, input: LibraryStateInput): LibraryPageState {
  const model = showsOnModel({
    pageId,
    schedules: input.schedules,
    collections: input.collections,
    boards: input.boards,
    active: input.active,
    defaultBoardId: input.boards[0]?.id,
  });
  const display = derivePreviewDisplay(model.showingNow.length > 0, model.scheduled);
  // The hub's wall clock as a local Date: nextShowing lays the week out with
  // local getters, so it then lays it out on the hub's days and hours.
  const now = input.now ?? new Date();
  const hubNow = input.timezone ? toZonedTime(now, input.timezone) : now;
  const next = display === "scheduled" ? nextShowing(model.entries, input.pages, [...input.collections], hubNow) : null;
  const window =
    display === "scheduled"
      ? (next?.entry.schedule ?? model.entries.find((entry) => entry.schedule.enabled)?.schedule ?? null)
      : null;
  // A Show now ends at an instant: say it on the hub's clock, as the hub and
  // a schedule window do (FABLE-2690 S2), not on this browser's.
  const showingNow = model.showingNow.map((now) => {
    let until = now.until;
    if (now.override?.expiresAt && input.timezone) {
      try {
        until = formatInTimeZone(now.override.expiresAt, input.timezone, "HH:mm");
      } catch {
        /* an unreadable instant keeps the device's reading */
      }
    }
    return { ...now, until };
  });
  const showing = showingNow[0];
  return {
    display,
    liveBoard: showing?.boardName ?? null,
    liveUntil: showing?.until ?? null,
    pinned: !!showing?.pinned,
    window,
    windowAt: next?.at ?? null,
    windowToday: !!next && next.at.toDateString() === hubNow.toDateString(),
    hasDraft: input.draftPageIds.has(pageId),
    showing: showingNow.map((now) => ({
      boardId: now.boardId,
      boardName: now.boardName,
      until: now.until,
      held: !!now.override && !now.pinned,
      pinned: !!now.pinned,
    })),
  };
}

export const libraryKeys = {
  drafts: ["ide", "drafts"] as const,
};

/**
 * What the card states are read from: one read each of schedules,
 * collections and drafts and one H8 answer per board (the editor's own query
 * keys, so opening a page reuses them): never a request per card. Null until
 * the page list has loaded.
 */
function useLibraryStateInput(enabled: boolean): LibraryStateInput | null {
  const { data: boardSettings } = useBoardSettings({ enabled });
  const { data: pagesData } = usePages();
  const { data: collectionsData } = useCollections();
  // The schedule page's own key, so a zone saved in Settings refreshes both.
  const settings = useQuery({ queryKey: ["all-settings"], queryFn: api.getAllSettings, enabled });
  const timezone = settings.data ? scheduleTimezone(settings.data.general?.timezone).zone : undefined;
  const boards = useMemo(() => (enabled ? (boardSettings?.boards ?? []) : []), [enabled, boardSettings?.boards]);
  const schedules = useQuery({
    queryKey: ideKeys.schedules,
    queryFn: () => api.getSchedules("*"),
    enabled,
    retry: false,
  });
  const drafts = useQuery({
    queryKey: libraryKeys.drafts,
    queryFn: () => pageHistoryApi.listDrafts(),
    enabled,
    retry: false,
    // Back from the editor remounts the library on the app's cache; a draft
    // made, saved or discarded there must show at once (FABLE-2686 M1).
    staleTime: 0,
    refetchOnMount: "always",
  });
  const active = useQueries({
    queries: boards.map((board) => ({
      queryKey: ideKeys.active(board.id),
      queryFn: () => api.getActiveSchedule(board.id),
      refetchInterval: HUB_REFRESH_MS,
      retry: false,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const activeKey = JSON.stringify(active);
  return useMemo(() => {
    if (!enabled || !pagesData) return null;
    return {
      schedules: schedules.data?.schedules ?? [],
      collections: collectionsData?.collections ?? [],
      boards,
      active: Object.fromEntries(boards.map((board, index) => [board.id, active[index]])),
      draftPageIds: new Set((drafts.data?.drafts ?? []).map((draft) => draft.page_id)),
      pages: pagesData.pages ?? [],
      timezone,
    };
    // `active` is a fresh array each render; its content is keyed by activeKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pagesData, collectionsData, boards, schedules.data, drafts.data, activeKey, timezone]);
}

/** Card states for every page in the library, from one shared read (see useLibraryStateInput). */
export function useLibraryPageStates(enabled: boolean): Record<string, LibraryPageState> {
  const input = useLibraryStateInput(enabled);
  return useMemo(() => {
    const out: Record<string, LibraryPageState> = {};
    if (!input) return out;
    for (const page of input.pages) out[page.id] = libraryPageState(page.id, input);
    return out;
  }, [input]);
}

/**
 * One page's state from the same reads, for a page outside the library: the
 * editor's Inspector delete asks where its page is showing (F6-4).
 */
export function useLibraryPageState(pageId: string | null | undefined): LibraryPageState | null {
  const input = useLibraryStateInput(!!pageId);
  return useMemo(() => (input && pageId ? libraryPageState(pageId, input) : null), [input, pageId]);
}
