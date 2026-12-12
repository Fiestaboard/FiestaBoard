"use client";

import { Badge, StatusDot, Text } from "@fiestaboard/ui";

import { formatWallTime, formatWindow } from "@/components/ide/ide-format";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { LibraryPageState } from "@/lib/library-page-state";

/**
 * A library card's line 2 (Z-3, Figma 466:76032): the editor's display chip
 * in the editor's words (`Live on Kitchen board` / `Scheduled` / `Not
 * scheduled`), its detail, and an amber `Draft` chip while the hub holds a
 * draft. When the line is too narrow the detail gives way, never a chip.
 */
export function LibraryCardStatus({ state, edited }: { state: LibraryPageState; edited: string | null }) {
  const t = useTranslations("creatorIde");
  const tPages = useTranslations("pages");
  const locale = useLocale();

  const lead =
    state.display === "live" && state.liveBoard
      ? t("liveOn", { board: state.liveBoard })
      : state.display === "scheduled"
        ? t("explorerScheduled")
        : t("explorerNotScheduled");
  const until = formatWallTime(state.liveUntil, locale);
  const detail =
    state.display === "live"
      ? state.pinned
        ? t("phoneUntilChange")
        : until
          ? t("phoneUntil", { time: until })
          : null
      : state.display === "scheduled"
        ? state.window
          ? formatWindow(state.window, locale)
          : null
        : edited;

  return (
    <Text as="span" size="xs" className="flex min-w-0 items-center gap-1.5 pt-[3px]" data-card-status={state.display}>
      <Badge
        variant={state.display === "live" ? "success" : "outline"}
        // The editor's Live chip is mono; the card's chips read as words (466:76032).
        // A long board name truncates the chip only once the detail is gone.
        className="min-w-0 shrink gap-1.5 rounded-full font-sans"
        data-card-state-chip=""
      >
        {state.display === "live" && <StatusDot status="success" size="sm" />}
        <Text as="span" size="xs" className="truncate">
          {lead}
        </Text>
      </Badge>
      {detail && (
        <Text as="span" size="xs" tone="muted" className="min-w-0 shrink-[100] truncate" data-card-state-detail="">
          {detail}
        </Text>
      )}
      {state.hasDraft && (
        <Badge
          variant="outline"
          className="shrink-0 rounded-full border-warning/60 bg-tint-warning text-foreground"
          title={tPages("cardDraftHint")}
          data-card-draft-chip=""
        >
          {t("edit.draft")}
        </Badge>
      )}
    </Text>
  );
}
