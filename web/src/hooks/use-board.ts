"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { api, type Code62Glyph } from "@/lib/api";

// Query keys for cache management.
// Board-scoped keys (issue #1247): calling `activePage()` / `boardCurrentMessage()`
// without a boardId yields the legacy unscoped key, which also works as an
// invalidation prefix matching every board-scoped variant.
export const queryKeys = {
  status: ["status"] as const,
  config: ["config"] as const,
  activePage: (boardId?: string) => (boardId ? (["activePage", boardId] as const) : (["activePage"] as const)),
  boardCurrentMessage: (boardId?: string) =>
    boardId ? (["board-current-message", boardId] as const) : (["board-current-message"] as const),
  pages: ["pages"] as const,
  pagePreview: (pageId: string) => ["pagePreview", pageId] as const,
  boardSettings: ["boardSettings"] as const,
  collections: ["collections"] as const,
  schedules: (boardId: string) => ["schedules", boardId] as const,
  // Silence windows are per board (issue #1788). Calling this without a
  // boardId yields the legacy unscoped key, which also works as an
  // invalidation prefix matching every board-scoped variant.
  silenceStatus: (boardId?: string) => (boardId ? (["silenceStatus", boardId] as const) : (["silenceStatus"] as const)),
};

// Pair with the backend's adaptive post-send refresh (max ~3s). Early tick
// catches the fast local-API case; late tick is the safety net once the
// backend's window closes. Without this, the UI would wait up to 30s for
// the next board-current-message refetch tick.
export function scheduleBoardStateInvalidations(queryClient: ReturnType<typeof useQueryClient>) {
  // Unscoped key = prefix match, so every board-scoped variant refetches too.
  const key = queryKeys.boardCurrentMessage();
  setTimeout(() => queryClient.invalidateQueries({ queryKey: key }), 750);
  setTimeout(() => queryClient.invalidateQueries({ queryKey: key }), 3500);
}

/** How often the shared status poll asks the hub (the hub-unreachable banner quotes it). */
export const STATUS_POLL_MS = 15000;

// Status query - refetches every 15 seconds
export function useStatus({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    enabled,
    queryKey: queryKeys.status,
    queryFn: api.getStatus,
    refetchInterval: STATUS_POLL_MS,
    retry: 1,
    staleTime: 15000,
    gcTime: 60000,
  });
}

// Config query
export function useConfig() {
  return useQuery({
    queryKey: queryKeys.config,
    queryFn: api.getConfig,
    retry: 1,
    staleTime: 5 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });
}

// Active page query. Pass a boardId to read that board's active page
// (issue #1247); omitted keeps the legacy primary-board behavior.
export function useActivePage(boardId?: string) {
  return useQuery({
    queryKey: queryKeys.activePage(boardId),
    // Explicit lambda — a bare `api.getActivePage` reference would receive
    // TanStack Query's context object as the optional boardId param and
    // request board_id=[object Object] (issue #1244 regression).
    queryFn: () => api.getActivePage(boardId),
    retry: 1,
    staleTime: 30 * 1000,
    gcTime: 5 * 60 * 1000,
    // A collection picks a different member page as often as every few
    // seconds, so a cached response names the wrong page for most of the
    // interval (issue #1513). Re-poll on the collection's own cadence, which
    // the backend reports. Plain pages report null and never poll, keeping
    // the previous request volume for the common case.
    refetchInterval: (query) => collectionPollMs(query.state.data?.resolved_next_check_seconds),
  });
}

// Floor the collection re-poll so a boundary landing at "1 second from now"
// can't turn into a tight request loop.
const MIN_COLLECTION_POLL_MS = 2000;

export function collectionPollMs(nextCheckSeconds: number | null | undefined): number | false {
  if (typeof nextCheckSeconds !== "number" || !Number.isFinite(nextCheckSeconds)) return false;
  return Math.max(MIN_COLLECTION_POLL_MS, nextCheckSeconds * 1000);
}

// Board state query — what is actually on the physical board right now.
// A secondary boardId is served from the backend's per-board runtime cache
// (last-sent content); `message`/`characters` are null until something is
// sent to it (issue #1247).
/**
 * What a board shows, polled every 30 s. `poll: false` reads it once and
 * stops — a paused board does not change, and may be unplugged.
 */
export function useBoardCurrentMessage(boardId?: string, { poll = true }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.boardCurrentMessage(boardId),
    queryFn: () => api.getBoardCurrentMessage(boardId),
    refetchInterval: poll ? (query) => boardStatePollMs(query.state.status, query.state.errorUpdateCount) : false,
    // The poll is the retry: an unplugged board answers 503 to every read,
    // and two quick retries per poll kept it busy (and the drum spinning).
    retry: false,
    staleTime: 25_000,
  });
}

/** How often a readable board's state is polled. */
export const BOARD_STATE_POLL_MS = 30_000;
const BOARD_STATE_MAX_POLL_MS = 5 * 60_000;

/**
 * The next board-state poll: every 30 s while reads succeed; while they fail,
 * twice as long after each failure (1, 2, 4 min), capped at 5 min.
 */
export function boardStatePollMs(status: "pending" | "error" | "success", errors: number): number {
  if (status !== "error") return BOARD_STATE_POLL_MS;
  return Math.min(BOARD_STATE_POLL_MS * 2 ** Math.max(1, errors), BOARD_STATE_MAX_POLL_MS);
}

// Set active page mutation - backend handles immediate send to board.
// Pass a boardId to target that board's active-page slot (issue #1247).
/**
 * What `useSetActivePage().mutate` takes: a page id (or null), or that id with
 * `overrideSilence` to show it now even while the board is silenced (#1943).
 */
export type SetActivePageVariables = string | null | { pageId: string | null; overrideSilence?: boolean };

function normalizeSetActivePage(vars: SetActivePageVariables): { pageId: string | null; overrideSilence: boolean } {
  if (vars !== null && typeof vars === "object") {
    return { pageId: vars.pageId, overrideSilence: vars.overrideSilence === true };
  }
  return { pageId: vars, overrideSilence: false };
}

export function useSetActivePage(boardId?: string) {
  const queryClient = useQueryClient();
  const activePageKey = queryKeys.activePage(boardId);
  return useMutation({
    mutationFn: (vars: SetActivePageVariables) => {
      const { pageId, overrideSilence } = normalizeSetActivePage(vars);
      return overrideSilence
        ? api.setActivePage(pageId, boardId, { overrideSilence })
        : api.setActivePage(pageId, boardId);
    },
    onMutate: async (vars) => {
      const { pageId: newPageId } = normalizeSetActivePage(vars);
      // Cancel any outgoing refetches to avoid overwriting optimistic update
      await queryClient.cancelQueries({ queryKey: activePageKey });

      // Snapshot the previous value
      const previousActivePage = queryClient.getQueryData(activePageKey);

      // Optimistically update to the new value
      queryClient.setQueryData(activePageKey, { page_id: newPageId });

      // Return context with the snapshotted value
      return { previousActivePage };
    },
    onError: (err, newPageId, context) => {
      // If the mutation fails, use the context returned from onMutate to roll back
      if (context?.previousActivePage) {
        queryClient.setQueryData(activePageKey, context.previousActivePage);
      }
    },
    onSuccess: () => {
      // Only invalidate status, not activePage (we already updated it optimistically)
      queryClient.invalidateQueries({ queryKey: queryKeys.status });
      scheduleBoardStateInvalidations(queryClient);
    },
    onSettled: () => {
      // Always refetch after error or success to ensure consistency
      queryClient.invalidateQueries({ queryKey: activePageKey });
    },
  });
}

// Pages list query - no auto-refetch since pages don't change frequently
export function usePages() {
  return useQuery({
    queryKey: queryKeys.pages,
    queryFn: api.getPages,
    retry: 1,
    refetchOnWindowFocus: false, // Don't refetch on window focus
    staleTime: 5 * 60 * 1000, // Consider data fresh for 5 minutes
  });
}

// Page preview query - for displaying a specific page
export function usePagePreview(pageId: string | null, options?: { enabled?: boolean; refetchInterval?: number }) {
  return useQuery({
    queryKey: queryKeys.pagePreview(pageId || ""),
    queryFn: () => (pageId ? api.previewPage(pageId) : Promise.reject("No page ID")),
    enabled: !!pageId && options?.enabled !== false,
    retry: 1,
    refetchInterval: options?.refetchInterval,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}

// Collections query
export function useCollections() {
  return useQuery({
    queryKey: queryKeys.collections,
    queryFn: api.getCollections,
    retry: 1,
    staleTime: 5 * 60 * 1000,
  });
}

// Board settings query - for UI display preferences
export function useBoardSettings(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.boardSettings,
    queryFn: api.getBoardSettings,
    retry: 1,
    staleTime: 5 * 60 * 1000, // Consider data fresh for 5 minutes
    enabled: options.enabled ?? true,
  });
}

/**
 * Prefetch pages and board settings into the React Query cache.
 * Call on hover/focus of the "Pages" nav link so data is ready when the
 * user navigates, eliminating the loading waterfall on first visit.
 */
export function usePrefetchPagesData() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.prefetchQuery({
      queryKey: queryKeys.pages,
      queryFn: api.getPages,
      staleTime: 5 * 60 * 1000,
    });
    queryClient.prefetchQuery({
      queryKey: queryKeys.boardSettings,
      queryFn: api.getBoardSettings,
      staleTime: 5 * 60 * 1000,
    });
  }, [queryClient]);
}

/**
 * Derive the effective board color from board settings.
 * Prefers the first board instance's board_color over the legacy board_type field.
 */
export function getEffectiveBoardColor(
  boardSettings:
    { board_type?: "black" | "white" | null; boards?: Array<{ board_color?: "black" | "white" }> } | undefined,
): "black" | "white" {
  const firstBoard = boardSettings?.boards?.[0];
  if (firstBoard?.board_color) return firstBoard.board_color;
  return boardSettings?.board_type ?? "black";
}

/**
 * Which glyph a board draws for character code 62 (issue #1657).
 *
 * Mirrors `BoardInstance.effective_code62_glyph` in `src/devices.py` and
 * `resolveCode62Glyph` in `@fiestaboard/ui`, so the dashboard, the MCP preview
 * and the package can never disagree about the same board.
 *
 * Note and note-array hardware only ever carried the heart flap, so the stored
 * setting is not theirs to answer — a stale Flagship preference must not make a
 * Note preview a degree sign it does not physically have. A FiestaPanel
 * ("panel") is a Note-pitch virtual board and draws the heart too. An unset
 * preference means "degree", the glyph every Flagship had before Vestaboard
 * changed it.
 */
export function resolveCode62Glyph(deviceType: string | undefined, code62Glyph: Code62Glyph | undefined): Code62Glyph {
  if (deviceType === "note" || deviceType === "note_array" || deviceType === "panel") return "heart";
  return code62Glyph ?? "degree";
}

/**
 * Derive the effective code-62 glyph from board settings, for surfaces that
 * have no specific board in hand. Reads the first board, the same one
 * {@link getEffectiveBoardColor} falls back to.
 */
export function getEffectiveCode62Glyph(
  boardSettings: { boards?: Array<{ device_type?: string; code62_glyph?: Code62Glyph }> } | undefined,
): Code62Glyph {
  const firstBoard = boardSettings?.boards?.[0];
  return resolveCode62Glyph(firstBoard?.device_type, firstBoard?.code62_glyph);
}

/**
 * Derive the effective device type from board settings.
 * Returns the first board instance's device_type, defaulting to "flagship".
 */
export function getEffectiveDeviceType(
  boardSettings: { boards?: Array<{ device_type?: string }> } | undefined,
): "flagship" | "note" {
  const firstBoard = boardSettings?.boards?.[0];
  if (firstBoard?.device_type === "note") return "note";
  return "flagship";
}
