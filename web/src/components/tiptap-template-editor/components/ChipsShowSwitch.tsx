"use client";

/**
 * The `Names | Values` switch (FABLE-WALK-5 Z-2, 07c 461:75950): in the
 * Template card header right of `Rich | Plain`, and under 480 px a More row
 * `Chips show`. Off in Plain, which has no chips ("Chips show in Rich").
 */
import { Button, Flex, Stack, Text, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@fiestaboard/ui";

import { useTranslations } from "@/i18n/translations";
import { cn } from "@/lib/utils";

import { type ChipsShow, setChipsShow, useChipsShow } from "../chips-show";

const SEGMENT = "h-7 pointer-coarse:h-11 px-3 text-[11px] rounded-none";
const ON = "bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground";

function Segments({ plain }: { plain: boolean }) {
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
      className="overflow-hidden rounded-md border"
    >
      {segment("names", t("chipsNames"))}
      {segment("values", t("chipsValues"))}
    </Flex>
  );
}

/** The header switch. `plain`: the Plain editor is showing, so it is off and says why. */
export function ChipsShowSwitch({ plain = false }: { plain?: boolean }) {
  const t = useTranslations("templateCard");
  if (!plain) return <Segments plain={false} />;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Flex tabIndex={0} aria-label={t("chipsShowInRich")} className="rounded-md">
            <Segments plain />
          </Flex>
        </TooltipTrigger>
        <TooltipContent>{t("chipsShowInRich")}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** The More sheet's row under 480 px: `Chips show` · `Values at tile width · or names`. */
export function ChipsShowMoreRow({ plain = false }: { plain?: boolean }) {
  const t = useTranslations("templateCard");
  return (
    <Flex align="center" justify="between" gap="3" data-slot="chips-show-more-row" className="min-h-11 w-full">
      <Stack gap="0">
        <Text as="span" size="sm" weight="medium">
          {t("chipsShow")}
        </Text>
        <Text as="span" size="xs" tone="muted">
          {plain ? t("chipsShowInRich") : t("chipsShowHint")}
        </Text>
      </Stack>
      <Segments plain={plain} />
    </Flex>
  );
}
