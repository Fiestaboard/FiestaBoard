/**
 * A chip drawn as its value (FABLE-WALK-5 Z-2, 07c 461:75950): off the
 * caret's line a variable or formula reads like the board, its value in the
 * board's case at the template's own cell pitch (the text's font and letter
 * spacing), tinted so data still reads as data. A colour result is its tile.
 * The caret's line draws it the same (FABLE-WALK-6 F6-1): the name and value
 * are read in the card's last row, never in the line. A blank value in Missing
 * data is `???`, three red tiles at value width.
 */
import { Text } from "@fiestaboard/ui";

import { tileColor } from "@/lib/board-colors";
import { cn } from "@/lib/utils";

import { useEditorTileColors } from "../tile-colors-context";

const COLOUR_RESULT = /^\{\s*([a-z]+|\d+)\s*\}$/i;

/** The board colour a value lights (`{66}`, `{green}`), or null for text. */
export function valueColour(text: string): string | null {
  const match = COLOUR_RESULT.exec(text.trim());
  return match ? match[1].toLowerCase() : null;
}

/** The value chip: the same on every line, the caret's included (F6-1). */
export const VALUE_CHIP = "inline-flex";
/** Beside a value chip the name atom is not drawn: the card's last row reads it (F6-1). */
export const NAME_ATOM_BESIDE_VALUE = "hidden";
/**
 * The chip the caret touches (`data-chip-touched`, TouchedChip): a 1.5 px
 * inside outline in the chip's own colour, adding no width or height.
 */
export const TOUCHED_OUTLINE =
  "[[data-chip-touched]_&]:outline-[1.5px] [[data-chip-touched]_&]:-outline-offset-[1.5px] [[data-chip-touched]_&]:rounded-[2px]";
/** A blank variable in Missing data prints this. */
export const MISSING_VALUE = "???";

export function ChipValue({
  kind,
  text,
  testId,
  error = false,
}: {
  kind: "variable" | "formula";
  text: string;
  testId: string;
  /** The board prints an error here (`#REF`): drawn red, as `???`. */
  error?: boolean;
}) {
  const colour = error ? null : valueColour(text);
  const missing = error || text === MISSING_VALUE;
  // A colour value is drawn as the display shows it, like a colour tile.
  const palette = useEditorTileColors();
  return (
    <Text
      as="span"
      data-testid={testId}
      data-slot="chip-value"
      data-missing={missing || undefined}
      className={cn(
        VALUE_CHIP,
        "items-center rounded-[2px] uppercase",
        missing
          ? // Red tiles, as the board draws an error; the kit pair passes AA contrast.
            "bg-destructive text-destructive-foreground outline-foreground"
          : kind === "variable"
            ? "bg-tag-variable/15 outline-tag-variable"
            : "bg-tag-formula/15 outline-tag-formula",
        TOUCHED_OUTLINE,
      )}
      // The template's text metrics, so a value takes its tiles' width (Y-4 pitch).
      // A chip resets letter spacing for its name; the value takes the grid's
      // back, so on a panel each character is one board column (FABLE-2687 M3).
      style={{ font: "inherit", letterSpacing: "var(--template-letter-spacing, inherit)", lineHeight: "inherit" }}
    >
      {colour ? (
        <Text
          as="span"
          aria-hidden
          data-board-color={colour}
          className="inline-block rounded-[3px]"
          style={{
            backgroundColor: tileColor(colour, palette),
            width: "var(--template-tile, 1.5ch)",
            height: "var(--template-tile-h, 1rem)",
            verticalAlign: "middle",
          }}
        />
      ) : (
        text
      )}
    </Text>
  );
}
