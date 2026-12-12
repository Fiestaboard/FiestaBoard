"use client";

import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Input,
  Label,
  Text,
  useKbdPlatform,
} from "@fiestaboard/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CalendarPlus,
  Copy,
  Ellipsis,
  FileText,
  LayoutGrid,
  Pencil,
  Square,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { ShowNow } from "@/components/collection-show-now";
import { useCurrentBoard } from "@/components/current-board-context";
import { nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import { ideKeys } from "@/components/ide/use-creator-ide";
import { DeletePageDialog } from "@/components/pages/delete-page-dialog";
import { ExportPageDialog } from "@/components/pages/export-page-dialog";
import { useRememberLibraryReturn } from "@/components/pages/library-return";
import { queryKeys, usePages } from "@/hooks/use-board";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useViewTransition } from "@/hooks/use-view-transition";
import { useTranslations } from "@/i18n/translations";
import type { ActiveScheduleResponse, Page, PageDeleteResponse } from "@/lib/api";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/api";
import { pageHistoryApi } from "@/lib/api/page-history";
import { pagesCompatibleWithBoard } from "@/lib/board-dimensions";
import { endShowNowToast } from "@/lib/ide/state-toasts";
import type { LibraryPageState } from "@/lib/library-page-state";
import { clearPreviewCacheForPage } from "@/lib/preview-cache";

/**
 * A library card with its menu (BB-B-8, BB-FP-3, X-10). Everything in it is
 * about the page: Edit (E) · Show now… · Add to Schedule · Duplicate (⌘D) ·
 * Rename… · Export share string · Delete page… (Figma 466:76032's words; the
 * frame's Change Page… is Show now… here, and it has no Rename…). Show now…
 * is the editor's page-scoped step (W-2), not Home's whole-library picker,
 * and Delete page… asks with the editor's words. There is no board action (the old Pause <display> paused the whole
 * display, whatever page it showed). A coarse pointer drops the page-name
 * label and the shortcut letters (303:18724). The ··· button opens it, and so
 * do right-click, Shift+F10 and a long-press on the card, through FiestaUI's
 * `DropdownMenu trigger="context"` (the Home board's menu), which keeps the
 * menu open when the finger lifts.
 */
export function PageCardMenu({
  page,
  state = null,
  children,
}: {
  page: Page;
  /** The card's state (Z-3): where the page is showing changes Delete and adds Stop (F6-4). */
  state?: LibraryPageState | null;
  children: ReactNode;
}) {
  const t = useTranslations("pages");
  const tCommon = useTranslations("common");
  const tBuilder = useTranslations("pageBuilder");
  const tTouch = useTranslations("editorTouch");
  const tPhone = useTranslations("editorHeaderPhone");
  const tIde = useTranslations("creatorIde");
  const { push } = useViewTransition();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // Review M1 (FABLE-2678): an item that opens a dialog must keep the menu from
  // handing focus back to its trigger; for the context menu that trigger is the
  // card, so the dialog's field lost the keys (E opened the editor). The
  // dialog then returns focus to the card, or to ··· when that opened it.
  const opensDialog = useRef(false);
  // Set as Delete page is pressed: the delete hands focus to the next card
  // once the library has refetched, so the closing dialog must not hand it
  // back to this card's ··· (which is about to unmount, leaving focus on
  // <body>). Whichever finished first used to win.
  const deleting = useRef(false);
  const returnFocusTo = useRef<"card" | "button">("button");
  const menuFinalFocus = () => !opensDialog.current;
  const dialogFinalFocus = () =>
    returnFocusTo.current === "card"
      ? (rootRef.current?.querySelector<HTMLElement>("[data-section-item]") ?? true)
      : (rootRef.current?.querySelector<HTMLElement>("[data-page-card-actions]") ?? true);
  // The dialog opens once the menu has finished closing: opened while the
  // menu's own focus handling was still unwinding, the keys could end up on
  // the menu's trigger instead of the field (flaky in tests, M1 in use).
  const pendingDialog = useRef<(() => void) | null>(null);
  const openDialog = (open: () => void) => {
    opensDialog.current = true;
    pendingDialog.current = open;
  };
  const menuClosed = (open: boolean) => {
    if (open) return;
    const pending = pendingDialog.current;
    pendingDialog.current = null;
    pending?.();
  };
  const menuOpened = (open: boolean, from: "card" | "button") => {
    if (!open) return;
    opensDialog.current = false;
    returnFocusTo.current = from;
  };

  const coarse = useCoarsePointer();
  const platform = useKbdPlatform();
  const { currentBoard } = useCurrentBoard();
  const [showNowOpen, setShowNowOpen] = useState(false);
  const [shareString, setShareString] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState<string | null>(null);
  const renameFieldId = useId();
  // The dialog opens with the keys in the field, whatever its own focus
  // management would pick once its open transition settles.
  const renameFieldRef = useRef<HTMLInputElement>(null);
  const rememberReturn = useRememberLibraryReturn();

  const refreshLibrary = () => queryClient.invalidateQueries({ queryKey: queryKeys.pages, refetchType: "active" });

  const duplicate = useMutation({
    mutationFn: () => pageHistoryApi.duplicatePage(page.id, {}),
    onSuccess: (data) => {
      refreshLibrary();
      toast.success(t("toastDuplicated", { name: data.page.name }));
    },
    onError: () => toast.error(t("actionFailed")),
  });

  const exportShare = useMutation({
    mutationFn: () => api.getPageShareString(page.id),
    onSuccess: (data) => setShareString(data.share_string),
    onError: () => toast.error(tBuilder("exportFailed")),
  });

  const { data: library } = usePages();
  const trimmed = renameTo?.trim() ?? "";
  // Review S2: allowed (the hub allows it), but said, as Duplicate avoids it.
  const nameTaken =
    trimmed !== "" &&
    library?.pages.find((other) => other.id !== page.id && other.name.toLowerCase() === trimmed.toLowerCase());

  const rename = useMutation({
    mutationFn: (name: string) => api.updatePage(page.id, { name, expected_revision: page.revision ?? undefined }),
    onSuccess: async (data) => {
      // This card's own element, never a document-wide lookup: a rename that
      // lands after this menu has unmounted (the library left, or remounted)
      // found another card with the same page id and took focus from
      // whatever was in use (the flake in page-card-menu's rename tests).
      const ownCard = () => rootRef.current?.querySelector<HTMLElement>("[data-section-item]") ?? null;
      const pageTop = () => {
        const el = ownCard();
        return el ? el.getBoundingClientRect().top + window.scrollY : null;
      };
      const before = pageTop();
      setRenameTo(null);
      queryClient.invalidateQueries({ queryKey: ["page", page.id] });
      toast.success(t("toastRenamed", { name: data.page.name }));
      await refreshLibrary();
      // Review S4: the new name may sort the card off screen. The refetch
      // resolves before the grid re-sorts and paints, so wait until the card
      // has moved (or a moment has passed: the name kept its place), then
      // centre it if it is out of view and put focus on its ···.
      for (let frame = 0; frame < 30 && ownCard() && pageTop() === before; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const card = ownCard();
      if (!card) return;
      const rect = card.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) card.scrollIntoView({ block: "center" });
      rootRef.current?.querySelector<HTMLElement>("[data-page-card-actions]")?.focus({ preventScroll: true });
    },
    onError: (error: Error) => {
      // Review S1: a stale revision. Re-read the library so the retry carries
      // the fresh revision; the dialog keeps what was typed.
      if (error instanceof ApiError && error.status === 412) {
        void refreshLibrary();
        toast.error(t("renameConflict"));
      } else toast.error(error.message || t("actionFailed"));
    },
  });
  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const name = renameTo?.trim();
    if (name && !rename.isPending) rename.mutate(name);
  };

  const edit = () => {
    rememberReturn(page.id);
    push(`/pages/edit/${page.id}`);
  };

  // The shortcuts the menu shows (desktop only): E edits, ⌘D / Ctrl+D
  // duplicates, from the focused card or its open menu. React bubbles the
  // portalled menu's keys here too; keys typed in this card's dialogs (the
  // Show now search) are not shortcuts.
  const onShortcut = (event: KeyboardEvent) => {
    if (coarse || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    if (!rootRef.current?.contains(target) && !target.closest("[role=menu]")) return;
    const key = event.key.toLowerCase();
    const mod = event.metaKey || event.ctrlKey;
    if (key === "e" && !mod) {
      event.preventDefault();
      edit();
    } else if (key === "d" && mod) {
      event.preventDefault();
      if (!duplicate.isPending) duplicate.mutate();
    }
  };

  const onDeleted = async (data: PageDeleteResponse) => {
    // The card is about to go: hand focus to the next card's menu (or the
    // previous one, or the search) instead of losing it to <body>.
    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-page-card-menu]"));
    const here = rootRef.current ? cards.indexOf(rootRef.current) : -1;
    const next = cards[here + 1] ?? cards[here - 1];
    clearPreviewCacheForPage(page.id);
    // Drop the page's own query before the refetch so nothing asks for it again.
    queryClient.removeQueries({ queryKey: ["page", page.id] });
    if (data.active_page_updated) {
      queryClient.invalidateQueries({ queryKey: queryKeys.activePage(), refetchType: "active" });
      queryClient.invalidateQueries({ queryKey: queryKeys.status, refetchType: "active" });
    }
    await refreshLibrary();
    (
      next?.querySelector<HTMLElement>("[data-page-card-actions]") ??
      document.querySelector<HTMLElement>('input[type="search"]')
    )?.focus();
  };

  // F6-4 (475:78227): a card held on a board by Show now gets `Stop showing on
  // <board>`, second, which answers `Stopped on <board>` and moves the chip at
  // once. A Manual Mode pin has no Stop: clearing it would not take the page
  // off the board (shows-on.ts).
  const refreshHome = useRefreshHomeStatus();
  const held = (state?.showing ?? []).filter((now) => now.held);
  const stop = useMutation({
    mutationFn: (now: { boardId: string; boardName: string }) => api.clearTemporaryOverride(now.boardId),
    onSuccess: (_data, now) => {
      endShowNowToast(now.boardId);
      nudgeDisplay(now.boardId);
      queryClient.setQueryData<ActiveScheduleResponse>(ideKeys.active(now.boardId), (answer) =>
        answer ? { ...answer, temporary_override: { ...answer.temporary_override, active: false } } : answer,
      );
      void queryClient.invalidateQueries({ queryKey: ["ide", "active"] });
      refreshHome();
      toast(tIde("stoppedOn", { board: now.boardName }));
    },
    onError: (_error, now) => toast.error(tIde("stopFailedOn", { board: now.boardName })),
  });

  // Show now… shows this page on the current display, so it is offered only
  // for a page drawn for that display's size (FABLE-2603 M1).
  const fitsCurrent = !!currentBoard && pagesCompatibleWithBoard(page, currentBoard);
  // Z-3 (Figma 466:76032): a finger gets 44 px rows in the popover, 48 px on a
  // phone; a fine pointer keeps the dense 32 px rows.
  const row = coarse ? "min-h-11 max-sm:min-h-12" : undefined;
  const items = (
    <>
      {!coarse && (
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{page.name}</DropdownMenuLabel>
      )}
      {/* The letters are drawn for sight; aria-keyshortcuts announces them. */}
      <DropdownMenuItem className={row} onClick={edit} aria-keyshortcuts={coarse ? undefined : "E"}>
        <Pencil aria-hidden="true" />
        {t("openPage")}
        {!coarse && <DropdownMenuShortcut aria-hidden="true">E</DropdownMenuShortcut>}
      </DropdownMenuItem>
      {held.map((now) => (
        <DropdownMenuItem
          key={now.boardId}
          className={row}
          disabled={stop.isPending}
          // The row goes with the hold: the menu must not hand focus back to
          // its trigger (from a right-click, the card's DIV); it lands on
          // the card's ··· once the menu has closed (FABLE-2690 S6).
          onClick={() =>
            openDialog(() => {
              stop.mutate(now);
              rootRef.current?.querySelector<HTMLElement>("[data-page-card-actions]")?.focus();
            })
          }
          data-stop-showing={now.boardId}
        >
          {/* A filled stop square, not an empty checkbox (F6-8). */}
          <Square aria-hidden="true" className="fill-current" />
          {tPhone("stopShowingOn", { board: now.boardName })}
        </DropdownMenuItem>
      ))}
      {fitsCurrent && (
        <DropdownMenuItem className={row} onClick={() => openDialog(() => setShowNowOpen(true))}>
          <LayoutGrid aria-hidden="true" />
          {t("showNowMenu")}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        className={row}
        onClick={() => push(`/schedule?prefill_page_id=${encodeURIComponent(page.id)}`)}
      >
        <CalendarPlus aria-hidden="true" />
        {tTouch("addToSchedule")}
      </DropdownMenuItem>
      <DropdownMenuItem
        className={row}
        disabled={duplicate.isPending}
        onClick={() => duplicate.mutate()}
        aria-keyshortcuts={coarse ? undefined : platform === "apple" ? "Meta+D" : "Control+D"}
      >
        <Copy aria-hidden="true" />
        {t("duplicate")}
        {!coarse && (
          <DropdownMenuShortcut aria-hidden="true">{platform === "apple" ? "⌘D" : "Ctrl+D"}</DropdownMenuShortcut>
        )}
      </DropdownMenuItem>
      <DropdownMenuItem className={row} onClick={() => openDialog(() => setRenameTo(page.name))}>
        <TextCursorInput aria-hidden="true" />
        {t("renameMenu")}
      </DropdownMenuItem>
      <DropdownMenuItem
        className={row}
        disabled={exportShare.isPending}
        onClick={() => openDialog(() => exportShare.mutate())}
      >
        <FileText aria-hidden="true" />
        {t("exportMenu")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem className={row} variant="destructive" onClick={() => openDialog(() => setConfirmDelete(true))}>
        <Trash2 aria-hidden="true" />
        {t("deletePage")}
      </DropdownMenuItem>
    </>
  );

  return (
    <Box ref={rootRef} data-page-card-menu="" className="group/card relative h-full min-w-0" onKeyDown={onShortcut}>
      <DropdownMenu
        trigger="context"
        onOpenChange={(open) => menuOpened(open, "card")}
        onOpenChangeComplete={menuClosed}
      >
        <DropdownMenuTrigger
          render={<Box className="h-full min-w-0 select-none [-webkit-touch-callout:none] [&>button]:w-full" />}
        >
          {children}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="min-w-56" finalFocus={menuFinalFocus}>
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* A grid card's ··· sits beside its meta block (Figma 297:1824, 40 × 40);
          a list row's at its top right. */}
      <Box className="absolute right-1.5 top-1.5 group-has-[[data-card-meta]]/card:top-auto group-has-[[data-card-meta]]/card:bottom-4">
        <DropdownMenu onOpenChange={(open) => menuOpened(open, "button")} onOpenChangeComplete={menuClosed}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-lg"
              data-page-card-actions=""
              aria-label={t("cardActions", { name: page.name })}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56" finalFocus={menuFinalFocus}>
            {items}
          </DropdownMenuContent>
        </DropdownMenu>
      </Box>
      {showNowOpen && (
        <ShowNow
          itemId={page.id}
          pageScoped
          pageName={page.name}
          onClose={() => setShowNowOpen(false)}
          // The library cards read each board's H8 answer under the editor's
          // keys: re-read them after a send or a Stop (FABLE-2686 M2).
          onShown={() => void queryClient.invalidateQueries({ queryKey: ["ide", "active"] })}
        />
      )}
      <ExportPageDialog shareString={shareString} onOpenChange={(open) => !open && setShareString(null)} />
      <Dialog open={renameTo !== null} onOpenChange={(open) => !open && setRenameTo(null)}>
        <DialogContent className="sm:max-w-md" initialFocus={renameFieldRef} finalFocus={dialogFinalFocus}>
          <Box as="form" onSubmit={submitRename} className="contents">
            <DialogHeader>
              <DialogTitle>{t("renameDialogTitle")}</DialogTitle>
            </DialogHeader>
            <Box className="grid gap-2">
              <Label htmlFor={renameFieldId}>{t("renameLabel")}</Label>
              <Input
                ref={renameFieldRef}
                id={renameFieldId}
                value={renameTo ?? ""}
                onChange={(event) => setRenameTo(event.target.value)}
                onFocus={(event) => event.target.select()}
                aria-describedby={nameTaken ? `${renameFieldId}-taken` : undefined}
                // 16 px: iOS zooms the page into a smaller field (review S5).
                className="text-base sm:text-sm"
                enterKeyHint="done"
                autoFocus
              />
              {nameTaken && (
                <Text id={`${renameFieldId}-taken`} size="xs" tone="muted">
                  {t("renameNameTaken", { name: nameTaken.name })}
                </Text>
              )}
            </Box>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameTo(null)}>
                {tCommon("cancel")}
              </Button>
              <Button type="submit" disabled={!trimmed || rename.isPending}>
                {t("renameAction")}
              </Button>
            </DialogFooter>
          </Box>
        </DialogContent>
      </Dialog>
      {/* The editor's delete confirmation (UX-8-4), naming where the page is held (F6-4). */}
      <DeletePageDialog
        page={page}
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        showing={state?.showing ?? []}
        onDeleteStart={() => {
          deleting.current = true;
        }}
        onDeleted={(data) => void onDeleted(data)}
        onFailed={() => {
          deleting.current = false;
        }}
        finalFocus={() => (deleting.current ? false : dialogFinalFocus())}
      />
    </Box>
  );
}
