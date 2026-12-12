"use client";

import {
  Box,
  RowBand,
  type RowBandMenuItem,
  Text,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { useState } from "react";

import type { useTranslations } from "@/i18n/translations";
import { duplicateBand, moveBand, type RowBandModel, type TemplateRowsState } from "@/lib/complex-editing";

const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** What a labelled band reads in the lane: its part's name, else its line range. */
export function bandLabel(band: RowBandModel, t: ReturnType<typeof useTranslations>): string {
  return (
    band.label ??
    sentence(
      band.start === band.end
        ? t("bandLine", { line: band.start })
        : t("bandLines", { start: band.start, end: band.end }),
    )
  );
}

/** The lane's label type (the kit RowBand's label at 10 px), for measuring the longest. */
export const BAND_LABEL_FONT = "text-[10px] font-medium leading-4";

/** Below this height a labelled band drops its line range and shows only its name. */
const BAND_META_MIN_HEIGHT = 36;

/**
 * The data bands in the template card's gutter (C37; FABLE-WALK-4 Y-4, 07c
 * 445:69216 / 445:72720): beside the line numbers, inside the card. With room
 * a band is a rail with its integration's name and Move up / Move down /
 * Duplicate; otherwise a 12 px rail whose name and line show on hover
 * (`date_time · line 8`). Bands are derived from the template on every render;
 * the page stores none.
 */
export function TemplateBandLane<A>({
  bands,
  lane,
  lineHeights,
  state,
  rows,
  onChange,
  label: t,
}: {
  bands: readonly RowBandModel[];
  lane: "wide" | "rail";
  /** Each template line's rendered height, px (the gutter's numbers use the same). */
  lineHeights: readonly number[];
  state: TemplateRowsState<A>;
  rows: number;
  onChange: (next: TemplateRowsState<A>) => void;
  label: ReturnType<typeof useTranslations>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const top = (line: number) => lineHeights.slice(0, line - 1).reduce((sum, height) => sum + height, 0);
  const lines = (band: RowBandModel) =>
    band.start === band.end
      ? t("bandLine", { line: band.start })
      : t("bandLines", { start: band.start, end: band.end });

  const menu = (id: string): RowBandMenuItem[] => {
    const up = moveBand(state, bands, id, "up");
    const down = moveBand(state, bands, id, "down");
    const copy = duplicateBand(state, bands, id, rows);
    return [
      { id: "up", label: t("bandMoveUp"), disabled: !up, onSelect: () => up && onChange(up) },
      { id: "down", label: t("bandMoveDown"), disabled: !down, onSelect: () => down && onChange(down) },
      { id: "duplicate", label: t("bandDuplicate"), disabled: !copy, onSelect: () => copy && onChange(copy) },
    ];
  };

  return (
    <TooltipProvider>
      <Box
        role="list"
        aria-label={t("bandsLabel")}
        data-slot="template-band-lane"
        data-lane={lane}
        className="relative min-w-0 flex-1"
      >
        {bands.map((band) => {
          const y = top(band.start);
          const height = Math.max(20, top(band.end + 1) - y);
          const title = band.name ? `${band.name} · ${lines(band)}` : lines(band);
          if (lane === "rail") {
            return (
              // The name is the kit tooltip, on hover and on focus (FABLE-2685 should-fix 3).
              <Box key={band.id} role="listitem" className="absolute inset-x-0" style={{ top: y, height }}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Text
                      as="span"
                      tabIndex={0}
                      // A named mark, so its aria-label is allowed (axe: none on a bare span).
                      role="img"
                      data-testid="row-band"
                      aria-label={title}
                      className="focus-ring flex h-full cursor-help justify-center rounded-sm py-1"
                    >
                      <Text as="span" aria-hidden className="block h-full w-0.5 rounded-full bg-muted-foreground/60" />
                    </Text>
                  </TooltipTrigger>
                  <TooltipContent>
                    <Text>{title}</Text>
                  </TooltipContent>
                </Tooltip>
              </Box>
            );
          }
          return (
            <Box key={band.id} role="listitem" className="absolute inset-x-0 pl-1" style={{ top: y }}>
              <RowBand
                data-testid="row-band"
                title={title}
                className={
                  // 10 px, in a lane as wide as its longest label (F6-8). No ellipsis
                  // (W8-B #2691): a label that cannot fit makes the lane a rail,
                  // whose tooltip names it; the line range drops first.
                  "w-full min-h-0 overflow-hidden [&_[data-slot=row-band-label]]:overflow-hidden [&_[data-slot=row-band-label]]:whitespace-nowrap [&_[data-slot=row-band-label]]:text-[10px] [&_[data-slot=row-band-meta]]:truncate" +
                  (height < BAND_META_MIN_HEIGHT ? " [&_[data-slot=row-band-meta]]:hidden" : "")
                }
                style={{ height }}
                label={bandLabel(band, t)}
                meta={band.label ? undefined : ""}
                rows={[band.start, band.end]}
                formatRows={(start, end) =>
                  start === end ? t("bandLine", { line: start }) : t("bandLines", { start, end })
                }
                selected={selected === band.id}
                onSelectedChange={(on) => setSelected(on ? band.id : null)}
                menu={menu(band.id)}
                menuLabel={t("bandMenu", { label: band.label ?? band.start })}
              />
            </Box>
          );
        })}
      </Box>
    </TooltipProvider>
  );
}
