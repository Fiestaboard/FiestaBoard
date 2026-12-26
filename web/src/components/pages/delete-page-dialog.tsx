"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Text,
} from "@fiestaboard/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import { formatWallTime } from "@/components/ide/ide-format";
import { useForgetLibraryReturn } from "@/components/pages/library-return";
import { useBoardSettings, usePages } from "@/hooks/use-board";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { PageDeleteResponse } from "@/lib/api";
import { api } from "@/lib/api";
import { endShowNowToast } from "@/lib/ide/state-toasts";
import type { LibraryShowing } from "@/lib/library-page-state";
import {
  blockerReasons,
  deleteConflictBlockers,
  type PageDeleteBlocker,
  pageUsageBlockers,
  RETRY_TOAST_MS,
  usePageDeleteErrorToast,
} from "@/lib/page-delete-error";

/** "Kitchen board" / "Kitchen board and Den TV", in the reader's language. */
export function boardList(names: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}

/**
 * Where the page is held or pinned, as the confirm's first line (Figma
 * 475:78227): `It’s showing on Kitchen board until 9:00 PM.`, `… on Den TV
 * until you change it.`, or for two boards `… on Kitchen board and Den TV.`
 * Null when nothing holds it (a page live by schedule only keeps the plain
 * confirm).
 */
export function deleteShowingLine(
  showing: readonly LibraryShowing[],
  { t, locale }: { t: (key: string, params?: Record<string, string | number>) => string; locale: string },
): string | null {
  const holds = showing.filter((now) => now.held || now.pinned);
  if (holds.length === 0) return null;
  if (holds.length === 1) {
    const [only] = holds;
    if (only.pinned) return t("deleteShowingOnPinned", { board: only.boardName });
    const time = formatWallTime(only.until, locale);
    if (time) return t("deleteShowingOnUntil", { board: only.boardName, time });
  }
  return t("deleteShowingOn", { board: boardList([...new Set(holds.map((now) => now.boardName))], locale) });
}

export interface DeletePageDialogProps {
  page: { id: string; name: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the page shows now (`LibraryPageState.showing`); held and pinned boards change the confirm. */
  showing: readonly LibraryShowing[];
  /** Sent as `expected_revision` (the editor's seeded revision); the library sends none. */
  expectedRevision?: string | null;
  /** Called as Delete is pressed, before anything is sent. */
  onDeleteStart?: () => void;
  /** The hub deleted the page; the dialog has already said so. */
  onDeleted: (data: PageDeleteResponse) => void;
  /** Stopping or deleting failed; the dialog has already said why, with Try again. */
  onFailed?: () => void;
  finalFocus?: React.ComponentProps<typeof AlertDialogContent>["finalFocus"];
}

/**
 * The page delete confirmation (UX-8-4; F6-4, Figma 475:78227), shared by the
 * library card's menu and the editor's Inspector.
 *
 * - Held by Show now: the confirm names the board and when the hold ends, and
 *   the button is `Stop showing and delete`. The hub is asked first: only
 *   when the holds are all that keep the page does it stop them and delete
 *   again; a schedule, collection or other reference stops nothing and is
 *   said (FABLE-2690 M3). Success: `Stopped on Kitchen · “X” deleted`.
 * - Pinned by Manual Mode: nothing stops a pin, the hub moves the board to a
 *   page it picks. The confirm says so and the button stays `Delete page`;
 *   the toast names the page the board shows now (FABLE-2690 M2).
 * - A Stop the hub refuses deletes nothing, with `Try again`.
 */
export function DeletePageDialog({
  page,
  open,
  onOpenChange,
  showing,
  expectedRevision,
  onDeleteStart,
  onDeleted,
  onFailed,
  finalFocus,
}: DeletePageDialogProps) {
  const t = useTranslations("pages");
  const tCommon = useTranslations("common");
  const tBuilder = useTranslations("pageBuilder");
  const tHeader = useTranslations("editorHeader");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const refreshHome = useRefreshHomeStatus();
  const showDeleteError = usePageDeleteErrorToast();
  const { data: library } = usePages();
  const forgetLibraryReturn = useForgetLibraryReturn();
  const [pending, setPending] = useState(false);

  // B9: what still uses the page, read fresh as the confirm opens. Any of it
  // makes the hub refuse, so the confirm says so and offers no Delete. A
  // failed read leaves the plain confirm; the hub's 409 still explains.
  const { data: boardSettings } = useBoardSettings({ enabled: open });
  const usages = useQuery({
    queryKey: ["pageUsages", page.id],
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const [all, collections, settings] = await Promise.all([
        api.getSchedules("*"),
        api.getCollections(),
        api.getBoardSettings(),
      ]);
      const defaults = await Promise.all(
        (settings.boards ?? []).map(async (board) => ({
          boardId: board.id,
          pageId: (await api.getSchedules(board.id)).default_page_id,
        })),
      );
      return pageUsageBlockers(page.id, {
        entries: all.schedules,
        defaults,
        collections: collections.collections ?? [],
      });
    },
  });
  const inUse = usages.data?.length ? blockerReasons(usages.data, { boards: boardSettings?.boards ?? [], t }) : [];

  const showingLine = deleteShowingLine(showing, { t, locale });
  const held = showing.filter((now) => now.held);
  const pinned = showing.filter((now) => now.pinned && !now.held);
  const pinnedNames = boardList([...new Set(pinned.map((now) => now.boardName))], locale);
  // Try again runs with what the page was when it was pressed.
  const latest = useRef({ page, showing, expectedRevision, onDeleted, onFailed, library });
  useEffect(() => {
    latest.current = { page, showing, expectedRevision, onDeleted, onFailed, library };
  });

  const run = useCallback(async () => {
    const { page, showing, expectedRevision, library } = latest.current;
    const held = showing.filter((now) => now.held);
    const pinned = showing.filter((now) => now.pinned && !now.held);
    const heldIds = new Set(held.map((now) => now.boardId));
    const isHold = (blocker: PageDeleteBlocker) => blocker.kind === "showing" && heldIds.has(blocker.boardId);
    const retry = () => void run();
    const failed = () => latest.current.onFailed?.();
    setPending(true);
    const stopped: string[] = [];
    try {
      let data: PageDeleteResponse;
      try {
        data = await api.deletePage(page.id, expectedRevision);
      } catch (error) {
        const blockers = deleteConflictBlockers(error);
        // Anything but the holds keeps the page: touch no board, say why.
        if (!blockers?.length || !blockers.every(isHold)) {
          showDeleteError(error, page.name, { retry, skip: isHold });
          failed();
          return;
        }
        for (const blocker of blockers) {
          if (blocker.kind !== "showing") continue;
          const board = held.find((now) => now.boardId === blocker.boardId)!;
          try {
            await api.clearTemporaryOverride(board.boardId);
          } catch {
            toast.error(t("toastStopFailedNothingDeleted", { name: page.name, board: board.boardName }), {
              action: { label: t("tryAgain"), onClick: retry },
              duration: RETRY_TOAST_MS,
            });
            failed();
            return;
          }
          endShowNowToast(board.boardId);
          nudgeDisplay(board.boardId);
          stopped.push(board.boardName);
        }
        try {
          data = await api.deletePage(page.id, expectedRevision);
        } catch (again) {
          showDeleteError(again, page.name, { retry });
          failed();
          return;
        }
      }
      const pinnedNow = pinned.length === 1 && data.active_page_updated ? pinned[0] : null;
      const shows = pinnedNow && library?.pages.find((other) => other.id === data.new_active_page_id);
      toast.success(
        stopped.length
          ? t("toastStoppedDeleted", { board: boardList([...new Set(stopped)], locale), name: page.name })
          : shows
            ? t("toastDeletedBoardShows", { name: page.name, board: pinnedNow!.boardName, page: shows.name })
            : pinned.length && data.active_page_updated
              ? t("toastDeletedBoardShowsOther", {
                  name: page.name,
                  board: boardList([...new Set(pinned.map((now) => now.boardName))], locale),
                })
              : tBuilder(
                  data.default_page_created
                    ? "toastDeletedDefaultCreated"
                    : data.active_page_updated
                      ? "toastDeletedActiveUpdated"
                      : "toastPageDeleted",
                ),
      );
      // F7-6: from the editor, the library it returns to has no card for this page,
      // and none is drawn from the cache before the refetch lands (FABLE-2693). From
      // a card, the card's menu hands focus on itself once the library refetches.
      const fromEditor = forgetLibraryReturn(page.id);
      latest.current.onDeleted(data);
      if (fromEditor) {
        queryClient.setQueryData<{ pages: { id: string }[]; total: number }>(["pages"], (cached) =>
          cached?.pages
            ? { ...cached, pages: cached.pages.filter((other) => other.id !== page.id), total: cached.total - 1 }
            : cached,
        );
      }
    } finally {
      setPending(false);
      if (stopped.length || pinned.length) {
        // The cards and the editor read each board's H8 answer under these keys.
        void queryClient.invalidateQueries({ queryKey: ["ide", "active"] });
        refreshHome();
      }
    }
  }, [t, tBuilder, locale, queryClient, refreshHome, showDeleteError, forgetLibraryReturn]);

  const detail = held.length
    ? t("deleteShowingDetail")
    : pinned.length
      ? t("deletePinnedDetail", { board: pinnedNames })
      : null;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{tHeader("deleteTitle", { name: page.name })}</AlertDialogTitle>
          {inUse.length > 0 ? (
            <AlertDialogDescription className="grid gap-2" data-delete-in-use="">
              <Text as="span" size="sm" weight="medium" className="text-foreground">
                {t("deleteInUse")}
              </Text>
              <Text as="span" size="sm" tone="muted" className="grid gap-1">
                {inUse.map((reason) => (
                  <Text as="span" size="sm" tone="muted" key={reason}>
                    {reason}
                  </Text>
                ))}
              </Text>
            </AlertDialogDescription>
          ) : showingLine && detail ? (
            <AlertDialogDescription className="grid gap-2">
              <Text as="span" size="sm" weight="medium" className="text-foreground" data-delete-showing="">
                {showingLine}
              </Text>
              <Text as="span" size="sm" tone="muted">
                {detail}
              </Text>
            </AlertDialogDescription>
          ) : (
            <AlertDialogDescription>{tHeader("deleteDescription")}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {/* 390: the buttons stack, the red one on top, 48 px each (475:78227). */}
        <AlertDialogFooter className="max-sm:gap-2">
          <AlertDialogCancel className="max-sm:h-12">{tCommon("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={inUse.length > 0}
            onClick={() => {
              onDeleteStart?.();
              void run();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90 max-sm:h-12"
          >
            {pending ? tCommon("deleting") : held.length ? t("deleteStopAndDelete") : tHeader("deleteAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
