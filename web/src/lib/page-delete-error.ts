"use client";

import { useCallback } from "react";
import { toast } from "sonner";

import { useBoardSettings } from "@/hooks/use-board";
import { useTranslations } from "@/i18n/translations";
import { ApiError } from "@/lib/api";

/**
 * Why the hub refused a page delete (F6-4, FABLE-WALK-6). `DELETE
 * /v1/pages/{id}` answers 409 while something still uses the page; its detail
 * lists each reference (`src/content_references.py`):
 *
 *   Cannot delete <id>; remove or change these references first: <ref>; <ref>
 *
 * with board ids, not names. The toast names the board and says what to do,
 * instead of `Failed to delete page`.
 */
export type PageDeleteBlocker =
  | { kind: "showing" | "schedule" | "scheduleDefault" | "silence"; boardId: string }
  | { kind: "collection"; name: string }
  | { kind: "other"; text: string };

const CONFLICT = /^Cannot delete .+?; remove or change these references first: (.+)$/s;

function parseReference(reference: string): PageDeleteBlocker {
  let match = reference.match(/^temporary override on board (.+) \(page or revert page\)$/);
  if (match) return { kind: "showing", boardId: match[1] };
  match = reference.match(/^schedule default for board (.+)$/);
  if (match) return { kind: "scheduleDefault", boardId: match[1] };
  match = reference.match(/^schedule \S+ \(board (.*)\)$/);
  if (match) return { kind: "schedule", boardId: match[1] };
  match = reference.match(/^collection \S+ \((.*)\)$/);
  if (match) return { kind: "collection", name: match[1] };
  match = reference.match(/^silence settings for board (.+)$/);
  if (match) return { kind: "silence", boardId: match[1] };
  return { kind: "other", text: reference };
}

/** The hub refused the delete because something still uses the page. */
export function isDeleteConflict(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409;
}

/** The references in a 409, or null when the failure is not one that lists them. */
export function deleteConflictBlockers(error: unknown): PageDeleteBlocker[] | null {
  if (!isDeleteConflict(error)) return null;
  return parsePageDeleteConflict(typeof error.detail === "string" ? error.detail : error.message);
}

/** The references in a 409 detail, in the hub's order; null when it is not that list. */
export function parsePageDeleteConflict(detail: string): PageDeleteBlocker[] | null {
  const match = detail.match(CONFLICT);
  if (!match) return null;
  return match[1]
    .split("; ")
    .map((reference) => reference.trim())
    .filter(Boolean)
    .map(parseReference);
}

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface PageDeleteToast {
  title: string;
  description?: string;
}

/** The reasons in a 409, board named and said as what to do; null when the failure is not a 409. */
export function pageDeleteReasons(
  error: unknown,
  {
    boards,
    t,
    skip,
  }: {
    boards: readonly { id: string; name: string }[];
    t: Translate;
    /** References the caller has already dealt with (the holds it is about to stop). */
    skip?: (blocker: PageDeleteBlocker) => boolean;
  },
): string[] | null {
  if (!isDeleteConflict(error)) return null;
  const detail = typeof error.detail === "string" ? error.detail : error.message;
  const parsed = parsePageDeleteConflict(detail);
  if (!parsed?.length) return [detail];
  const blockers = skip ? parsed.filter((blocker) => !skip(blocker)) : parsed;
  return blockerReasons(blockers, { boards, t });
}

/** Each blocker said as what to do, the board named; duplicates said once. `t` is `useTranslations("pages")`. */
export function blockerReasons(
  blockers: readonly PageDeleteBlocker[],
  { boards, t }: { boards: readonly { id: string; name: string }[]; t: Translate },
): string[] {
  // A schedule with no board id (None / "") is the primary board's.
  const board = (id: string) =>
    boards.find((candidate) => candidate.id === id)?.name ??
    (id === "" || id === "None" || id === "primary" ? (boards[0]?.name ?? id) : id);
  const reasons = blockers.map((blocker) => {
    switch (blocker.kind) {
      case "showing":
        return t("deleteBlockedShowing", { board: board(blocker.boardId) });
      case "schedule":
        return t("deleteBlockedSchedule", { board: board(blocker.boardId) });
      case "scheduleDefault":
        return t("deleteBlockedScheduleDefault", { board: board(blocker.boardId) });
      case "silence":
        // "default" is the Silence Schedule every board without its own uses.
        return blocker.boardId === "default"
          ? t("deleteBlockedSilenceAll")
          : t("deleteBlockedSilence", { board: board(blocker.boardId) });
      case "collection":
        return t("deleteBlockedCollection", { name: blocker.name });
      default:
        return blocker.text;
    }
  });
  return [...new Set(reasons)];
}

/**
 * What keeps a page from being deleted, read before the confirm (B9): the
 * schedule entries on every board, each board's default for gaps and the
 * collections that hold or pick it — the references `DELETE` answers 409 for
 * (`src/content_references.py`). Holds and pins are not here: the confirm
 * stops a hold itself, and the hub moves a pinned board on.
 */
export function pageUsageBlockers(
  pageId: string,
  {
    entries,
    defaults,
    collections,
  }: {
    entries: readonly { page_id: string; board_id?: string | null }[];
    /** Each board's default page for gaps, by board id. */
    defaults: readonly { boardId: string; pageId: string | null | undefined }[];
    collections: readonly {
      name: string;
      page_ids: readonly string[];
      variable?: { default_page_id?: string | null; rules?: readonly { page_id: string }[] } | null;
    }[];
  },
): PageDeleteBlocker[] {
  return [
    ...entries
      .filter((entry) => entry.page_id === pageId)
      .map((entry): PageDeleteBlocker => ({ kind: "schedule", boardId: entry.board_id ?? "" })),
    ...defaults
      .filter((slot) => slot.pageId === pageId)
      .map((slot): PageDeleteBlocker => ({ kind: "scheduleDefault", boardId: slot.boardId })),
    ...collections
      .filter(
        (collection) =>
          collection.page_ids.includes(pageId) ||
          collection.variable?.default_page_id === pageId ||
          !!collection.variable?.rules?.some((rule) => rule.page_id === pageId),
      )
      .map((collection): PageDeleteBlocker => ({ kind: "collection", name: collection.name })),
  ];
}

/**
 * The toast for a failed delete (466:76032 → 475:78227): `Couldn’t delete
 * “<page>” · <first reason>`, any other reasons after `Also:`; a failure that
 * is not a 409 says `Couldn’t delete “<page>”`. Never the bare `Failed to
 * delete page`. `t` is `useTranslations("pages")`.
 */
export function pageDeleteErrorToast(
  error: unknown,
  {
    boards,
    t,
    pageName,
    skip,
  }: {
    boards: readonly { id: string; name: string }[];
    t: Translate;
    pageName: string;
    skip?: (blocker: PageDeleteBlocker) => boolean;
  },
): PageDeleteToast {
  const reasons = pageDeleteReasons(error, { boards, t, skip });
  if (!reasons?.length) return { title: t("toastDeleteFailedPlain", { name: pageName }) };
  const [reason, ...rest] = reasons;
  const title = t("toastDeleteFailedNamed", { name: pageName, reason });
  return rest.length ? { title, description: t("deleteBlockedAlso", { reasons: rest.join("; ") }) } : { title };
}

/** A toast whose only way on is its `Try again` stays up long enough to reach (FABLE-2690 S5). */
export const RETRY_TOAST_MS = 10_000;

/**
 * Shows a failed page delete with the hub's reason and the board named. A
 * 409 gets no `Try again` (it would get the same answer until the reference
 * changes); any other failure gets one when `retry` is given. For the library
 * card's menu and the editor's Inspector alike.
 */
export function usePageDeleteErrorToast(): (
  error: unknown,
  pageName: string,
  options?: { retry?: () => void; skip?: (blocker: PageDeleteBlocker) => boolean },
) => void {
  const t = useTranslations("pages");
  const { data: boardSettings } = useBoardSettings();
  const boards = boardSettings?.boards;
  return useCallback(
    (error, pageName, { retry, skip } = {}) => {
      const { title, description } = pageDeleteErrorToast(error, { boards: boards ?? [], t, pageName, skip });
      const offerRetry = retry && !isDeleteConflict(error);
      toast.error(title, {
        ...(description ? { description } : {}),
        ...(offerRetry ? { action: { label: t("tryAgain"), onClick: retry }, duration: RETRY_TOAST_MS } : {}),
      });
    },
    [boards, t],
  );
}
