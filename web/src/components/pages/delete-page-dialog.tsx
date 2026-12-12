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
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import { formatWallTime } from "@/components/ide/ide-format";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { PageDeleteResponse } from "@/lib/api";
import { api } from "@/lib/api";
import { endShowNowToast } from "@/lib/ide/state-toasts";
import type { LibraryShowing } from "@/lib/library-page-state";
import { usePageDeleteErrorToast } from "@/lib/page-delete-error";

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
 * library card's menu and the editor's Inspector. A page held on a board by
 * Show now, or pinned there by Manual Mode, is named with its board and the
 * button becomes `Stop showing and delete`: it ends each hold, then deletes
 * (the hub moves a pinned board on to another page itself). Success is one
 * toast, `Stopped on Kitchen board · “Evening commute” deleted`. A Stop the
 * hub refuses deletes nothing; a refused delete says the hub's reason. Both
 * offer `Try again`.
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
  const [pending, setPending] = useState(false);

  const showingLine = deleteShowingLine(showing, { t, locale });
  // Try again runs with what the page was when it was pressed.
  const latest = useRef({ page, showing, expectedRevision, onDeleted, onFailed });
  useEffect(() => {
    latest.current = { page, showing, expectedRevision, onDeleted, onFailed };
  });

  const run = useCallback(async () => {
    const { page, showing, expectedRevision } = latest.current;
    setPending(true);
    const stopped: string[] = [];
    try {
      for (const now of showing) {
        if (now.held) {
          try {
            await api.clearTemporaryOverride(now.boardId);
          } catch {
            toast.error(t("toastStopFailedNothingDeleted", { name: page.name, board: now.boardName }), {
              action: { label: t("tryAgain"), onClick: () => void run() },
            });
            latest.current.onFailed?.();
            return;
          }
          endShowNowToast(now.boardId);
          nudgeDisplay(now.boardId);
        }
        if (now.held || now.pinned) stopped.push(now.boardName);
      }
      let data: PageDeleteResponse;
      try {
        data = await api.deletePage(page.id, expectedRevision);
      } catch (error) {
        showDeleteError(error, page.name, () => void run());
        latest.current.onFailed?.();
        return;
      }
      toast.success(
        stopped.length
          ? t("toastStoppedDeleted", { board: boardList([...new Set(stopped)], locale), name: page.name })
          : tBuilder(
              data.default_page_created
                ? "toastDeletedDefaultCreated"
                : data.active_page_updated
                  ? "toastDeletedActiveUpdated"
                  : "toastPageDeleted",
            ),
      );
      latest.current.onDeleted(data);
    } finally {
      setPending(false);
      if (stopped.length) {
        // The cards and the editor read each board's H8 answer under these keys.
        void queryClient.invalidateQueries({ queryKey: ["ide", "active"] });
        refreshHome();
      }
    }
  }, [t, tBuilder, locale, queryClient, refreshHome, showDeleteError]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{tHeader("deleteTitle", { name: page.name })}</AlertDialogTitle>
          {showingLine ? (
            <AlertDialogDescription className="grid gap-2">
              <Text as="span" size="sm" weight="medium" className="text-foreground" data-delete-showing="">
                {showingLine}
              </Text>
              <Text as="span" size="sm" tone="muted">
                {t("deleteShowingDetail")}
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
            onClick={() => {
              onDeleteStart?.();
              void run();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90 max-sm:h-12"
          >
            {pending ? tCommon("deleting") : showingLine ? t("deleteStopAndDelete") : tHeader("deleteAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
