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
  { boards, t }: { boards: readonly { id: string; name: string }[]; t: Translate },
): string[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const detail = typeof error.detail === "string" ? error.detail : error.message;
  const blockers = parsePageDeleteConflict(detail);
  if (!blockers?.length) return [detail];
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
 * The toast for a failed delete (466:76032 → 475:78227): `Couldn’t delete
 * “<page>” · <first reason>`, any other reasons after `Also:`; a failure that
 * is not a 409 says `Couldn’t delete “<page>”`. Never the bare `Failed to
 * delete page`. `t` is `useTranslations("pages")`.
 */
export function pageDeleteErrorToast(
  error: unknown,
  { boards, t, pageName }: { boards: readonly { id: string; name: string }[]; t: Translate; pageName: string },
): PageDeleteToast {
  const reasons = pageDeleteReasons(error, { boards, t });
  if (!reasons?.length) return { title: t("toastDeleteFailedPlain", { name: pageName }) };
  const [reason, ...rest] = reasons;
  const title = t("toastDeleteFailedNamed", { name: pageName, reason });
  return rest.length ? { title, description: t("deleteBlockedAlso", { reasons: rest.join("; ") }) } : { title };
}

/**
 * Shows a failed page delete with the hub's reason and the board named, and
 * `Try again` when `retry` is given. For the library card's menu and the
 * editor's Inspector alike.
 */
export function usePageDeleteErrorToast(): (error: unknown, pageName: string, retry?: () => void) => void {
  const t = useTranslations("pages");
  const { data: boardSettings } = useBoardSettings();
  const boards = boardSettings?.boards;
  return useCallback(
    (error: unknown, pageName: string, retry?: () => void) => {
      const { title, description } = pageDeleteErrorToast(error, { boards: boards ?? [], t, pageName });
      toast.error(title, {
        ...(description ? { description } : {}),
        ...(retry ? { action: { label: t("tryAgain"), onClick: retry } } : {}),
      });
    },
    [boards, t],
  );
}
