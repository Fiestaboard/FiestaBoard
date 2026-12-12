"use client";

import { Badge, StatusDot, Text } from "@fiestaboard/ui";
import { useLayoutEffect, useRef, useState } from "react";

import { formatWallTime, formatWindow } from "@/components/ide/ide-format";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { LibraryPageState } from "@/lib/library-page-state";
import { cn } from "@/lib/utils";

/** Below this, a detail would read `unti…`: it is hidden instead (FABLE-2686 S1). */
const MIN_DETAIL_PX = 56;
/** The line's `gap-1.5`. */
const GAP_PX = 6;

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
  // A next window that is not today leads with its day ("Mon 6:00 AM–9:00 AM"),
  // so a weekday window read on a Saturday does not look open now (S2).
  // "Today" and the day are the hub's: windowAt is its wall clock.
  const windowDay =
    state.windowAt && !state.windowToday ? `${state.windowAt.toLocaleDateString(locale, { weekday: "short" })} ` : "";
  const detail =
    state.display === "live"
      ? state.pinned
        ? t("phoneUntilChange")
        : until
          ? t("phoneUntil", { time: until })
          : null
      : state.display === "scheduled"
        ? state.window
          ? `${windowDay}${formatWindow(state.window, locale)}`
          : null
        : edited;

  // The room the chips leave for the detail, measured from the chips alone so
  // hiding the detail cannot change the answer.
  const lineRef = useRef<HTMLElement>(null);
  const chipRef = useRef<HTMLElement>(null);
  const draftRef = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const line = lineRef.current;
    const chip = chipRef.current;
    if (!line || !chip || !detail || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const draft = draftRef.current;
      const room = line.clientWidth - chip.scrollWidth - GAP_PX - (draft ? draft.offsetWidth + GAP_PX : 0);
      setNarrow(room < MIN_DETAIL_PX);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    return () => observer.disconnect();
  }, [detail, lead, state.hasDraft]);

  return (
    <Text
      as="span"
      size="xs"
      ref={lineRef}
      className="flex min-w-0 items-center gap-1.5 pt-[3px]"
      data-card-status={state.display}
    >
      <Badge
        ref={chipRef}
        variant={state.display === "live" ? "success" : "outline"}
        // The editor's Live chip is mono; the card's chips read as words (466:76032).
        // It gives up width only once the detail has none left (FABLE-2686 M3).
        className="min-w-0 shrink gap-1.5 rounded-full font-sans"
        data-card-state-chip=""
      >
        {state.display === "live" && <StatusDot status="success" size="sm" />}
        <Text as="span" size="xs" className="truncate">
          {lead}
        </Text>
      </Badge>
      {detail && (
        <Text
          as="span"
          size="xs"
          tone="muted"
          className={cn("min-w-0 shrink-[1000000] truncate", narrow && "hidden")}
          data-card-state-detail=""
        >
          {detail}
        </Text>
      )}
      {state.hasDraft && (
        <>
          <Badge
            ref={draftRef}
            variant="outline"
            className="shrink-0 rounded-full border-warning/60 bg-tint-warning text-foreground"
            title={tPages("cardDraftHint")}
            data-card-draft-chip=""
          >
            {t("edit.draft")}
          </Badge>
          {/* The hint is part of the card's name, not hover-only (S5). */}
          <Text as="span" className="sr-only">
            {`, ${tPages("cardDraftHint")}`}
          </Text>
        </>
      )}
    </Text>
  );
}
