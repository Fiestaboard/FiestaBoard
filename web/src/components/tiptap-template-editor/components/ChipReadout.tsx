"use client";

/**
 * The card's last row (FABLE-WALK-6 F6-1, 07c 470:78167): 24 px, reserved
 * from the first paint, reading the chip the caret touches: its full name and
 * its value in the board's case (`{} date_time.day_of_week = SATURDAY`,
 * `Σ UPPER(countdown.event_name) = LAUNCH`). A colour result is its tile and
 * its name; a blank value in Missing data says so. Empty when the caret
 * touches no chip. It replaces the caret's line re-laying itself as names.
 */
import { Text } from "@fiestaboard/ui";
import { Braces, Sigma } from "lucide-react";

import { useFormulaIdeBridge } from "@/components/formula-ide/formula-ide-context";
import { useTranslations } from "@/i18n/translations";
import { BOARD_COLORS, COLOR_CODE_MAP, getBoardColor } from "@/lib/board-colors";

import { MISSING_VALUE, valueColour } from "../node-views/ChipValue";

/** What the touched chip is: a variable's `plugin.field` path and source, or a formula's expression. */
export type TouchedChipInfo = { kind: "variable"; path: string; source: string } | { kind: "formula"; source: string };

/** A board colour's name from `{66}` or `{green}`, or null. */
function colourName(code: string): string | null {
  if (code in BOARD_COLORS) return code;
  const hex = COLOR_CODE_MAP[code];
  if (!hex) return null;
  const found = Object.entries(BOARD_COLORS).find(([, value]) => value === hex);
  return found ? found[0] : null;
}

function ReadoutValue({ chip }: { chip: TouchedChipInfo }) {
  const t = useTranslations("templateCard");
  const tColour = useTranslations("templateEditor");
  const bridge = useFormulaIdeBridge();
  const hint = chip.kind === "variable" ? bridge?.variableHint?.(chip.path) : bridge?.hint(chip.source);
  if (!hint) return null;
  if (hint.value.kind === "error") {
    if (chip.kind !== "variable" || hint.value.tag !== MISSING_VALUE) return <>{` = ${hint.value.tag}`}</>;
    const missing = (bridge?.preview?.context?.missing?.length ?? 0) > 0;
    return (
      <>
        {" = "}
        <Text as="span" className="text-destructive">
          {MISSING_VALUE}
        </Text>
        {missing && (
          <Text as="span" className="text-muted-foreground">
            {` · ${t("readoutBlankInMissing")}`}
          </Text>
        )}
      </>
    );
  }
  if (hint.value.kind === "rows") return <>{` = ${hint.value.shown} / ${hint.value.wanted}`}</>;
  const code = valueColour(hint.value.text);
  const name = code ? colourName(code) : null;
  if (code) {
    return (
      <>
        {" = "}
        <Text
          as="span"
          aria-hidden
          data-board-color={code}
          className="inline-block h-3 w-1.5 rounded-[1px] align-middle"
          style={{ backgroundColor: getBoardColor(code) }}
        />{" "}
        {name ? tColour(`drawColors.${name}`) : hint.value.text}
      </>
    );
  }
  return <>{` = ${hint.value.text.toUpperCase()}`}</>;
}

export function ChipReadout({ chip }: { chip: TouchedChipInfo | null }) {
  return (
    <Text
      as="p"
      size="xs"
      data-slot="chip-readout"
      className="h-6 shrink-0 truncate border-t bg-muted/40 px-3 font-mono text-[11px] leading-6 text-foreground"
    >
      {chip && (
        <>
          {chip.kind === "variable" ? (
            <Braces aria-hidden className="mr-1 inline size-3 align-[-2px] text-tag-variable" />
          ) : (
            <Sigma aria-hidden className="mr-1 inline size-3 align-[-2px] text-tag-formula" />
          )}
          <Text as="span" className={chip.kind === "variable" ? "text-tag-variable" : "text-tag-formula"}>
            {chip.source}
          </Text>
          <ReadoutValue chip={chip} />
        </>
      )}
    </Text>
  );
}
