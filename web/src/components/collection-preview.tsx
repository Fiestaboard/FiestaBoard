import { Box, Card, Flex, Stack, Text } from "@fiestaboard/ui";

import { BoardViewport } from "@/components/board-viewport";
import { formatDurationLabel } from "@/components/collection-schedule";
import { formatClock, formatSavedAt } from "@/components/ide/ide-format";
import { usePagePreview } from "@/hooks/use-board";
import { useLocale, useTranslations } from "@/i18n/translations";
import type { CollectionEvaluation, CollectionSelectionMode, Page } from "@/lib/api";

import type { CollectionLiveState } from "./collection-live-state";

export interface CollectionPreviewProps {
  evaluation?: CollectionEvaluation;
  pages: Page[];
  mode: CollectionSelectionMode;
  dirty: boolean;
  loading: boolean;
  failed: boolean;
  historical?: boolean;
  /** Seconds each page shows (time) or between picks (random), for the Next line. */
  intervalSeconds?: number;
  /** "Weekdays 6:00 AM–9:00 AM" when the Schedule runs this Collection. */
  schedule?: string | null;
  /** Whether a display is running it now; absent reads as unknown (never as live). */
  live?: CollectionLiveState;
}

/** A saved-state evaluation, never physical board readback or a guess at a draft. */
export function CollectionPreview({
  evaluation,
  pages,
  mode,
  dirty,
  loading,
  failed,
  historical = false,
  intervalSeconds,
  schedule,
  live = { kind: "unknown", displays: [] },
}: CollectionPreviewProps) {
  const t = useTranslations("collections");
  const locale = useLocale();
  // On a display, the page is the display's own (from the hub), not the dry run's.
  // Under a live heading only the display's own evidence names a page: with
  // none current (expired, refresh pending, or not reported) no page is
  // claimed — never the dry run's pick (independent review 2026-12).
  // Show now's page is not reported per display either, so it names none.
  const liveWithoutEvidence =
    !historical && ((live.kind === "live" && !live.current?.pageId) || live.kind === "override");
  const livePageId = !historical && live.kind === "live" ? live.current?.pageId : undefined;
  const selected =
    !dirty && !failed && !liveWithoutEvidence
      ? pages.find((p) => p.id === (livePageId ?? evaluation?.page_id))
      : undefined;
  const preview = usePagePreview(selected?.id ?? null);
  const geometry = selected
    ? {
        deviceType: selected.device_type,
        notesWide: selected.notes_wide ?? 1,
        notesTall: selected.notes_tall ?? 1,
        gridRows: selected.grid_rows ?? undefined,
        gridCols: selected.grid_cols ?? undefined,
      }
    : {};
  const formattedTime = evaluation?.at ? formatSavedAt(evaluation.at, locale) : "";
  // Figma 312:74870: "Morning commute · showing until 7:15 AM" / "Next: Market open
  // (10 min) · Collection runs … in the Schedule", from the dry run's timeline. A
  // single window has no real end (it is the dry run's horizon), so it claims none.
  const timeline = mode !== "variable" ? (evaluation?.timeline ?? []) : [];
  // An end is claimed only where it is known: a display's own next check when
  // the Schedule shows it, the dry run's when nothing shows it ("would"), and
  // none under Show now, whose end the dry run cannot see.
  const dryRun = timeline.length > 1 && timeline[0].page_id === selected?.id ? timeline[0] : null;
  const current =
    historical || live.kind === "inactive" || live.kind === "unknown"
      ? dryRun
      : live.kind === "live" && live.current?.until
        ? { until: live.current.until }
        : null;
  const nextPage = dryRun && current === dryRun ? pages.find((p) => p.id === timeline[1].page_id) : undefined;
  const nextLine = [
    nextPage && intervalSeconds
      ? t("nextPage", { name: nextPage.name, duration: formatDurationLabel(intervalSeconds, locale) })
      : null,
    schedule ? t("collectionRuns", { schedule }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // A dry run of the saved Collection is only "now" on a display that is
  // running it; otherwise it says what it would show (review 2026-12).
  const onDisplay = !historical && (live.kind === "live" || live.kind === "override");
  const heading = historical
    ? t("testAtTime")
    : onDisplay
      ? t(live.kind === "override" ? "liveOnOverride" : "liveOn", { displays: live.displays.join(", ") })
      : t("notLiveHeading");
  const overrideLine =
    !historical && live.kind === "live" && live.overrideDisplays?.length
      ? t("liveOnOverride", { displays: live.overrideDisplays.join(", ") })
      : null;
  const liveNote = historical || onDisplay ? null : t(live.kind === "inactive" ? "notLiveNote" : "liveUnknown");
  return (
    <Card role="region" aria-label={heading} className="p-4 md:p-3 min-w-0">
      <Stack gap="3">
        <Stack gap="1">
          {/* Always shown: the tablet's "Now in this Collection" toggle cannot say whether it is live. */}
          <Text size="sm" weight="semibold">
            {heading}
          </Text>
          {overrideLine && (
            <Text size="sm" weight="semibold">
              {overrideLine}
            </Text>
          )}
          {liveNote && (
            <Text size="sm" tone="muted">
              {liveNote}
            </Text>
          )}
        </Stack>
        {dirty ? (
          <Text size="sm" tone="muted">
            {t("previewSaveFirst")}
          </Text>
        ) : failed ? (
          <Text size="sm" tone="muted" role="status">
            {t("evaluationUnavailable")}
          </Text>
        ) : loading ? (
          <Text size="sm" tone="muted" role="status">
            {t("evaluationLoading")}
          </Text>
        ) : liveWithoutEvidence ? (
          <Text size="sm" tone="muted" role="status">
            {t("safetyLoading")}
          </Text>
        ) : !selected ? (
          <Text size="sm" tone="muted">
            {t("evaluationEmpty")}
          </Text>
        ) : (
          <Flex direction="col" gap="4" className="min-w-0 md:flex-row lg:flex-col">
            <Box
              data-testid="collection-preview-board"
              aria-busy={preview.isFetching}
              className="min-w-0 md:w-[373px] md:max-w-full md:shrink-0"
            >
              {preview.isError ? (
                <Text size="sm" tone="muted">
                  {t("evaluationUnavailable")}
                </Text>
              ) : (
                // A viewport, not a fixed-size board centred in the card, which
                // was clipped on both sides at 390 (BB-B-12).
                <BoardViewport
                  {...geometry}
                  message={preview.data?.message ?? null}
                  isLoading={preview.isLoading}
                  layout="phone-hero"
                  // A glance at what the Collection shows: the whole board first
                  // (Actual size is a tap away), not its left 16 columns.
                  defaultMode="fit"
                  persist={false}
                  isStatic={mode !== "random"}
                />
              )}
            </Box>
            <Stack gap="2" className="min-w-0 md:flex-1 md:justify-center">
              <Text size="xs" weight="medium">
                {current
                  ? t(onDisplay ? "showingUntil" : "wouldShowUntil", {
                      name: selected.name,
                      time: formatClock(current.until, locale),
                    })
                  : t("evaluatedPage", { name: selected.name })}
              </Text>
              {nextLine && (
                <Text size="xs" tone="muted">
                  {nextLine}
                </Text>
              )}
              {mode === "variable" && (
                <Text size="xs" tone="muted">
                  {evaluation?.matched_rule == null
                    ? t("evaluationDefault")
                    : t("evaluationRule", { number: evaluation.matched_rule + 1 })}
                </Text>
              )}
              <Text size="xs" tone="muted">
                {t("savedEvaluation", { time: formattedTime })}
              </Text>
            </Stack>
          </Flex>
        )}
      </Stack>
    </Card>
  );
}
