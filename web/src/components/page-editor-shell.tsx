"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Flex,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type BlockerFunction, useBlocker, useNavigate } from "react-router";
import { toast } from "sonner";

import {
  IdeExplorerPlaceholder,
  IdeExplorerToggle,
  useExplorerOverlayDismiss,
  useExplorerToggle,
} from "@/components/ide/ide-explorer";
import {
  PageBuilder,
  type PageBuilderDraftState,
  type PageBuilderHandle,
  type PageBuilderWorkspaceSlots,
} from "@/components/page-builder";
import { usePageEditorBridge } from "@/components/page-editor-bridge-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTranslations } from "@/i18n/translations";
import type { DeviceType } from "@/lib/api";
import { api } from "@/lib/api";
import { IDE_DESKTOP_QUERY } from "@/lib/ide/inspector-tabs";
import { changedPageSettings, type PageSettings } from "@/lib/ide/page-settings";
import { draftKeptToastId, endDraftKeptToast } from "@/lib/ide/state-toasts";
import { cn } from "@/lib/utils";

// The Creator IDE (web 2.11) only exists for a saved page; its chunk loads
// with the editor route instead of the app shell.
const CreatorIde = lazy(() => import("@/components/ide/creator-ide"));

const CHANGED_LINES_SHOWN = 3;
const CHANGED_TEXT_MAX = 24;

/** The lines that differ from the saved page (1-based, up to three) and the saved time. */
export function changedLinesSummary(
  current: readonly string[] | null | undefined,
  saved: readonly string[] | null | undefined,
  savedAt: string | null | undefined,
): { count: number; lines: { line: number; text: string }[]; since: string | null } {
  if (!current) return { count: 0, lines: [], since: null };
  const before = saved ?? [];
  const lines: { line: number; text: string }[] = [];
  for (let index = 0; index < Math.max(current.length, before.length); index += 1) {
    if ((current[index] ?? "") === (before[index] ?? "")) continue;
    const text = (current[index] ?? "").replace(/\{\{\s*|\s*\}\}/g, "").trim();
    lines.push({
      line: index + 1,
      text: text.length > CHANGED_TEXT_MAX ? `${text.slice(0, CHANGED_TEXT_MAX)}…` : text,
    });
  }
  const since = savedAt ? new Date(savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  return { count: lines.length, lines: lines.slice(0, CHANGED_LINES_SHOWN), since };
}

export interface PageEditorShellProps {
  pageId?: string;
  /** Device type for new pages (ignored when pageId is set). */
  deviceType?: DeviceType;
  /** Display selected in the Pages filter for a new page. */
  targetBoardId?: string;
  /** If true, ignore and clear any saved draft for a new page. */
  skipDraft?: boolean;
  onClose: () => void;
  onSave: () => void;
  /** A new page was created by its first save (BB-B-9). */
  onCreated?: (pageId: string) => void;
  /** The editor's unsaved state changed (PageBuilder `onDirtyChange`): the tab title's "• " (X-15). */
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Hosts the page builder and registers it with the global AI panel bridge
 * so the AI assistant can read and edit the current page from anywhere
 * in the app.
 */
export function PageEditorShell({
  pageId,
  deviceType,
  targetBoardId,
  skipDraft,
  onClose,
  onSave,
  onCreated,
  onDirtyChange,
}: PageEditorShellProps) {
  const builderRef = useRef<PageBuilderHandle>(null);
  const { register, unregister } = usePageEditorBridge();
  const t = useTranslations("pageBuilder");
  const [blockedName, setBlockedName] = useState<string | null>(null);
  const [blockedTemplate, setBlockedTemplate] = useState<string[] | null>(null);
  const [blockedSettings, setBlockedSettings] = useState<PageSettings | null>(null);
  const [draftState, setDraftState] = useState<PageBuilderDraftState | undefined>(undefined);
  const draftStateRef = useRef(draftState);
  useEffect(() => {
    draftStateRef.current = draftState;
  }, [draftState]);
  const keptDraftRef = useRef<{ pageId?: string; name?: string }>({});
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation }) => {
    // Query/hash updates within this editor do not discard its form state.
    const staysOnPage =
      currentLocation.pathname === nextLocation.pathname &&
      new URLSearchParams(currentLocation.search).get("id") === new URLSearchParams(nextLocation.search).get("id");
    // X-2: edits the hub draft already holds are not lost by leaving (the page
    // reopens with "Draft restored · Discard"), so there is nothing to ask.
    if (staysOnPage || !(builderRef.current?.hasUnsavedChanges() ?? false)) return false;
    const block = !draftStateRef.current?.draftHoldsEdits?.();
    // Review of #2679 M1: leaving with a draft is not silent. The library still
    // shows the saved page, so say where the edits went and offer the way back.
    if (!block) {
      const kept = keptDraftRef.current;
      if (kept.pageId) {
        const board = draftStateRef.current?.liveBoardMeta;
        toast(t("draftKeptTitle", { name: kept.name ?? "" }), {
          id: draftKeptToastId(kept.pageId),
          duration: 8000,
          description: board ? t("draftKeptBoard", { board }) : t("draftKeptUnchanged"),
          action: { label: t("draftKeptOpen"), onClick: () => navigateRef.current(`/pages/edit/${kept.pageId}`) },
        });
      }
    }
    // The phone sheet names the page it would discard (BB-B-22).
    if (block) {
      const current = builderRef.current?.getCurrentPage?.();
      setBlockedName(current?.name?.trim() || null);
      setBlockedTemplate(current?.template ?? null);
      setBlockedSettings(current ?? null);
    }
    return block;
    // t is read through the render that registered the blocker; its words don't change while it stands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const blocker = useBlocker(shouldBlock);
  const phone = useMediaQuery("(max-width: 639px)");
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const resetBlockedNavigation = () => {
    if (blocker.state === "blocked") blocker.reset();
  };
  const discardAndLeave = () => {
    // D4: Discard also drops the hub draft this session kept of these edits.
    void draftStateRef.current?.discardDraft?.();
    // Y-3: and a new page's text kept in this browser, so the next New Page is empty.
    builderRef.current?.discardLocalDraft?.();
    // Let the router unmount the confirmation; resetting here can cancel a POP.
    if (blocker.state === "blocked") blocker.proceed();
  };

  // Reads the builder's page query without fetching it itself (the builder
  // owns the fetch): the Creator IDE mounts only around a page that loaded,
  // never under "This page doesn't exist" or a page just deleted (BB-B-16, -27).
  // A new page's first save gives it an id without a route change (BB-B-9);
  // from then on it has the saved page's Creator IDE in the same frame (BB-E-11).
  const [createdId, setCreatedId] = useState<string>();
  const editorPageId = pageId ?? createdId;
  const handleCreated = (id: string) => {
    setCreatedId(id);
    onCreated?.(id);
  };
  const { data: loadedPage } = useQuery({
    queryKey: ["page", editorPageId],
    queryFn: () => api.getPage(editorPageId!),
    enabled: false,
  });
  // The kept-draft toast names the page as the library does: its saved name.
  useEffect(() => {
    keptDraftRef.current = { pageId: editorPageId, name: loadedPage?.name };
  }, [editorPageId, loadedPage?.name]);
  // Z-6: the page is open again, by the toast's Open or any other way, so its
  // "kept as a draft · Open" goes instead of following the reader into it.
  useEffect(() => {
    if (editorPageId) endDraftKeptToast(editorPageId);
  }, [editorPageId]);
  // The workspace columns' slots (page-builder.tsx): the IDE portals into them.
  const [explorerSlot, setExplorerSlot] = useState<HTMLElement | null>(null);
  const [templateSlot, setTemplateSlot] = useState<HTMLElement | null>(null);
  const [previewSlot, setPreviewSlot] = useState<HTMLElement | null>(null);
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const [toolbarStartSlot, setToolbarStartSlot] = useState<HTMLElement | null>(null);
  const workspaceSlots = useMemo<PageBuilderWorkspaceSlots>(
    () => ({
      explorer: setExplorerSlot,
      template: setTemplateSlot,
      preview: setPreviewSlot,
      status: setStatusSlot,
      toolbarStart: setToolbarStartSlot,
    }),
    [],
  );
  // The Explorer's open state lives here, so the column is the same before
  // the first save (a placeholder) and after it (the IDE's Explorer).
  // Keyed on the kind the builder actually edits: a new page adopts the
  // selected display's kind before its first save (BB-E-11).
  const [builderKind, setBuilderKind] = useState<DeviceType>();
  const explorer = useExplorerToggle(builderKind ?? loadedPage?.device_type ?? deviceType ?? "flagship");
  const desktop = useMediaQuery(IDE_DESKTOP_QUERY);
  // D8: below 1280 the open Explorer lies over the template and dismisses like a panel.
  const explorerOverlay = useMediaQuery("(min-width: 1024px) and (max-width: 1279px)");
  useExplorerOverlayDismiss(explorer, explorerSlot, explorerOverlay);
  // UX-5-1: one toggle at the toolbar row's left end, before and after the first save.
  const explorerToggle =
    toolbarStartSlot && desktop ? createPortal(<IdeExplorerToggle toggle={explorer} />, toolbarStartSlot) : null;
  const ideMounted = Boolean(editorPageId && loadedPage);
  const explorerPlaceholder =
    explorerSlot && desktop
      ? createPortal(<IdeExplorerPlaceholder toggle={explorer} saved={Boolean(editorPageId)} />, explorerSlot)
      : null;
  // What the desktop guard lists (BB-E-19): the changed lines and when the page was saved.
  const discardSummary = changedLinesSummary(
    blocker.state === "blocked" ? blockedTemplate : undefined,
    loadedPage?.template,
    loadedPage?.updated_at ?? loadedPage?.created_at,
  );
  // UX-7-1: Page-tab settings are unsaved edits too, so the list names them.
  const tq = useTranslations("ideQuiet");
  const changedSettings = changedPageSettings(blocker.state === "blocked" ? blockedSettings : null, loadedPage).map(
    (key) => (key === "duration" ? tq("settingDuration") : tq("settingTransition")),
  );
  const [savedTick, setSavedTick] = useState(0);
  // UX-6-1: the displays that show the page (from the IDE), so the editor previews it as one of them.
  const [pageDisplayIds, setPageDisplayIds] = useState<readonly string[]>();
  const handleSave = () => {
    setSavedTick((tick) => tick + 1);
    onSave();
  };

  const call = <K extends keyof PageBuilderHandle>(key: K): PageBuilderHandle[K] | undefined =>
    builderRef.current?.[key];

  useEffect(() => {
    register({
      getSnapshot: () => call("getCurrentPage")?.() ?? null,
      getPageId: () => call("getPageId")?.() ?? pageId,
      hasUnsavedChanges: () => call("hasUnsavedChanges")?.() ?? false,
      revealText: () => call("revealText")?.(),
      beginStaging: () => call("beginStaging")?.(),
      stageName: (value) => call("stageName")?.(value),
      stageLine: (index, value) => call("stageLine")?.(index, value),
      stageDeviceType: (value) => call("stageDeviceType")?.(value),
      discardStaging: () => call("discardStaging")?.(),
      reloadFromServer: () => call("reloadFromServer")?.() ?? Promise.resolve(),
    });
    return () => unregister();
  }, [register, unregister, pageId]);

  return (
    <>
      {phone ? (
        <Sheet
          modal
          open={blocker.state === "blocked"}
          onOpenChange={(open) => {
            if (!open) resetBlockedNavigation();
          }}
        >
          <SheetContent side="bottom" role="alertdialog" grabber scrim initialFocus={keepEditingRef}>
            {/* 316:91801: the page by name, the saved version stays on the
                board; the text keeps clear of the close button (BB-B-22). */}
            <SheetHeader className="pr-12">
              <SheetTitle>
                {blockedName ? t("discardChangesTitleNamed", { name: blockedName }) : t("discardChangesTitle")}
              </SheetTitle>
              {/* F7-4b: a page never saved has no saved version on a display; it is the page that goes. */}
              <SheetDescription>
                {loadedPage ? t("discardChangesSavedVersion") : t("discardNewPageGone")}
              </SheetDescription>
            </SheetHeader>
            <SheetFooter className="flex-col gap-2">
              <Button
                ref={keepEditingRef}
                variant="outline"
                size="touch"
                className="w-full"
                onClick={resetBlockedNavigation}
              >
                {t("keepEditing")}
              </Button>
              <Button variant="destructive" size="touch" className="w-full" onClick={discardAndLeave}>
                {t("discardChanges")}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      ) : (
        <AlertDialog
          open={blocker.state === "blocked"}
          onOpenChange={(open) => {
            if (!open) resetBlockedNavigation();
          }}
        >
          {/* BB-E-19: the desktop guard as Figma 306:32302 draws it. */}
          <AlertDialogContent initialFocus={keepEditingRef}>
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-4 top-4 rounded-full"
              aria-label={t("discardDialogClose")}
              onClick={resetBlockedNavigation}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
            <AlertDialogHeader className="pr-12">
              <AlertDialogTitle>
                {blockedName ? t("discardChangesTitleNamed", { name: blockedName }) : t("discardChangesTitle")}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {discardSummary.lines.length > 0 && discardSummary.since
                  ? t("discardChangesSince", { count: discardSummary.count, time: discardSummary.since })
                  : t("discardChangesLost")}{" "}
                {/* Only a saved page has a saved version on display (FABLE-2583). */}
                {loadedPage &&
                  (draftState?.liveBoard
                    ? t("discardChangesBoardKeeps", { board: draftState.liveBoard })
                    : t("discardChangesDisplaysKeep"))}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {(discardSummary.lines.length > 0 || changedSettings.length > 0) && (
              <Text size="xs" className="font-mono uppercase" data-testid="discard-changed-lines">
                {[
                  t("discardChangedLabel"),
                  ...discardSummary.lines.map(({ line, text }) =>
                    text ? t("discardChangedLine", { line, text }) : t("discardChangedLineEmpty", { line }),
                  ),
                  ...changedSettings,
                ].join(" · ")}
              </Text>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel ref={keepEditingRef}>{t("keepEditing")}</AlertDialogCancel>
              <Button variant="destructive" onClick={discardAndLeave}>
                {t("discardChanges")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      <Flex className="flex-1 min-h-0 w-full overflow-hidden">
        {/* No padding of its own: it sits in the Pages section's card, which
          already puts the editor on the content column. */}
        {/* The end of the scroll area clears the fixed touch toolbar (BB-B-29)
            and one toast over it (F6-7): 64 px dock + 16 px gap + 48 px toast, so
            the last card can always be scrolled clear. With the IDE in the
            workspace, its own bottom padding already does. */}
        <Stack
          data-slot="page-editor-scroll"
          className={cn(
            "h-full w-full min-w-0 flex-1 overflow-y-auto",
            !editorPageId && "max-md:pb-32 pointer-coarse:pb-32",
          )}
        >
          <PageBuilder
            embedded
            ref={builderRef}
            pageId={pageId}
            deviceType={deviceType}
            targetBoardId={targetBoardId}
            pageDisplayIds={pageDisplayIds}
            skipDraft={skipDraft}
            onClose={onClose}
            onSave={handleSave}
            onCreated={handleCreated}
            draftState={draftState}
            workspaceSlots={workspaceSlots}
            explorerOpen={explorer.open}
            onDeviceTypeChange={setBuilderKind}
            onDirtyChange={onDirtyChange}
          />
          {/* Until the IDE is up (a new page, or its chunk still loading), the
              Explorer column keeps its frame so nothing moves (BB-E-11). */}
          {!ideMounted && explorerPlaceholder}
          {explorerToggle}
          {editorPageId && loadedPage && (
            <Suspense fallback={explorerPlaceholder}>
              <CreatorIde
                pageId={editorPageId}
                builderRef={builderRef}
                explorerSlot={explorerSlot}
                templateSlot={templateSlot}
                previewSlot={previewSlot}
                statusSlot={statusSlot}
                explorer={explorer}
                boardKind={loadedPage.device_type}
                savedTick={savedTick}
                onDraftStateChange={setDraftState}
                onPageDisplaysChange={setPageDisplayIds}
              />
            </Suspense>
          )}
        </Stack>
      </Flex>
    </>
  );
}
