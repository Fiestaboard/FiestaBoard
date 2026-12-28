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
import type { ReactNode } from "react";

import { useFormulaIdeBridge } from "@/components/formula-ide/formula-ide-context";
import { useTranslations } from "@/i18n/translations";
import { BOARD_COLORS, COLOR_CODE_MAP, shownColorName, tileColor } from "@/lib/board-colors";
import { cn } from "@/lib/utils";

import { MISSING_VALUE, valueColour } from "../node-views/ChipValue";
import { useEditorTileColors } from "../tile-colors-context";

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
  const palette = useEditorTileColors();
  const hint = chip.kind === "variable" ? bridge?.variableHint?.(chip.path) : bridge?.hint(chip.source);
  if (!hint) return null;
  if (hint.value.kind === "error") {
    if (chip.kind !== "variable" || hint.value.tag !== MISSING_VALUE) return <>{` = ${hint.value.tag}`}</>;
    const missing = (bridge?.preview?.context?.missing?.length ?? 0) > 0;
    return (
      <>
        {" = "}
        <Text as="span" className="text-[11px] text-destructive">
          {MISSING_VALUE}
        </Text>
        {missing && (
          <Text as="span" className="text-[11px] text-muted-foreground">
            {` · ${t("readoutBlankInMissing")}`}
          </Text>
        )}
      </>
    );
  }
  if (hint.value.kind === "rows") return <>{` = ${hint.value.shown} / ${hint.value.wanted}`}</>;
  const code = valueColour(hint.value.text);
  // Named and drawn as the display shows it (a white board shows white as black).
  const shown = code ? shownColorName(code, palette) : null;
  const name = shown && shown in BOARD_COLORS ? shown : code ? colourName(code) : null;
  if (code) {
    return (
      <>
        {" = "}
        <Text
          as="span"
          aria-hidden
          data-board-color={code}
          className="inline-block h-3 w-1.5 rounded-[1px] align-middle"
          style={{ backgroundColor: tileColor(code, palette) }}
        />{" "}
        {name ? tColour(`drawColors.${name}`) : hint.value.text}
      </>
    );
  }
  return <>{` = ${hint.value.text.toUpperCase()}`}</>;
}

export function ChipReadout({
  chip,
  hint = null,
  count = null,
}: {
  chip: TouchedChipInfo | null;
  hint?: string | null;
  /**
   * F7-3 (07c 481:79121): the line count, at the row's left, before the readout
   * (`10 / 14 lines  {} date_time.day_of_week = SATURDAY`). Never dropped, at
   * any width; the Template header keeps its room for the switches and `Ln, Col`.
   */
  count?: ReactNode;
}) {
  return (
    <Text
      as="p"
      size="xs"
      data-slot="chip-readout"
      className="flex h-6 shrink-0 items-center gap-0 overflow-hidden whitespace-pre border-t bg-muted/40 px-3 font-mono text-[11px] leading-6 text-foreground"
    >
      {count && (
        <Text as="span" className="mr-3 shrink-0 font-mono text-[11px] leading-6 tabular-nums">
          {count}
        </Text>
      )}
      {/* F6-3's last-row hint has the room here at every width (FABLE-2689 Must-fix 3). */}
      <Text
        as="span"
        aria-live="polite"
        data-testid="template-last-row-hint"
        className={cn("truncate font-sans text-[11px] font-medium text-warning", !hint && "hidden")}
      >
        {hint}
      </Text>
      {chip && !hint && (
        <>
          {chip.kind === "variable" ? (
            <Braces aria-hidden className="mr-1 size-3 shrink-0 text-tag-variable" />
          ) : (
            <Sigma aria-hidden className="mr-1 size-3 shrink-0 text-tag-formula" />
          )}
          {/* One size with the value; the name gives way, the value stays whole (Must-fix 7). */}
          <Text
            as="span"
            data-slot="chip-readout-name"
            className={cn(
              "min-w-0 truncate font-mono text-[11px] leading-6",
              chip.kind === "variable" ? "text-tag-variable" : "text-tag-formula",
            )}
          >
            {chip.source}
          </Text>
          <Text as="span" data-slot="chip-readout-value" className="shrink-0 font-mono text-[11px] leading-6">
            <ReadoutValue chip={chip} />
          </Text>
        </>
      )}
    </Text>
  );
}
