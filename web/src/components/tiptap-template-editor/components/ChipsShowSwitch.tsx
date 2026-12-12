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

import { useTranslations } from "@/i18n/translations";
import { cn } from "@/lib/utils";

import { type ChipsShow, setChipsShow, useChipsShow } from "../chips-show";

const SEGMENT = "h-7 pointer-coarse:h-11 px-3 text-[11px] rounded-none";
const ON = "bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground";

function Segments({ plain, className }: { plain: boolean; className?: string }) {
  const t = useTranslations("templateCard");
  const show = useChipsShow();
  const segment = (value: ChipsShow, label: string) => (
    <Button
      size="sm"
      variant="ghost"
      disabled={plain}
      aria-pressed={!plain && show === value}
      onClick={() => setChipsShow(value)}
      className={cn(SEGMENT, !plain && show === value && ON)}
    >
      {label}
    </Button>
  );
  return (
    <Flex
      align="center"
      role="group"
      aria-label={t("chipsShow")}
      data-slot="chips-show-switch"
      className={cn("overflow-hidden rounded-md border", className)}
    >
      {segment("names", t("chipsNames"))}
      {segment("values", t("chipsValues"))}
    </Flex>
  );
}

/**
 * In the template card's header: shown while the header (a size container) is
 * 420 px or wider, so a squeezed card keeps its caret readout (W-7).
 */
const IN_HEADER = "hidden @min-[420px]/card-header:flex";

/** The header switch. `plain`: the Plain editor is showing, so it is off and says why. */
export function ChipsShowSwitch({ plain = false }: { plain?: boolean }) {
  const t = useTranslations("templateCard");
  if (!plain) return <Segments plain={false} className={IN_HEADER} />;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Flex tabIndex={0} aria-label={t("chipsShowInRich")} className={cn("rounded-md", IN_HEADER)}>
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
        trailing={<Segments plain={plain} />}
      />
    </ListRowItem>
  );
}
