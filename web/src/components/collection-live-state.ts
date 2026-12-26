import { useQueries } from "@tanstack/react-query";

import { isVirtualBoard } from "@/components/settings/output-boards";
import { useBoardSettings, useStatus } from "@/hooks/use-board";
import { api } from "@/lib/api";
import { displayConnection } from "@/lib/display-connection";

/**
 * Whether any display is showing a Collection right now, so its dry-run panel
 * never reads as live when it is not (review 2026-12: a weekday-morning
 * Collection said "Now in this Collection … showing until 5:24 PM" at 5:23 PM
 * while Home showed something else).
 *
 * Confirmed output, not intent: a display whose Schedule picks the Collection
 * but which is paused (it keeps what it showed) or silenced cannot be
 * confirmed, and a display whose latest read failed is unverified even if an
 * older answer is cached.
 *
 * - `live`: a display's Schedule is showing it (`overrideDisplays` adds any
 *   that Show now put it on).
 * - `override`: only Show now has it up.
 * - `inactive`: every display answered, and none is showing it.
 * - `unknown`: a display could not be read or confirmed, and none is
 *   confirmed showing it.
 */
export interface CollectionLiveState {
  kind: "live" | "override" | "inactive" | "unknown";
  /** Display names: the Schedule's for `live`, Show now's for `override`. */
  displays: string[];
  /** With `live`: displays where Show now put it up. */
  overrideDisplays?: string[];
  /** With `live`: the first display's own page and when it may change, from the hub. */
  current?: { pageId: string | null; until: string | null };
  /** With `live`: the display's answer has passed its end and a fresh one is pending. */
  stale?: boolean;
}

export function useCollectionLiveState(collectionId: string | undefined): CollectionLiveState {
  const { data: settings, isError: boardsFailed } = useBoardSettings({ enabled: !!collectionId });
  // Reachability: a display the hub cannot reach is not confirmed showing anything.
  const { data: status, isError: statusFailed } = useStatus({ enabled: !!collectionId });
  const boards = settings?.boards ?? [];
  // Same key as Home's per-display mode, so an open Home shares the read.
  const states = useQueries({
    queries: boards.map((board) => ({
      queryKey: ["schedules", "active", board.id],
      queryFn: () => api.getActiveSchedule(board.id),
      // Ask again when the display said its page may change (not later than a
      // minute, not sooner than 5s), so a rollover is not reported from stale data.
      refetchInterval: (query: { state: { data?: { resolved_next_check_seconds?: number | null } } }) => {
        const seconds = query.state.data?.resolved_next_check_seconds;
        return seconds != null ? Math.min(Math.max(seconds * 1000 + 1000, 5_000), 60_000) : 60_000;
      },
      enabled: !!collectionId,
    })),
  });
  if (!collectionId || boardsFailed || !settings) return { kind: "unknown", displays: [] };
  const override: string[] = [];
  const live: string[] = [];
  let current = undefined as CollectionLiveState["current"];
  let stale = false;
  let unverified = false;
  boards.forEach((board, index) => {
    const read = states[index];
    const active = read?.data;
    if (!active || read.isError) {
      unverified = true;
      return;
    }
    const temporary = active.temporary_override;
    // A Show now past its end is over even before the next answer says so.
    const overrideLive =
      !!temporary?.active && !(temporary.expires_at && Date.parse(temporary.expires_at) <= Date.now());
    const selects = overrideLive ? temporary!.page_id === collectionId : active.page_id === collectionId;
    if (!selects) return;
    // Selected is not shown: a paused display keeps what it had, a silenced one
    // shows its quiet-hours state, and an unreachable (or unknown) one cannot
    // confirm. Checked before Show now too (independent review 2026-12-16).
    // The Displays rule: only a display that is Online can confirm output
    // (missing health, not configured, paused or unreachable cannot).
    const connection = statusFailed
      ? "unknown"
      : displayConnection({
          status: status?.boards?.[board.id],
          paused: board.paused === true,
          virtual: isVirtualBoard(board),
        });
    if (active.silenced || connection !== "online") {
      unverified = true;
      return;
    }
    if (overrideLive) {
      override.push(board.name);
      return;
    }
    live.push(board.name);
    if (!current) {
      // The end is counted from when the hub answered, not from this render,
      // and an answer whose end has passed is no longer evidence of the page
      // on screen (review 2026-12: "showing until 5:58 PM" at 5:58:30).
      const seconds = active.resolved_next_check_seconds;
      const until = seconds != null ? read.dataUpdatedAt + seconds * 1000 : null;
      if (until == null || until > Date.now()) {
        current = {
          pageId: active.resolved_page_id ?? null,
          until: until != null ? new Date(until).toISOString() : null,
        };
      } else {
        stale = true;
      }
    }
  });
  if (live.length > 0) {
    return {
      kind: "live",
      displays: live,
      ...(override.length > 0 ? { overrideDisplays: override } : {}),
      ...(current?.pageId ? { current } : {}),
      ...(stale && !current ? { stale: true } : {}),
    };
  }
  if (override.length > 0) return { kind: "override", displays: override };
  return { kind: unverified ? "unknown" : "inactive", displays: [] };
}
