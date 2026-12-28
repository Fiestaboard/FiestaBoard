"use client";

import {
  type BoardCellGrid,
  Box,
  Button,
  Card,
  CardTitle,
  Flex,
  Label,
  Stack,
  StatusDot,
  Switch,
  Text,
} from "@fiestaboard/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";
import { toast } from "sonner";

import { useCurrentBoard } from "@/components/current-board-context";
import { DevicePreview } from "@/components/device-preview";
import { formatClock } from "@/components/home/home-status";
import { nudgeDisplay } from "@/components/home/use-home-data";
import { useMediaQuery } from "@/components/home/use-media-query";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import Link from "@/components/smart-link";
import { resolveCode62Glyph, useBoardCurrentMessage } from "@/hooks/use-board";
import { useDisplayConnection } from "@/hooks/use-display-connection";
import { useHubConnection } from "@/hooks/use-hub-connection";
import { useLocale, useTranslations } from "@/i18n/translations";
import { api, type BoardDetail, type BoardInstance, isCollectionId, type NextChangeReason } from "@/lib/api";
import { boardTileColors, resolveBoardModel } from "@/lib/device-preview";
import { displayConnectionTone } from "@/lib/display-connection";
import { useHubTimezone } from "@/lib/edit-time";

export interface HomeSupportingPaneProps {
  board: BoardInstance | undefined;
  scheduleEnabled: boolean | undefined;
  detail: BoardDetail | undefined;
  pageName: string | null;
  nameOf: (id: string | null | undefined) => string | null;
  refresh: () => void;
  leading?: ReactNode;
}

/** DD-W50: the hub owns all event prediction. Never sort recurrence rules into a web schedule. */
export function HomeSupportingPane({
  board,
  scheduleEnabled,
  detail,
  pageName,
  nameOf,
  refresh,
  leading,
}: HomeSupportingPaneProps) {
  const t = useTranslations("home.supporting");
  // Tailwind's md: the heading names the display only from there up.
  const wide = useMediaQuery("(min-width: 768px)");
  const locale = useLocale();
  // FABLE-2693: Up next on the hub's clock, as the card above it and Pages say it.
  const hubTimezone = useHubTimezone();
  const connection = useHubConnection();
  const sendsDisabled = !connection.deviceOnline || !connection.hubReachable;
  const undoBlocked = useRef(sendsDisabled);
  useEffect(() => {
    undoBlocked.current = sendsDisabled;
  }, [sendsDisabled]);
  const switchId = useId();
  const undoOwner = useRef<{ id: string } | null>(null);
  useEffect(() => {
    const id = board?.id ?? null;
    undoOwner.current = id ? { id } : null;
    return () => {
      undoOwner.current = null;
      if (id) toast.dismiss(`home-schedule:${id}`);
    };
  }, [board?.id]);
  const { boards, currentBoardId } = useCurrentBoard();
  // BB-A-23: up to three changes, each with its page. A hub without
  // `upcoming_changes` still reports the one next change.
  const upcoming = (
    detail?.upcoming_changes?.length
      ? detail.upcoming_changes
      : detail?.next_change_at && detail.next_change_reason
        ? [{ at: detail.next_change_at, reason: detail.next_change_reason, page_id: detail.next_page_id ?? null }]
        : []
  )
    .map((change) => ({ ...change, date: new Date(change.at) }))
    .filter((change) => Number.isFinite(change.date.getTime()) && change.date.getTime() > Date.now())
    .slice(0, 3);
  const titleOf = (reason: NextChangeReason, page: string | null) =>
    reason === "override_ends"
      ? t("resumes")
      : reason === "silence_starts"
        ? t("silenceStarts")
        : reason === "silence_ends"
          ? t("silenceEnds")
          : (page ?? t("changes"));
  const subtitleOf = (reason: NextChangeReason, page: string | null, title: string) =>
    reason === "override_ends" ? (page ?? t("scheduleMode")) : page && page !== title ? page : t("scheduleMode");
  const toggle = useMutation({
    mutationFn: ({ id }: { id: string; owner: { id: string } | null }) => api.setScheduleEnabled(true, id),
    onSuccess: (_, { id, owner }) => {
      refresh();
      if (!undoBlocked.current) nudgeDisplay(id);
      // Navigation or another display ends this Home action's Undo lifetime.
      if (undoOwner.current !== owner) return;
      toast.success(t("enabled"), {
        id: `home-schedule:${id}`,
        duration: 10000,
        action: {
          label: t("undo"),
          onClick: async () => {
            try {
              if (undoBlocked.current || undoOwner.current !== owner) return;
              const current = await api.getBoardDetail(id);
              if (!current.schedule_enabled || undoBlocked.current || undoOwner.current !== owner) return;
              await api.setScheduleEnabled(false, id);
              refresh();
              if (!undoBlocked.current) nudgeDisplay(id);
            } catch {
              toast.error(t("failed"));
            }
          },
        },
      });
    },
    onError: () => toast.error(t("failed")),
  });
  const others = boards.filter((b) => b.id !== (board?.id ?? currentBoardId));
  return (
    <Box data-testid="home-supporting-pane" className="grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-1 content-start">
      {leading}
      <Card className="gap-3 p-4 md:p-5 min-w-0">
        {scheduleEnabled === false ? (
          <>
            <CardTitle className="text-sm font-semibold">{t("manualTitle")}</CardTitle>
            <Text size="sm" tone="muted">
              {pageName ? t("manualBody", { page: pageName }) : t("manualEmpty")}
            </Text>
            <Flex align="center" justify="between" className="min-h-11 gap-3">
              <Label htmlFor={switchId}>{t("scheduleMode")}</Label>
              <Switch
                id={switchId}
                size="touch"
                checked={false}
                disabled={sendsDisabled || !board || toggle.isPending}
                onCheckedChange={() => {
                  if (board && !sendsDisabled) toggle.mutate({ id: board.id, owner: undoOwner.current });
                }}
              />
            </Flex>
          </>
        ) : (
          <>
            {/* One label, picked by width: a phone and a desktop copy side by
                side read "Up nextUp next · …" as the heading's text. */}
            <CardTitle className="text-sm font-semibold">
              {wide && board?.name ? t("upNextDisplay", { display: board.name }) : t("upNext")}
            </CardTitle>
            {upcoming.length > 0 ? (
              <Stack gap="3">
                {upcoming.map((change) => {
                  const page = nameOf(change.page_id);
                  const title = titleOf(change.reason, page);
                  return (
                    <Flex key={change.at} gap="3" align="start" data-testid="home-next-event">
                      <time
                        dateTime={change.date.toISOString()}
                        className="w-[70px] md:w-16 shrink-0 font-mono text-xs text-brand pt-0.5"
                      >
                        {formatClock(change.date, locale, hubTimezone)}
                      </time>
                      <Stack gap="0.5" className="min-w-0">
                        <Text size="sm" className="font-medium">
                          {title}
                        </Text>
                        <Text size="xs" tone="muted">
                          {subtitleOf(change.reason, page, title)}
                        </Text>
                      </Stack>
                    </Flex>
                  );
                })}
              </Stack>
            ) : (
              <Text size="sm" tone="muted">
                {t("empty")}
              </Text>
            )}
          </>
        )}
        <Button variant="ghost" size="sm" asChild className="self-start">
          <Link href="/schedule">{t("viewSchedule")}</Link>
        </Button>
      </Card>
      {others.length > 0 && (
        <Card className="hidden md:flex gap-3 p-5 min-w-0">
          <CardTitle className="text-sm font-semibold">{t("otherDisplays")}</CardTitle>
          {others.map((other) => (
            <OtherDisplayRow key={other.id} board={other} nameOf={nameOf} />
          ))}
          <Button variant="ghost" size="sm" asChild className="self-start gap-1.5">
            <Link href="/displays">
              <Monitor className="size-4" aria-hidden="true" />
              {t("allDisplays")}
            </Link>
          </Button>
        </Card>
      )}
    </Box>
  );
}

function OtherDisplayRow({ board, nameOf }: { board: BoardInstance; nameOf: HomeSupportingPaneProps["nameOf"] }) {
  const t = useTranslations("home.supporting");
  const td = useTranslations("activeDisplay");
  const { setCurrentBoardId } = useCurrentBoard();
  const { data: state } = useBoardCurrentMessage(board.id, { poll: !board.paused });
  const tf = useTranslations("displays.fleet");
  // The Displays list's rule, so Home never calls a display fine while
  // Displays flags it (or grey while Displays says Online).
  const connection = useDisplayConnection(board);
  const describedBy = useId();
  const { data: active } = useQuery({
    queryKey: ["schedules", "active", board.id],
    queryFn: () => api.getActiveSchedule(board.id),
    refetchInterval: 60000,
  });
  const offline = connection === "unreachable";
  const mode = active?.temporary_override?.active
    ? t("overrideMode")
    : active?.page_id && isCollectionId(active.page_id)
      ? td("collectionBadge")
      : active?.schedule_enabled === true
        ? t("scheduleMode")
        : active?.schedule_enabled === false
          ? t("manualMode")
          : t("unknown");
  const title = nameOf(active?.temporary_override?.active ? active.temporary_override.page_id : active?.page_id);
  return (
    <Button
      variant="ghost"
      onClick={() => setCurrentBoardId(board.id)}
      className="h-auto w-full justify-start whitespace-normal px-0 gap-3 text-left"
      aria-label={t("selectDisplay", { display: board.name })}
      // The label names the action; the status and mode are said here, as
      // the dot's colour alone carries nothing for a screen reader.
      aria-describedby={`${describedBy}-status ${describedBy}-line`}
    >
      <Box className={offline ? "w-20 shrink-0 opacity-60" : "w-20 shrink-0"} aria-hidden="true">
        <DevicePreview
          model={resolveBoardModel(board)}
          ledLayout={board.led_layout}
          message={state?.message}
          cells={state?.cells as BoardCellGrid | undefined}
          layers={state?.layers}
          size="sm"
        >
          <ScaledBoardDisplay
            thumbnail
            isStatic
            message={state?.message ?? null}
            size="sm"
            boardType={board.board_color}
            tileColors={boardTileColors(board)}
            deviceType={board.device_type}
            notesWide={board.notes_wide ?? undefined}
            notesTall={board.notes_tall ?? undefined}
            gridRows={board.grid_rows ?? undefined}
            gridCols={board.grid_cols ?? undefined}
            code62Glyph={resolveCode62Glyph(board.device_type, board.code62_glyph)}
          />
        </DevicePreview>
      </Box>
      <Stack gap="1" className="min-w-0">
        <Flex gap="1.5" align="center">
          <StatusDot status={displayConnectionTone(connection)} size="sm" />
          <Text as="span" id={`${describedBy}-status`} className="sr-only">
            {`${tf(connection)},`}
          </Text>
          <Text as="span" size="sm" className="font-medium break-words">
            {board.name}
          </Text>
        </Flex>
        <Text as="span" size="xs" tone="muted" id={`${describedBy}-line`}>
          {offline ? t("offline") : title ? `${mode} · ${title}` : mode}
        </Text>
      </Stack>
    </Button>
  );
}
