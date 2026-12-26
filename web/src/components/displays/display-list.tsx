import {
  Badge,
  Box,
  Card,
  Flex,
  Heading,
  ListItem,
  ListRow,
  ListRowChevron,
  ListRowGroup,
  Stack,
  StatusDot,
  Text,
} from "@fiestaboard/ui";
import { useQueries, useQuery } from "@tanstack/react-query";

import { BoardSizeIndicator } from "@/components/board-size-indicator";
import { BOARD_DETAIL_KEY } from "@/components/home/use-home-data";
import { useDisplayBoards } from "@/components/settings/display-settings";
import { isVirtualBoard } from "@/components/settings/output-boards";
import Link from "@/components/smart-link";
import { useBelowRail } from "@/hooks/use-below-rail";
import { queryKeys, usePages, useStatus } from "@/hooks/use-board";
import { VIEWER_SESSIONS_QUERY_KEY } from "@/hooks/use-displays-needing-a-look";
import { useMediaQuery } from "@/hooks/use-media-query";
import { PANELS_QUERY_KEY } from "@/hooks/use-panel-targets";
import { useSignInEnabled } from "@/hooks/use-sign-in-enabled";
import { useLocale, useTranslations } from "@/i18n/translations";
import { api, sessionsApi } from "@/lib/api";
import { ATTENTION_KINDS, displayConnection, displayConnectionTone, isBoardOutOfSync } from "@/lib/display-connection";
import { panelViewer } from "@/lib/status-banners";

import { DisplayDetail } from "./display-detail";
import { DisplayChangePageButton } from "./display-header-actions";

/** Fleet facts stay hub-sourced; an absent health report never means Online. */
export function DisplayList({
  outputName,
  selection,
  onSelectionChange,
}: {
  outputName: (board: ReturnType<typeof useDisplayBoards>["boards"][number]) => string;
  /**
   * The display the detail pane shows. Owned by the page: the list remounts
   * when the page swaps its phone and rail layouts, and a selection held here
   * fell back to the first display each time.
   */
  selection: string | null;
  onSelectionChange: (boardId: string) => void;
}) {
  const t = useTranslations("displays.fleet");
  const td = useTranslations("displays");
  const tn = useTranslations("home.nowShowing");
  const locale = useLocale();
  const phone = useBelowRail();
  const compact = useMediaQuery("(max-width: 1023.98px)");
  const displays = useDisplayBoards();
  const selected = displays.boards.find((board) => board.id === selection) ?? displays.boards[0];
  const { data: pages } = usePages();
  // Same shared poll as `displays.statusFor`: a failed refresh is not evidence now.
  const { isError: statusFailed } = useStatus();
  const states = useQueries({
    queries: displays.boards.map((board) => ({
      queryKey: queryKeys.boardCurrentMessage(board.id),
      queryFn: () => api.getBoardCurrentMessage(board.id),
      refetchInterval: board.paused ? (false as const) : 30_000,
    })),
  });
  const details = useQueries({
    queries: displays.boards.map((board) => ({
      queryKey: [BOARD_DETAIL_KEY, board.id],
      queryFn: () => api.getBoardDetail(board.id),
      refetchInterval: 60_000,
    })),
  });
  const { data: panels } = useQuery({ queryKey: PANELS_QUERY_KEY, queryFn: () => api.listPanels() });
  const signInOn = useSignInEnabled();
  const { data: sessions } = useQuery({
    queryKey: VIEWER_SESSIONS_QUERY_KEY,
    queryFn: () => sessionsApi.listSessions(),
    // Signed-in TVs exist only with sign-in on (B20).
    enabled: displays.boards.some(isVirtualBoard) && signInOn,
    retry: false,
    refetchInterval: 60_000,
  });
  const pageName = (id: string | null | undefined) => pages?.pages.find((page) => page.id === id)?.name;
  const clock = (iso: string | null | undefined) => {
    if (!iso || Number.isNaN(Date.parse(iso))) return null;
    return new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  };
  const rows = displays.boards.map((board, index) => {
    const status = statusFailed ? undefined : displays.statusFor(board.id);
    const health = status?.health;
    const state = states[index].data;
    const detail = details[index].data;
    const panel = panels?.panels.find((item) => item.board_id === board.id);
    const viewer =
      panel && !panel.is_display && sessions ? panelViewer(panel.id, sessions.sessions, Date.now()) : undefined;
    const kind = displayConnection({
      status,
      paused: board.paused === true,
      outOfSync: isBoardOutOfSync(state),
      viewer,
      virtual: isVirtualBoard(board),
    });
    const group = ATTENTION_KINDS.includes(kind) ? "attention" : kind === "online" ? "online" : "other";
    const last = clock(health?.last_connected_at);
    const until = clock(detail?.next_change_at);
    const next = pageName(detail?.next_page_id);
    const healthCause =
      kind === "unreachable" && last
        ? t("lastConnected", { time: last })
        : kind === "outOfSync" && clock(health?.last_update_at)
          ? t("lastUpdate", { time: clock(health?.last_update_at)! })
          : kind === "noViewer"
            ? t("noViewerHint")
            : undefined;
    const current = pageName(detail?.resolved_page_id ?? status?.active_page_id);
    const cause = healthCause ?? (until && next ? t("nextChange", { time: until, page: next }) : current);
    const override =
      detail?.override_expires_at && Date.parse(detail.override_expires_at) > Date.now()
        ? clock(detail.override_expires_at)
        : null;
    const overrideSummary = override
      ? kind === "online" && detail?.schedule_enabled === true
        ? tn("overrideOutcome", { time: override })
        : t("overrideUntil", { time: override })
      : undefined;
    const compactCause = healthCause ?? overrideSummary ?? (until && next ? t("nextCompact", { page: next }) : current);
    const extraOverride = healthCause && override ? t("overrideUntil", { time: override }) : undefined;
    return { board, kind, group, cause, compactCause, override, extraOverride };
  });
  return (
    <Box
      className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1.54fr)_minmax(0,1fr)]"
      data-testid="display-list-detail"
    >
      <Stack gap="3" className="min-w-0">
        {(["attention", "online", "other"] as const).map((group) => {
          const items = rows.filter((row) => row.group === group);
          if (!items.length) return null;
          return (
            <Stack key={group} gap="2">
              <Heading level={2} size="sm" className="font-mono uppercase text-muted-foreground">
                {t(group)}
              </Heading>
              <ListRowGroup aria-label={t(group)}>
                {items.map(({ board, kind, cause, compactCause, override, extraOverride }) => (
                  <ListItem key={board.id}>
                    <ListRow
                      data-testid="display-card"
                      data-section-item={board.id}
                      selected={!phone && selected?.id === board.id}
                      size="touch"
                      layout={compact ? "inline" : "auto"}
                      className={
                        compact
                          ? "[&_[data-slot=list-row-title]]:text-sm [&_[data-slot=list-row-description]]:text-xs [&_[data-slot=list-row-meta]]:self-start"
                          : undefined
                      }
                      render={
                        <Link
                          href={`/displays/${encodeURIComponent(board.id)}`}
                          onClick={(event) => {
                            if (phone || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                            event.preventDefault();
                            onSelectionChange(board.id);
                          }}
                        />
                      }
                      leading={<StatusDot size="sm" status={displayConnectionTone(kind)} />}
                      title={board.name || td("unnamed")}
                      description={
                        <>
                          <Text as="span" size="sm" tone="muted" className={compact ? "sr-only" : undefined}>
                            {/* No name yet (a plugin's, while the outputs load):
                                no empty part and no separator for it (A22). */}
                            {outputName(board) && (
                              <>
                                <Text as="span" data-testid="display-output" size="xs">
                                  {outputName(board)}
                                </Text>
                                {" · "}
                              </>
                            )}
                            <BoardSizeIndicator
                              deviceType={board.device_type}
                              notesWide={board.notes_wide}
                              notesTall={board.notes_tall}
                              gridRows={board.grid_rows}
                              gridCols={board.grid_cols}
                            />
                            {(cause || (compact && compactCause)) && " · "}
                          </Text>
                          {(cause || (compact && compactCause)) && (
                            <Text
                              as="span"
                              size={compact ? "xs" : "sm"}
                              tone="muted"
                              className={compact ? (override || phone ? "block" : "block truncate") : undefined}
                              title={compact ? compactCause : cause}
                            >
                              {compact ? compactCause : cause}
                            </Text>
                          )}
                          {compact && extraOverride && (
                            <Text as="span" size="xs" tone="muted" className="block">
                              {extraOverride}
                            </Text>
                          )}
                        </>
                      }
                      meta={
                        <Flex align="center" gap="2" wrap>
                          <Text
                            as="span"
                            size="sm"
                            // 07d `320:17086`: No viewer in the warning text tone
                            // (--hue-yellow, AA on the page), errors in destructive.
                            tone={group === "attention" ? (kind === "noViewer" ? "warning" : "destructive") : "muted"}
                            className={compact && override && kind === "online" ? "sr-only" : undefined}
                          >
                            {t(kind)}
                          </Text>
                          {override && (
                            <Badge
                              variant="outline"
                              aria-label={compact ? t("overrideUntil", { time: override }) : undefined}
                            >
                              {compact ? tn("modeOverride") : t("overrideUntil", { time: override })}
                            </Badge>
                          )}
                        </Flex>
                      }
                      trailing={<ListRowChevron />}
                    />
                  </ListItem>
                ))}
              </ListRowGroup>
            </Stack>
          );
        })}
      </Stack>
      {!phone && selected && (
        <Card className="min-w-0 gap-3 self-start p-4" data-testid="display-detail-pane">
          {/* 07d `320:9461`: the pane's header carries Change Page… (BB-FH-5). */}
          <Flex align="center" justify="between" gap="3" data-slot="display-pane-header">
            <Heading level={2} size="lg" className="min-w-0">
              {selected.name || td("unnamed")}
            </Heading>
            <DisplayChangePageButton board={selected} />
          </Flex>
          <DisplayDetail key={selected.id} boardId={selected.id} embedded />
        </Card>
      )}
    </Box>
  );
}
