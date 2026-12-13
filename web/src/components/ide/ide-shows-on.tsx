"use client";

import { Box, Button, Flex, InspectorRow, List, ListItem, ListRow, Stack, Text } from "@fiestaboard/ui";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";

import { ChangePageDialog } from "@/components/home/change-page-dialog";
import { nudgeDisplay, useRefreshHomeStatus } from "@/components/home/use-home-data";
import { useLocale, useTranslations } from "@/i18n/translations";
import { api } from "@/lib/api";
import { pagesCompatibleWithBoard } from "@/lib/board-dimensions";
import { endShowNowToast } from "@/lib/ide/state-toasts";

import { formatDays, formatWallTime, formatWindow } from "./ide-format";
import { IdeWeek } from "./ide-timeline";
import type { CreatorIdeState } from "./use-creator-ide";

/** A Shows on group: a mono caps heading over its rows (DISPLAY, SCHEDULE, COLLECTIONS). */
function ShowsOnGroup({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <Box role="group" aria-labelledby={id} className="flex flex-col">
      <Text as="p" id={id} size="xs" tone="muted" className="font-mono uppercase tracking-wide">
        {label}
      </Text>
      <List gap="0" role="list">
        {children}
      </List>
    </Box>
  );
}

/**
 * D3 (DD-W159): the one control for the page's target display. A display of
 * the page's size retargets the preview and mirror; another size cannot take
 * the template as is, so it offers "Make a copy sized for X" (Figma's Page-tab row).
 */
function IdeDisplayPicker({
  ide,
  onRetarget,
  onCopyFor,
}: {
  ide: CreatorIdeState;
  onRetarget: (boardId: string) => void;
  onCopyFor: (boardId: string) => void;
}) {
  const t = useTranslations("creatorIde");
  const tq = useTranslations("ideQuiet");
  const page = ide.builder.snapshot;
  if (!page || !ide.boards.length) return null;
  return (
    <Box data-slot="ide-display-picker">
      <ShowsOnGroup label={tq("displayGroup")}>
        {ide.boards.map((board) => {
          if (board.id === ide.pageBoardId) {
            // The page's own display: a fact, not an action.
            return (
              <ListItem key={board.id}>
                <ListRow
                  title={board.name}
                  meta={t("thisDisplay")}
                  aria-current="true"
                  variant="plain"
                  className="border-b border-border px-0"
                />
              </ListItem>
            );
          }
          const fits = pagesCompatibleWithBoard(page, board);
          return (
            <ListItem key={board.id}>
              <InspectorRow
                title={board.name}
                detail={fits ? tq("displayRetarget") : tq("copySizedFor", { board: board.name })}
                chevron={!fits}
                onPress={() => (fits ? onRetarget(board.id) : onCopyFor(board.id))}
              />
            </ListItem>
          );
        })}
      </ShowsOnGroup>
    </Box>
  );
}

/**
 * W-2: a running Show now (the display's temporary override) leads Shows on,
 * with its end and a Stop, so the page's live state has one place to end it.
 *
 * A Manual Mode pin ("Until I cancel") leads it too, worded as the state line
 * words it. Clearing a pin does not take the page off the board (the primary
 * falls back to the first page, another display keeps its last frame), so the
 * pin offers Home's way out, choosing another page, rather than a Stop.
 */
function IdeShowingNow({ ide, pageId }: { ide: CreatorIdeState; pageId: string }) {
  const tq = useTranslations("ideQuiet");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const refresh = useRefreshHomeStatus();
  const [changeOn, setChangeOn] = useState<string | null>(null);
  const reread = () => void queryClient.invalidateQueries({ queryKey: ["ide", "active"] });
  const stop = useMutation({
    mutationFn: (boardId: string) => api.clearTemporaryOverride(boardId),
    onSuccess: (_result, boardId) => {
      // A retry that works takes the earlier failure's toast with it (FABLE-2675).
      toast.dismiss(`stop-${boardId}`);
      // Z-6: and the Show now toast, whose Stop this was.
      endShowNowToast(boardId);
      nudgeDisplay(boardId);
      refresh();
      // Y-13: the row goes with the hold; focus goes to a neighbour, not <body>:
      // the header's Show now, else the Inspector tab this row was under.
      void queryClient.invalidateQueries({ queryKey: ["ide", "active"] }).then(() =>
        requestAnimationFrame(() => {
          const active = document.activeElement;
          if (active && active !== document.body) return;
          const next =
            document.querySelector<HTMLElement>('[data-slot="page-editor-primary-action"]:not(:disabled)') ??
            document.querySelector<HTMLElement>('#ide-inspector [role="tab"][aria-selected="true"]');
          next?.focus();
        }),
      );
    },
    // FABLE-2662 deferral 3: the hub kept the page up, so the row stays and says nothing new.
    onError: (_error, boardId) => {
      const name = ide.boards.find((board) => board.id === boardId)?.name ?? boardId;
      toast.error(tq("stopFailed", { board: name }), { id: `stop-${boardId}` });
    },
  });
  const held = ide.showsOn.showingNow.filter((showing) => showing.override || showing.pinned);
  if (!held.length) return null;
  const changeBoard = ide.boards.find((board) => board.id === changeOn);
  return (
    <>
      <ShowsOnGroup label={tq("showingNowGroup")}>
        {held.map((showing) => {
          if (showing.pinned) {
            return (
              <ListItem key={showing.boardId}>
                <ListRow
                  variant="plain"
                  className="border-b border-border px-0"
                  title={tq("pinnedOn", { board: showing.boardName })}
                  trailing={
                    <Button size="sm" variant="secondary" onClick={() => setChangeOn(showing.boardId)}>
                      {tq("changePinned")}
                    </Button>
                  }
                />
              </ListItem>
            );
          }
          const until = formatWallTime(showing.until, locale);
          return (
            <ListItem key={showing.boardId}>
              <ListRow
                variant="plain"
                className="border-b border-border px-0"
                title={
                  until
                    ? tq("overrideUntil", { board: showing.boardName, time: until })
                    : tq("overrideUntilCancel", { board: showing.boardName })
                }
                trailing={
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={stop.isPending}
                    onClick={() => stop.mutate(showing.boardId)}
                  >
                    {tq("stopShowing")}
                  </Button>
                }
              />
            </ListItem>
          );
        })}
      </ShowsOnGroup>
      {/* Home's Change page for the pinned display: Manual Mode, this page marked as showing. */}
      <ChangePageDialog
        open={changeOn !== null}
        onOpenChange={(open) => {
          if (!open) setChangeOn(null);
        }}
        board={changeBoard}
        boardName={changeBoard?.name}
        isPrimary={ide.boards[0]?.id === changeOn}
        scheduleEnabled={false}
        currentPageId={pageId}
        // A timed hold ends back on the pin: name it, as Home does (FABLE-2675).
        manualPageName={ide.builder.snapshot?.name ?? ide.pages.find((page) => page.id === pageId)?.name}
        nextChange={null}
        // F7-1: the hold's end on the hub's clock, as the rows above say it.
        hubClock
        onShown={reread}
      />
    </>
  );
}

/**
 * Shows on (04d 1.6b, H8): when and where this page shows. Schedule entries
 * (direct or through a collection) with "Now" from the hub's instant answer,
 * and each collection's rule dry run at this moment.
 */
export function IdeShowsOn({
  ide,
  pageId,
  showWeek,
  onNavigate,
  onRetarget,
  onCopyFor,
}: {
  ide: CreatorIdeState;
  pageId: string;
  showWeek: boolean;
  onNavigate: (href: string) => void;
  onRetarget: (boardId: string) => void;
  onCopyFor: (boardId: string) => void;
}) {
  const t = useTranslations("creatorIde");
  const tq = useTranslations("ideQuiet");
  const locale = useLocale();
  const dryRuns = useQueries({
    queries: ide.showsOn.collections.map(({ collection }) => ({
      queryKey: ["ide", "dry-run", collection.id],
      queryFn: () => api.dryRunCollection(collection.id, {}),
      refetchInterval: 60_000,
      retry: false,
    })),
  });
  const pageName = (id: string | null | undefined) => ide.pages.find((page) => page.id === id)?.name;
  const empty = !ide.showsOn.entries.length && !ide.showsOn.collections.length && !ide.showsOn.showingNow.length;

  return (
    <Stack gap="3" data-slot="ide-shows-on">
      <IdeShowingNow ide={ide} pageId={pageId} />
      <IdeDisplayPicker ide={ide} onRetarget={onRetarget} onCopyFor={onCopyFor} />
      {showWeek && <IdeWeek ide={ide} />}
      {empty && (
        <Text size="sm" tone="muted">
          {t("showsOnEmpty")}
        </Text>
      )}
      {ide.showsOn.entries.length > 0 && (
        <ShowsOnGroup label={tq("scheduleGroup")}>
          {ide.showsOn.entries.map((entry) => (
            <ListItem key={entry.schedule.id}>
              <InspectorRow
                title={`${formatDays(entry.schedule, t, locale)} ${formatWindow(entry.schedule, locale)}`}
                detail={
                  entry.collection
                    ? t("entryThroughCollection", { board: entry.boardName, name: entry.collection.name })
                    : t("entryDirect", { board: entry.boardName })
                }
                value={entry.now ? t("now") : entry.schedule.enabled ? undefined : t("entryOff")}
                chevron
                onPress={() => onNavigate("/schedule")}
              />
            </ListItem>
          ))}
        </ShowsOnGroup>
      )}
      {ide.showsOn.collections.length > 0 && (
        <ShowsOnGroup label={tq("collectionsGroup")}>
          {ide.showsOn.collections.map(({ collection, position, size }, index) => {
            const run = dryRuns[index]?.data;
            const nowShowing = run?.page_id;
            return (
              <ListItem key={collection.id}>
                <InspectorRow
                  title={collection.name}
                  detail={[
                    t("collectionPlace", { position, size }),
                    run
                      ? nowShowing === pageId
                        ? t("ruleShowsThis")
                        : t("ruleShowsOther", { name: pageName(nowShowing) ?? t("nothing") })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  chevron
                  onPress={() => onNavigate(`/collections/${encodeURIComponent(collection.id)}`)}
                />
              </ListItem>
            );
          })}
        </ShowsOnGroup>
      )}
      {/* Copies are per display in the Display group above (D3); no third entry point here. */}
      <Flex gap="2" className="flex-wrap">
        <Button
          variant="secondary"
          onClick={() => onNavigate(`/schedule?prefill_page_id=${encodeURIComponent(pageId)}`)}
        >
          {t("addEntry")}
        </Button>
        <Button variant="outline" onClick={() => onNavigate("/collections")}>
          {t("addToCollection")}
        </Button>
      </Flex>
    </Stack>
  );
}
