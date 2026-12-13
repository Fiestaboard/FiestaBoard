"use client";

/**
 * The `Names | Values` switch (FABLE-WALK-5 Z-2, 07c 461:75950): in the
 * Template card header right of `Rich | Plain`, and under 480 px a More row
 * `Chips show`. Off in Plain, which has no chips ("Chips show in Rich").
 */
import {
  Button,
  Flex,
  ListRow,
  ListRowItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { Braces } from "lucide-react";

import { useTranslations } from "@/i18n/translations";
import { cn } from "@/lib/utils";

import { type ChipsShow, setChipsShow, useChipsShow } from "../chips-show";
import { SegmentSwitch } from "./SegmentSwitch";

function Segments({
  plain,
  className,
  appearance,
}: {
  plain: boolean;
  className?: string;
  appearance?: "filled" | "muted";
}) {
  const t = useTranslations("templateCard");
  const show = useChipsShow();
  return (
    <SegmentSwitch<ChipsShow>
      aria-label={t("chipsShow")}
      data-slot="chips-show-switch"
      className={className}
      appearance={appearance}
      disabled={plain}
      value={plain ? null : show}
      onValueChange={setChipsShow}
      options={[
        { value: "names", label: t("chipsNames") },
        { value: "values", label: t("chipsValues") },
      ]}
    />
  );
}

/**
 * In the template card's header: shown while the header (a size container) is
 * 420 px or wider, so a squeezed card keeps its caret readout (W-7).
 */
const IN_HEADER = "hidden @min-[420px]/card-header:flex";

/**
 * Between a 300 and a 420 px header (1024 and 900 px windows) the switch is
 * one 28 px toggle, so it never leaves the header while the line count can
 * give way first (FABLE-2687 M6). Under 300 px the caret readout keeps the room.
 */
const COMPACT_IN_HEADER = "hidden @min-[300px]/card-header:inline-flex @min-[420px]/card-header:hidden";
/**
 * `alwaysInHeader` (W8-B, #2691): from 1280 px the switch is always reachable
 * in the header, so under 420 px the one toggle stays at every width, even a
 * header the Explorer squeezes under 300 px.
 */
const COMPACT_ALWAYS = "inline-flex @min-[420px]/card-header:hidden";

function CompactToggle({ always }: { always: boolean }) {
  const t = useTranslations("templateCard");
  const show = useChipsShow();
  const label = `${t("chipsShow")} · ${show === "values" ? t("chipsValues") : t("chipsNames")}`;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon-sm"
            variant="outline"
            data-slot="chips-show-compact"
            aria-label={label}
            onClick={() => setChipsShow(show === "values" ? "names" : "values")}
            className={cn("shrink-0", always ? COMPACT_ALWAYS : COMPACT_IN_HEADER)}
          >
            <Braces aria-hidden className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The header switch. `plain`: the Plain editor is showing, so it is off and says why. */
export function ChipsShowSwitch({
  plain = false,
  alwaysInHeader = false,
  placed = false,
}: {
  plain?: boolean;
  /** Keep the one toggle at every header width (the host sets it from 1280 px). */
  alwaysInHeader?: boolean;
  /**
   * F7-3: the host has measured the header and decided it holds the segments
   * (one test for both view switches), so they draw whatever the container
   * query would say, and there is no compact toggle.
   */
  placed?: boolean;
}) {
  const t = useTranslations("templateCard");
  const inHeader = placed ? "flex" : IN_HEADER;
  if (!plain)
    return (
      <>
        <Segments plain={false} className={inHeader} />
        {!placed && <CompactToggle always={alwaysInHeader} />}
      </>
    );
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Flex tabIndex={0} aria-label={t("chipsShowInRich")} className={cn("rounded-md", inHeader)}>
            <Segments plain />
          </Flex>
        </TooltipTrigger>
        <TooltipContent>{t("chipsShowInRich")}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * The More sheet's row under 480 px: `Chips show` · `Values at tile width · or
 * names`, a kit ListRow in More's list (W-12 grammar).
 */
export function ChipsShowMoreRow({ plain = false }: { plain?: boolean }) {
  const t = useTranslations("templateCard");
  return (
    <ListRowItem data-slot="chips-show-more-row">
      <ListRow
        title={t("chipsShow")}
        description={plain ? t("chipsShowInRich") : t("chipsShowHint")}
        // F7-6: More draws its two switches in one style, Live | Sample | Missing's.
        trailing={<Segments plain={plain} appearance="muted" />}
      />
    </ListRowItem>
  );
}
