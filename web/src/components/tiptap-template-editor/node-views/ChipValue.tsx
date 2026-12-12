/**
 * A chip drawn as its value (FABLE-WALK-5 Z-2, 07c 461:75950): off the
 * caret's line a variable or formula reads like the board, its value in the
 * board's case at the template's own cell pitch (the text's font and letter
 * spacing), tinted so data still reads as data. A colour result is its tile.
 * On the caret's line (`data-caret-line`, ChipCaretLine) it steps aside for
 * the name and `= value` atom.
 */
import { Text } from "@fiestaboard/ui";

import { getBoardColor } from "@/lib/board-colors";
import { cn } from "@/lib/utils";

const COLOUR_RESULT = /^\{\s*([a-z]+|\d+)\s*\}$/i;

/** The board colour a value lights (`{66}`, `{green}`), or null for text. */
export function valueColour(text: string): string | null {
  const match = COLOUR_RESULT.exec(text.trim());
  return match ? match[1].toLowerCase() : null;
}

/** Off the caret's line, the value chip; on it, hidden. */
export const VALUE_CHIP = "inline-flex [[data-caret-line]_&]:hidden";
/** Beside a value chip, the name atom shows only on the caret's line. */
export const NAME_ATOM_BESIDE_VALUE = "hidden [[data-caret-line]_&]:inline-flex";

export function ChipValue({ kind, text, testId }: { kind: "variable" | "formula"; text: string; testId: string }) {
  const colour = valueColour(text);
  return (
    <Text
      as="span"
      data-testid={testId}
      data-slot="chip-value"
      className={cn(
        VALUE_CHIP,
        "items-center rounded-[2px] uppercase",
        kind === "variable" ? "bg-tag-variable/15" : "bg-tag-formula/15",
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
            backgroundColor: getBoardColor(colour),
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
