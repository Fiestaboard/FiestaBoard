"use client";

import type { PreviewDisplayState } from "@fiestaboard/ui";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { nextShowing } from "@/components/ide/ide-timeline";
import { HUB_REFRESH_MS, ideKeys } from "@/components/ide/use-creator-ide";
import { useBoardSettings, useCollections, usePages } from "@/hooks/use-board";
import type { ActiveScheduleResponse, BoardInstance, Collection, Page, ScheduleEntry } from "@/lib/api";
import { api } from "@/lib/api";
import { pageHistoryApi } from "@/lib/api/page-history";
import { derivePreviewDisplay } from "@/lib/ide/edit-state";
import { showsOnModel } from "@/lib/ide/shows-on";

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
  /** When that window next opens; null when only the first enabled entry is known. */
  windowAt: Date | null;
  /** `GET /pages/drafts` lists the page. */
  hasDraft: boolean;
}

export interface LibraryStateInput {
  schedules: readonly ScheduleEntry[];
  collections: readonly Collection[];
  boards: readonly BoardInstance[];
  active: Readonly<Record<string, ActiveScheduleResponse | undefined>>;
  draftPageIds: ReadonlySet<string>;
  pages: Page[];
  now?: Date;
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
  const showing = model.showingNow[0];
  const display = derivePreviewDisplay(model.showingNow.length > 0, model.scheduled);
  const next =
    display === "scheduled" ? nextShowing(model.entries, input.pages, [...input.collections], input.now) : null;
  const window =
    display === "scheduled"
      ? (next?.entry.schedule ?? model.entries.find((entry) => entry.schedule.enabled)?.schedule ?? null)
      : null;
  return {
    display,
    liveBoard: showing?.boardName ?? null,
    liveUntil: showing?.until ?? null,
    pinned: !!showing?.pinned,
    window,
    windowAt: next?.at ?? null,
    hasDraft: input.draftPageIds.has(pageId),
  };
}

export const libraryKeys = {
  drafts: ["ide", "drafts"] as const,
};

/**
 * Card states for every page in the library, from one read each of schedules,
 * collections and drafts and one H8 answer per board (the editor's own query
 * keys, so opening a page reuses them): never a request per card.
 */
export function useLibraryPageStates(enabled: boolean): Record<string, LibraryPageState> {
  const { data: boardSettings } = useBoardSettings({ enabled });
  const { data: pagesData } = usePages();
  const { data: collectionsData } = useCollections();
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
    const out: Record<string, LibraryPageState> = {};
    if (!enabled) return out;
    const pages = pagesData?.pages ?? [];
    const input: LibraryStateInput = {
      schedules: schedules.data?.schedules ?? [],
      collections: collectionsData?.collections ?? [],
      boards,
      active: Object.fromEntries(boards.map((board, index) => [board.id, active[index]])),
      draftPageIds: new Set((drafts.data?.drafts ?? []).map((draft) => draft.page_id)),
      pages,
    };
    for (const page of pages) out[page.id] = libraryPageState(page.id, input);
    return out;
    // `active` is a fresh array each render; its content is keyed by activeKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, pagesData, collectionsData, boards, schedules.data, drafts.data, activeKey]);
}
