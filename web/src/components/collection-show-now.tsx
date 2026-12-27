import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { useCurrentBoard } from "@/components/current-board-context";
import { ChangePageDialog } from "@/components/home/change-page-dialog";
import { scheduleNextChange } from "@/components/home/home-status";
import { BOARD_DETAIL_KEY } from "@/components/home/use-home-data";
import { queryKeys, useBoardSettings, useCollections, usePages } from "@/hooks/use-board";
import { useTranslations } from "@/i18n/translations";
import type { BoardDetail, BoardInstance, Collection } from "@/lib/api";
import { api } from "@/lib/api";
import { silenceEndsAtLabel } from "@/lib/silence-until";

function StateDialog({ failed, retry, onClose }: { failed: boolean; retry: () => void; onClose: () => void }) {
  const t = useTranslations("collections");
  const tc = useTranslations("common");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("showNowAction")}</DialogTitle>
          <DialogDescription>{t(failed ? "safetyUnavailable" : "safetyLoading")}</DialogDescription>
        </DialogHeader>
        <Text role={failed ? "alert" : "status"}>{t(failed ? "safetyUnavailable" : "safetyLoading")}</Text>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tc("cancel")}
          </Button>
          {failed && (
            <Button variant="outline" onClick={retry}>
              {t("retryButton")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Inside the open dialog: the display's state could not be re-read, so sending
 * waits for a retry. It stays mounted while the retry runs (its button keeps
 * focus, marked unavailable), so a click never drops focus to the dialog shell.
 */
function UnavailableNotice({
  checking,
  retry,
  handoff,
}: {
  checking: boolean;
  retry: () => void;
  /** Set to the dialog when the notice leaves holding focus, so Show now can take it. */
  handoff: RefObject<Element | null>;
}) {
  const t = useTranslations("collections");
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    return () => {
      // Layout cleanup runs before the node is detached: focus is still inside.
      if (root?.contains(document.activeElement)) handoff.current = root.closest('[role="dialog"]');
    };
  }, [handoff]);
  return (
    <Stack ref={rootRef} gap="2" align="start">
      {checking ? (
        <Text key="checking" role="status">
          {t("safetyLoading")}
        </Text>
      ) : (
        <Text key="failed" role="alert">
          {t("safetyUnavailable")}
        </Text>
      )}
      <Button
        variant="outline"
        size="sm"
        aria-disabled={checking || undefined}
        onClick={() => {
          if (!checking) retry();
        }}
      >
        {t("retryButton")}
      </Button>
    </Stack>
  );
}

/** Show a collection now on the current display (the collection editor's Show now). */
export function CollectionShowNow({ collection, onClose }: { collection: Collection; onClose: () => void }) {
  return <ShowNow itemId={collection.id} onClose={onClose} />;
}

interface ShowNowProps {
  itemId: string;
  onClose: () => void;
  /**
   * The editor's page-scoped step (W-2): only this page, the one question is
   * how long, no Back to the whole library. The library card's Show now… (X-10).
   */
  pageScoped?: boolean;
  /** The page's name for the scoped title. */
  pageName?: string;
  /** After a send, and after the toast's Stop: callers re-read what boards show. */
  onShown?: () => void;
}

/**
 * Show a page or collection now: the Home Change Page dialog, opened on the
 * item's duration step for the current display. Resolves the intended display
 * before mounting any actionable send controls.
 */
export function ShowNow({ itemId, onClose, pageScoped, pageName, onShown }: ShowNowProps) {
  const { currentBoardId, currentBoard, boards, isLoading } = useCurrentBoard();
  const settings = useBoardSettings();
  const allBoards = settings.data?.boards ?? boards;
  const board = allBoards.find((b) => b.id === (currentBoardId || currentBoard?.id)) ?? allBoards[0];
  // The first ready render needs settled, fresh settings. After that a
  // background refetch (or its failure) holds sending inside the open dialog
  // instead of unmounting it, which dropped the user's choice and focus.
  const settled = !isLoading && !settings.isPending && !settings.isFetching && !settings.isError;
  const [opened, setOpened] = useState(false);
  if (settled && settings.data && board && !opened) setOpened(true);
  if (!(opened || settled) || !settings.data || !board) {
    return (
      <StateDialog
        failed={settings.isError || (settled && !board)}
        retry={() => {
          void settings.refetch();
        }}
        onClose={onClose}
      />
    );
  }
  return (
    <ReadyShowNow
      key={board.id}
      board={board}
      itemId={itemId}
      onClose={onClose}
      pageScoped={pageScoped}
      pageName={pageName}
      onShown={onShown}
      settingsRefreshing={settings.isFetching}
      settingsFailed={settings.isError}
      refetchSettings={() => {
        void settings.refetch();
      }}
    />
  );
}

interface DisplayState {
  detail: BoardDetail;
  active: Awaited<ReturnType<typeof api.getActiveSchedule>>;
  silence: Awaited<ReturnType<typeof api.getSilenceStatus>>;
}

function ReadyShowNow({
  board,
  itemId,
  onClose,
  pageScoped,
  pageName,
  onShown,
  settingsRefreshing,
  settingsFailed,
  refetchSettings,
}: ShowNowProps & {
  board: BoardInstance;
  settingsRefreshing: boolean;
  settingsFailed: boolean;
  refetchSettings: () => void;
}) {
  const tn = useTranslations("home.nowShowing");
  // Entry reads are fresh and explicitly scoped even for the primary board.
  // Unknown override/silence state must never become a guessed false value.
  const entryRead = { retry: false, refetchOnMount: "always", refetchOnWindowFocus: false } as const;
  const detail = useQuery({
    queryKey: [BOARD_DETAIL_KEY, board.id],
    queryFn: () => api.getBoardDetail(board.id),
    ...entryRead,
  });
  const active = useQuery({
    queryKey: ["schedules", "active", board.id],
    queryFn: () => api.getActiveSchedule(board.id),
    ...entryRead,
  });
  const silence = useQuery({
    queryKey: queryKeys.silenceStatus(board.id),
    queryFn: () => api.getSilenceStatus(board.id),
    ...entryRead,
  });
  const { data: pages } = usePages();
  const { data: collections } = useCollections();
  const pending = settingsRefreshing || [detail, active, silence].some((q) => q.isPending || q.isFetching);
  const failed = settingsFailed || [detail, active, silence].some((q) => q.isError);
  const valid =
    detail.data?.id === board.id &&
    typeof active.data?.temporary_override?.active === "boolean" &&
    typeof silence.data?.active === "boolean";
  const fresh = !pending && !failed && valid;
  // The last fresh, valid state: the open dialog renders from it while a
  // refetch runs or after one fails, and sending is held until it is fresh
  // again. It never stands in for an unknown state on the first open.
  const [shown, setShown] = useState<DisplayState | null>(null);
  if (fresh && (shown?.detail !== detail.data || shown?.active !== active.data || shown?.silence !== silence.data)) {
    setShown({ detail: detail.data!, active: active.data!, silence: silence.data! });
  }
  // Once the open dialog has shown the failure, its notice stays until the
  // state is fresh again, through any retry (review of #2748).
  const [unavailable, setUnavailable] = useState(false);
  if (shown && !fresh && !pending && !unavailable) setUnavailable(true);
  if (fresh && unavailable) setUnavailable(false);
  const handoff = useRef<Element | null>(null);
  useEffect(() => {
    if (!fresh || !handoff.current) return;
    handoff.current.querySelector<HTMLElement>("[data-change-page-send]")?.focus();
    handoff.current = null;
  }, [fresh]);
  const retry = () => {
    if (settingsFailed) refetchSettings();
    void detail.refetch();
    void active.refetch();
    void silence.refetch();
  };
  const state = fresh ? { detail: detail.data!, active: active.data!, silence: silence.data! } : shown;
  if (!state) return <StateDialog failed={!pending && (failed || !valid)} retry={retry} onClose={onClose} />;
  const nameOf = (id: string | null | undefined) =>
    pages?.pages.find((p) => p.id === id)?.name ?? collections?.collections.find((c) => c.id === id)?.name ?? null;
  const override = state.active.temporary_override;
  return (
    <ChangePageDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      board={{ ...board, paused: state.detail.paused }}
      boardName={board.name}
      isPrimary={state.detail.is_primary}
      scheduleEnabled={state.active.schedule_enabled}
      currentPageId={override.active ? override.page_id : state.detail.active_page_id}
      manualPageName={nameOf(state.detail.active_page_id)}
      overrideName={override.active ? (nameOf(override.page_id) ?? tn("composedMessage")) : null}
      nextChange={scheduleNextChange(state.detail, new Date())}
      silence={state.silence.active ? { until: silenceEndsAtLabel(state.silence) } : null}
      initialPageId={itemId}
      pageScoped={pageScoped}
      pageName={pageName}
      onShown={onShown}
      sendBlocked={!fresh}
      notice={unavailable && !fresh ? <UnavailableNotice checking={pending} retry={retry} handoff={handoff} /> : null}
    />
  );
}
