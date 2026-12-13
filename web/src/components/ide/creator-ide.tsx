"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Box,
  Button,
  Card,
  CardContent,
  InspectorTabs,
  InspectorTabsContent,
  PreviewStatus,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { toast } from "sonner";

import { useCurrentBoard } from "@/components/current-board-context";
import { nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import type { PageBuilderDraftState, PageBuilderHandle } from "@/components/page-builder";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useRouter } from "@/hooks/use-router";
import { useLocale, useTranslations } from "@/i18n/translations";
import { api, type DeviceType } from "@/lib/api";
import { offersDraft } from "@/lib/ide/edit-state";
import { explorerFitsBeside } from "@/lib/ide/explorer-pref";
import { IDE_DESKTOP_QUERY, type IdeTabId, inspectorTabIds, resolveInspectorTab } from "@/lib/ide/inspector-tabs";
import { OPEN_PROBLEMS_EVENT } from "@/lib/ide/open-problems";
import { templateReferences } from "@/lib/ide/references";
import { endShowNowToast } from "@/lib/ide/state-toasts";

import { type ConsoleTab, IdeConsole, IdeProblemList, IdeSentPanel } from "./ide-console";
import { type ExplorerToggle, IdeExplorer, useExplorerToggle } from "./ide-explorer";
import { formatDays, formatWallTime, formatWindow } from "./ide-format";
import { IdeHistory } from "./ide-history";
import { DuplicateDialog, IdePageTab } from "./ide-page-tab";
import { IdeReferences } from "./ide-references";
import { IdeShowsOn } from "./ide-shows-on";
import { nextShowing } from "./ide-timeline";
import { type CreatorIdeState, useCreatorIde } from "./use-creator-ide";

export interface CreatorIdeProps {
  pageId: string;
  builderRef: RefObject<PageBuilderHandle | null>;
  /** The workspace's Explorer column (page-builder.tsx `workspaceSlots`). */
  explorerSlot: HTMLElement | null;
  /** The end of the template column: the Console goes there (BB-E-7). Omitted: rendered in place. */
  templateSlot?: HTMLElement | null;
  /** The end of the preview column: the status row and Inspector go there. Omitted: rendered in place. */
  previewSlot?: HTMLElement | null;
  /** The preview card's foot (≥ 768 px, UX-6-2): the status line goes there. Null: it heads the Inspector stack. */
  statusSlot?: HTMLElement | null;
  /**
   * The Explorer's open state when the shell owns it: the shell draws the
   * column before the first save and the toolbar's one toggle (UX-5-1).
   */
  explorer?: ExplorerToggle;
  /** The saved page's board kind: whether the Explorer starts open, and whose remembered choice applies (D2). */
  boardKind?: DeviceType;
  /** Increments after each successful header Save. */
  savedTick: number;
  /**
   * D4/D6: the hub draft's state for the header meta ("Draft restored · Discard", "Draft saved 7:44 AM"),
   * and the header's Save draft while a display shows the page.
   */
  onDraftStateChange?: (state: PageBuilderDraftState | undefined) => void;
  /** UX-6-1: the displays that show the page, for the editor's preview target (page-builder.tsx `pageDisplayIds`). */
  onPageDisplaysChange?: (ids: readonly string[]) => void;
}

/** Portals into a workspace slot when the shell gives one; otherwise renders in place. */
function inSlot(slot: HTMLElement | null | undefined, node: ReactNode) {
  if (slot === undefined) return node;
  return slot ? createPortal(node, slot) : null;
}

/**
 * The status line's sentence. Live: where, and until when. Scheduled: when
 * ("Weekdays 7:30 AM–8:30 AM"), never where (the header says "Scheduled on
 * Kitchen") or "next" (X-13: the schedule was stated three times), then
 * "+N more" when other entries show the page too. Not scheduled: the pill says
 * it; the line offers "Add to schedule".
 */
function IdeStatusMessage({
  ide,
  pageId,
  onMore,
  onAddToSchedule,
}: {
  ide: CreatorIdeState;
  pageId: string;
  onMore: () => void;
  /** Before the Schedule opens: it takes the editor's display (F6-7, as the first save's toast did). */
  onAddToSchedule: () => void;
}) {
  const t = useTranslations("creatorIde");
  const tq = useTranslations("ideQuiet");
  const locale = useLocale();
  const showing = ide.showsOn.showingNow[0];
  let text = "";
  // Z-7: what the line may drop whole when it does not fit ("until 4:00 PM").
  let tail = "";
  let action: ReactNode = null;
  if (showing) {
    // A Manual Mode pin has no end: it stays until another page is chosen.
    const until = formatWallTime(showing.until, locale);
    text = t("showingNow", { board: showing.boardName });
    tail = showing.pinned ? t("phoneUntilChange") : until ? t("phoneUntil", { time: until }) : "";
  } else {
    const enabled = ide.showsOn.entries.filter((candidate) => candidate.schedule.enabled);
    const next = nextShowing(ide.showsOn.entries, ide.pages, ide.collections);
    const entry = next?.entry ?? enabled[0];
    if (entry) {
      text = tq("weekLine", {
        days: formatDays(entry.schedule, t, locale),
        window: formatWindow(entry.schedule, locale),
      });
      if (enabled.length > 1) {
        action = (
          <Button variant="link" size="sm" className="h-auto shrink-0 p-0 text-xs" onClick={onMore}>
            {tq("weekMore", { count: enabled.length - 1 })}
          </Button>
        );
      }
    } else {
      action = (
        // FABLE-2691: a 24 px target (44 on a coarse pointer) that overhangs the
        // line instead of growing it.
        <Button
          asChild
          variant="link"
          size="sm"
          className="-my-1 inline-flex h-6 shrink-0 items-center p-0 text-xs pointer-coarse:-my-3.5 pointer-coarse:h-11"
        >
          <Link to={`/schedule?prefill_page_id=${encodeURIComponent(pageId)}`} onClick={onAddToSchedule}>
            {tq("addToSchedule")}
          </Link>
        </Button>
      );
    }
  }
  // One line at every width (X-13), the action keeping its place. Z-7: a drop
  // order, not an ellipsis (as the preview meta, X-16): the sentence that names
  // the board leads and stays; its "· until …" wraps whole onto a second line
  // the fixed height clips, and the title keeps the whole sentence. Only a
  // sentence too long for the line alone is cut, as a last resort.
  return (
    <Text
      as="span"
      size="xs"
      tone="muted"
      data-slot="ide-status-message"
      className="flex min-w-0 items-center gap-1 whitespace-nowrap"
    >
      {text && (
        <Text
          as="span"
          size="xs"
          tone="muted"
          title={tail ? `${text} · ${tail}` : undefined}
          className="flex h-4 min-w-0 flex-wrap overflow-hidden whitespace-pre leading-4"
        >
          <Text as="span" size="xs" tone="muted" className="min-w-0 truncate leading-4">
            {text}
          </Text>
          {tail && (
            <Text as="span" size="xs" tone="muted" className="shrink-0 leading-4">
              {` · ${tail}`}
            </Text>
          )}
        </Text>
      )}
      {text && action && (
        <Text as="span" size="xs" tone="muted" aria-hidden="true">
          ·
        </Text>
      )}
      {action}
    </Text>
  );
}

/**
 * The Creator IDE (web 2.11, Figma 04d 4.3 `184:159319`): Explorer beside the
 * editor, then under it the docked console (template
 * column) and the preview status row with the Inspector (preview column).
 * Below 1024 px the console folds into the Inspector as a sixth Problems tab
 * (Jev desktop_console_two_option) and the week moves into Shows on.
 */
export default function CreatorIde({
  pageId,
  builderRef,
  explorerSlot,
  templateSlot,
  previewSlot,
  statusSlot,
  explorer: explorerProp,
  boardKind = "flagship",
  savedTick,
  onDraftStateChange,
  onPageDisplaysChange,
}: CreatorIdeProps) {
  const t = useTranslations("creatorIde");
  const router = useRouter();
  const ide = useCreatorIde(pageId, builderRef, savedTick);
  const { setCurrentBoardId } = useCurrentBoard();
  const desktop = useMediaQuery(IDE_DESKTOP_QUERY);
  const [tab, setTab] = useState<IdeTabId>("page");
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("problems");
  const [copyOpen, setCopyOpen] = useState(false);
  // D3: "Make a copy sized for X" from Shows on names its display.
  const [copyFor, setCopyFor] = useState<string | null>(null);
  const ownExplorer = useExplorerToggle(boardKind);
  const explorer = explorerProp ?? ownExplorer;
  const activeTab = resolveInspectorTab(tab, desktop);
  const references = useMemo(() => templateReferences(ide.builder.snapshot?.template ?? []), [ide.builder.snapshot]);
  const { pageDisplays } = ide;
  useEffect(() => {
    onPageDisplaysChange?.(pageDisplays);
    // Another page, or no IDE (a new page): its displays no longer apply.
    return () => onPageDisplaysChange?.([]);
  }, [onPageDisplaysChange, pageDisplays]);

  // D4: what the header meta says about the hub draft, and (D6) where the page is
  // live, which is why Save reads "Save draft / Save & update board".
  const restoredDraft = ide.restoredDraft;
  // "Draft saved" only when the draft holds exactly these edits; a draft from
  // elsewhere that autosave leaves alone says so instead (FABLE-2583).
  const draftSavedAt = ide.draft && ide.builder.unsaved && ide.draftInStep ? ide.draft.saved_at : null;
  const autosavePaused = ide.autosavePaused;
  const autosaveFailed = ide.autosaveFailed;
  // D6: Save draft lives in the header (page-builder); the IDE supplies its action.
  const draftOffered = offersDraft(ide.display);
  const { mutate: saveDraftMutate, isPending: savingDraft } = ide.saveDraft;
  const liveBoard = ide.showsOn.showingNow[0]?.boardName ?? null;
  // FABLE-2652 §3.1: the pair shows while the page is scheduled too, so the meta
  // says which board a save would update when nothing shows it yet.
  const scheduledBoard = liveBoard
    ? null
    : (ide.showsOn.entries.find((entry) => entry.schedule.enabled)?.boardName ?? null);
  const { discardRestored, discardOwnedDraft, draftHoldsEdits } = ide;
  // Y-9: the phone header's state line and More's Stop.
  const locale = useLocale();
  const queryClient = useQueryClient();
  const refreshHome = useRefreshHomeStatus();
  const showing = ide.showsOn.showingNow[0];
  const showingUntil = showing && !showing.pinned ? formatWallTime(showing.until, locale) : null;
  const scheduledEntry = showing
    ? null
    : (nextShowing(ide.showsOn.entries, ide.pages, ide.collections)?.entry ??
      ide.showsOn.entries.find((entry) => entry.schedule.enabled) ??
      null);
  const phoneLead = showing
    ? t("liveOn", { board: showing.boardName })
    : scheduledEntry
      ? t("explorerScheduled")
      : t("explorerNotScheduled");
  const phoneDetail = showing
    ? showing.pinned
      ? t("phoneUntilChange")
      : showingUntil
        ? t("phoneUntil", { time: showingUntil })
        : undefined
    : scheduledEntry
      ? formatWindow(scheduledEntry.schedule, locale)
      : undefined;
  const stopBoardId = showing?.override && !showing.pinned ? showing.boardId : null;
  // Z-6: a display that stops showing the page, by any route (a Stop elsewhere,
  // the hold's end, another page chosen at Home), takes its Show now toast with it.
  const showingBoardIds = ide.showsOn.showingNow.map((now) => now.boardId).join("\n");
  const shownBoardsRef = useRef<string[]>([]);
  useEffect(() => {
    const now = showingBoardIds ? showingBoardIds.split("\n") : [];
    for (const boardId of shownBoardsRef.current) if (!now.includes(boardId)) endShowNowToast(boardId);
    shownBoardsRef.current = now;
  }, [showingBoardIds]);
  const stopBoardName = showing?.boardName;
  useEffect(() => {
    if (!onDraftStateChange) return;
    const live = liveBoard
      ? t("liveOn", { board: liveBoard })
      : scheduledBoard
        ? t("scheduledOn", { board: scheduledBoard })
        : undefined;
    const label = autosaveFailed
      ? t("autosaveFailed")
      : restoredDraft
        ? restoredDraft.stale
          ? t("draftRestoredStale")
          : t("draftRestored")
        : autosavePaused
          ? t("autosavePaused")
          : undefined;
    const stop = stopBoardId
      ? () =>
          void api
            .clearTemporaryOverride(stopBoardId)
            .then(() => {
              endShowNowToast(stopBoardId);
              nudgeDisplay(stopBoardId);
              refreshHome();
              void queryClient.invalidateQueries({ queryKey: ["ide", "active"] });
              toast(t("stoppedOn", { board: stopBoardName ?? "" }));
            })
            .catch(() => toast.error(t("stopFailedOn", { board: stopBoardName ?? "" })))
      : null;
    onDraftStateChange({
      phoneLine: { lead: phoneLead, live: !!liveBoard, detail: phoneDetail },
      stopShowing: stop ? { board: stopBoardName ?? "", until: showingUntil ?? undefined, stop } : undefined,
      live,
      liveBoard: liveBoard ?? undefined,
      liveBoardMeta: liveBoard ?? scheduledBoard ?? undefined,
      label,
      draftSavedAt: draftSavedAt ?? undefined,
      savingDraft,
      saveDraft: draftOffered ? () => saveDraftMutate({}) : undefined,
      // X-3: "Draft saved 8:41 AM · Discard" as well as "Draft restored · Discard".
      onDiscard: restoredDraft || draftSavedAt ? () => discardRestored() : undefined,
      discardDraft: discardOwnedDraft,
      draftHoldsEdits,
      // The rename ruling: the page's revision moved under the draft, so the draft
      // this session owns goes and autosave writes it again on the renamed page.
      onRenamed: discardOwnedDraft,
    });
  }, [
    onDraftStateChange,
    restoredDraft,
    draftSavedAt,
    autosavePaused,
    autosaveFailed,
    liveBoard,
    scheduledBoard,
    discardRestored,
    discardOwnedDraft,
    draftHoldsEdits,
    draftOffered,
    phoneLead,
    phoneDetail,
    stopBoardId,
    stopBoardName,
    showingUntil,
    queryClient,
    refreshHome,
    savingDraft,
    saveDraftMutate,
    t,
  ]);
  useEffect(() => () => onDraftStateChange?.(undefined), [onDraftStateChange]);

  const problemCount = ide.problems.length;
  const [consoleOpened, setConsoleOpened] = useState(false);
  // Its settled state from the first paint: the one line until the first check
  // (and the cards) have answered, so it never opens on a count that then goes.
  const consoleQuiet = (!ide.problemsChecked || problemCount === 0) && !consoleOpened;
  /** Opens the docked console on Problems and puts keyboard focus there (the line or tabs swap under it). */
  const openConsole = () => {
    setConsoleOpened(true);
    setConsoleTab("problems");
    requestAnimationFrame(() => {
      const region = document.getElementById("ide-console");
      region?.scrollIntoView({ block: "nearest" });
      region?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    });
  };
  const openProblems = () => {
    if (desktop) {
      openConsole();
      return;
    }
    setTab("problems");
    document.getElementById("ide-inspector")?.scrollIntoView({ block: "nearest" });
  };

  // The preview's Missing panel links here too (UX-4-4).
  const openProblemsRef = useRef(openProblems);
  useEffect(() => {
    openProblemsRef.current = openProblems;
  });
  useEffect(() => {
    const open = () => openProblemsRef.current();
    window.addEventListener(OPEN_PROBLEMS_EVENT, open);
    return () => window.removeEventListener(OPEN_PROBLEMS_EVENT, open);
  }, []);

  const tabs = inspectorTabIds(desktop).map((id) => ({ value: id, label: t(`tab.${id}`) }));
  /** "+N more" on the status line: the page's entries are Inspector › Shows on's. */
  const openShowsOn = () => {
    setTab("shows-on");
    document.getElementById("ide-inspector")?.scrollIntoView({ block: "nearest" });
  };

  // The Console: the foot of the template column (184:159319). No Timeline card until the kit WeekStrip (X-13).
  const consoleRegions = (
    <Stack gap="3" data-slot="ide-template-regions" className="min-w-0">
      <Card className="gap-0 py-0">
        {/* M1: with no problems the console is one 40 px line until opened. */}
        <CardContent className={consoleQuiet ? "p-0" : "p-3.5"}>
          <IdeConsole
            ide={ide}
            tab={consoleTab}
            onTabChange={setConsoleTab}
            quiet={consoleQuiet}
            onOpen={() => openConsole()}
            onCollapse={
              problemCount === 0
                ? () => {
                    setConsoleOpened(false);
                    // The tabs unmount as the line mounts: focus follows to the line.
                    requestAnimationFrame(() =>
                      document.querySelector<HTMLElement>('#ide-console [data-slot="ide-console-line"]')?.focus(),
                    );
                  }
                : undefined
            }
          />
        </CardContent>
      </Card>
    </Stack>
  );
  // Z-9: no count until the first check answers (it said "0 problems", then "2 problems").
  const problemsAction = ide.problemsChecked
    ? {
        problems: problemCount,
        onOpenProblems: openProblems,
        problemsLabel: (count: number) => t("problemsLink", { count }),
        problemsDirection: desktop ? ("down" as const) : ("right" as const),
      }
    : {};
  // The Schedule owns the globally selected display: carry the one the editor
  // previews and checks the page as into it before it loads.
  const carryDisplayToSchedule = () => {
    const boardId = builderRef.current?.getPreviewBoardId();
    if (boardId) setCurrentBoardId?.(boardId);
  };
  const status = (
    <PreviewStatus
      data-slot="ide-preview-status"
      display={ide.display}
      displayLabel={t(`display.${ide.display}`)}
      // The kit's message is a string; this one carries "+N more" or "Add to
      // schedule" too (X-13). Kit ask: a ReactNode message (KIT-ASKS W5-A2).
      message={
        (
          <IdeStatusMessage ide={ide} pageId={pageId} onMore={openShowsOn} onAddToSchedule={carryDisplayToSchedule} />
        ) as unknown as string
      }
      // One line (X-13): the pill and the problems link keep their width, the sentence gives way.
      className="flex-nowrap [&_[data-slot=preview-status-display]]:shrink-0 [&_[data-slot=preview-status-display]]:whitespace-nowrap [&_[data-slot=preview-status-message]]:flex [&_[data-slot=preview-status-message]]:min-w-0 [&_[data-slot=preview-status-problems]]:shrink-0 [&_[data-slot=preview-status-problems]]:whitespace-nowrap"
      // The header meta is the one place for the save state (D6, UX-1-1): no
      // Saved, Unsaved or Draft chip here. Testing (mirroring) is not a save state.
      editState={ide.editState === "testing" ? ide.editState : undefined}
      editStateLabel={t(`edit.${ide.editState}`)}
      {...problemsAction}
    />
  );
  // The Inspector (and the status line on a phone): the foot of the preview
  // column. Below 1024 px the stack under the template and the preview.
  const previewRegions = (
    <Box
      as="section"
      aria-label={t("regionLabel")}
      data-slot="creator-ide"
      data-layout={desktop ? "desktop" : "compact"}
      // F6-7: the end clears the phone dock and one toast over it (64 + 16 + 48 px).
      className="flex min-w-0 flex-col gap-3 px-2 pb-32 lg:px-0 lg:pb-0"
    >
      {!statusSlot && status}
      <Card className="gap-0 py-0" id="ide-inspector">
        <CardContent className="p-3.5">
          <InspectorTabs
            aria-label={t("inspector")}
            tabs={tabs}
            value={activeTab}
            onValueChange={(value) => value && setTab(value as IdeTabId)}
            counts={desktop || problemCount === 0 ? undefined : { problems: problemCount }}
          >
            <InspectorTabsContent value="data" className="pt-2">
              <IdeReferences references={references.variables} emptyLabel={t("noData")} mono />
            </InspectorTabsContent>
            <InspectorTabsContent value="logic" className="pt-2">
              <IdeReferences references={references.formulas} emptyLabel={t("noLogic")} mono />
            </InspectorTabsContent>
            {/* Panels that always hold rows are not a Tab stop of their own (BB-E-22): the
              first row is, so Page duration isn't announced twice. */}
            <InspectorTabsContent value="page" className="pt-2" tabIndex={-1}>
              <IdePageTab
                ide={ide}
                builderRef={builderRef}
                onMakeCopy={() => {
                  setCopyFor(null);
                  setCopyOpen(true);
                }}
              />
            </InspectorTabsContent>
            <InspectorTabsContent value="shows-on" className="pt-2" tabIndex={-1}>
              <IdeShowsOn
                ide={ide}
                pageId={pageId}
                showWeek={!desktop}
                onNavigate={(href) => router.push(href)}
                onRetarget={(boardId) => builderRef.current?.setPreviewBoard(boardId)}
                onCopyFor={(boardId) => {
                  setCopyFor(boardId);
                  setCopyOpen(true);
                }}
              />
            </InspectorTabsContent>
            {!desktop && (
              <InspectorTabsContent value="problems" className="pt-2">
                <Stack gap="3">
                  <IdeProblemList
                    problems={[...ide.problems, ...ide.warnings]}
                    emptyLabel={t("noProblems")}
                    layout="stacked"
                    size="touch"
                  />
                  <IdeSentPanel ide={ide} size="touch" />
                </Stack>
              </InspectorTabsContent>
            )}
            <InspectorTabsContent value="history" className="pt-2">
              <IdeHistory ide={ide} pageId={pageId} />
            </InspectorTabsContent>
          </InspectorTabs>
        </CardContent>
      </Card>
    </Box>
  );

  return (
    <>
      {explorerSlot &&
        desktop &&
        explorer.open &&
        createPortal(
          <IdeExplorer
            ide={ide}
            pageId={pageId}
            references={references}
            // Below 1280 the Explorer lies over the template: it closes once the caret is there.
            onJump={() => !explorerFitsBeside() && explorer.dismiss(false)}
          />,
          explorerSlot,
        )}
      {desktop && inSlot(templateSlot, consoleRegions)}
      {inSlot(previewSlot, previewRegions)}
      {statusSlot && createPortal(status, statusSlot)}
      <AlertDialog open={ide.draftConflict} onOpenChange={(open) => !open && ide.dismissDraftConflict()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("draftConflictTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("draftConflictDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("keepDraft")}</AlertDialogCancel>
            <Button variant="destructive" disabled={savingDraft} onClick={() => saveDraftMutate({ overwrite: true })}>
              {t("replaceDraft")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <DuplicateDialog open={copyOpen} onOpenChange={setCopyOpen} ide={ide} pageId={pageId} boardId={copyFor} />
    </>
  );
}
