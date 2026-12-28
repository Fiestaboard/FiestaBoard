// FABLE-WALK-4 Y-6 (07c 448:72407, states 448:74851): one row under the code
// that says what the formula puts on the board, at every width: "→ SATURDAY ·
// 8 of 22 columns", too long in the overflow card's words, a line past the
// last row, a formula the hub can't read yet, or no data. It renders the
// formula alone on the page's board and preview data (as the phone sheet's
// FormulaResult does), never on the live route.

"use client";

import { Flex, Text } from "@fiestaboard/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { useEditorTileColors } from "@/components/tiptap-template-editor/tile-colors-context";
import { useTranslations } from "@/i18n/translations";
import { formulaDebugApi } from "@/lib/api/formula-debug";
import { tileColor } from "@/lib/board-colors";
import { lineTiles } from "@/lib/complex-editing";
import { errorTag } from "@/lib/formula-ide/hints";
import { cn } from "@/lib/utils";

import { useFormulaIdeBridge } from "./formula-ide-context";

type Tone = "ok" | "warning" | "destructive";

const TONES: Record<Tone, string> = {
  ok: "border-success/40 bg-success/10",
  warning: "border-warning/50 bg-tint-warning",
  destructive: "border-destructive/40 bg-tint-danger",
};

export interface FormulaResultRowProps {
  /** The flat expression in the editor; empty while there is none. */
  expression: string;
  /** The hub's first complaint while the formula does not validate. */
  invalid: string | null;
  /** The 1-based template line the formula is on, when known. */
  line: number | null;
  /** The board's rows (the rendered board), 0 when unknown. */
  boardRows: number;
}

/** The value as the board draws it: text, and a colour code (`{66}`) as its tile. */
function BoardValue({ tiles }: { tiles: readonly string[] }) {
  // Drawn as the display shows each colour (the page's preview board).
  const palette = useEditorTileColors();
  return (
    <>
      {tiles.map((tile, i) => {
        const code = /^\{(\d+)\}$/.exec(tile)?.[1];
        return code ? (
          <Text
            as="span"
            key={i}
            data-slot="result-tile"
            aria-label={tile}
            className="mx-px inline-block size-3 rounded-[2px] align-middle"
            style={{ backgroundColor: tileColor(code, palette) }}
          />
        ) : (
          tile
        );
      })}
    </>
  );
}

/** The variable a #REF is missing: the trace's, else the hub's "No value at …". */
function missingName(message: string | null, traced: string | undefined): string | null {
  return traced ?? /\bat\s+([\w.:-]+)/.exec(message ?? "")?.[1] ?? null;
}

export function FormulaResultRow({ expression, invalid, line, boardRows: rowsFallback }: FormulaResultRowProps) {
  const t = useTranslations("formulaIde");
  const preview = useFormulaIdeBridge()?.preview ?? null;
  // The board's rows (FABLE-2685 M4), not the lines a render happened to return.
  const boardRows = preview?.boardRows || rowsFallback;
  const pastBoard = line !== null && boardRows > 0 && line > boardRows;
  const body = expression.trim();
  const enabled = preview !== null && !!body && !invalid && !pastBoard;
  const { data } = useQuery({
    queryKey: ["formula-ide", "sheet-result", preview?.target, preview?.context, body],
    queryFn: ({ signal }) =>
      formulaDebugApi.render(
        {
          target: { ...preview!.target, template: [`{{= ${body} }}`] },
          preview: preview!.context,
          debug: { trace: { line: 1, start: 0 } },
        },
        signal,
      ),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  });

  let tone: Tone = "ok";
  let content: React.ReactNode = null;
  if (pastBoard) {
    tone = "warning";
    content = <Text size="sm">{t("resultPastBoard", { line: line!, rows: boardRows })}</Text>;
  } else if (invalid) {
    tone = "destructive";
    content = <Text size="sm">{t("resultCantRead", { message: invalid })}</Text>;
  } else if (enabled && data) {
    const formula = data.diagnostics?.formulas[0];
    const tag = formula ? errorTag(formula) : null;
    const missing = data.debug?.trace?.events.find((event) => event.kind === "variable" && !event.value);
    if (formula && tag === "#REF") {
      // No data, not a formula the hub can't read (FABLE-2685 M4).
      const name = missingName(formula.message, missing?.label);
      tone = "warning";
      content = (
        <>
          <Text as="span" aria-hidden className="text-warning">
            →
          </Text>{" "}
          <Text as="span" size="sm" weight="semibold" className="font-mono">
            {tag}
          </Text>
          {name && (
            <Text as="span" size="xs" tone="muted" className="shrink-0">
              {` · ${t("resultNoValue", { name })}`}
            </Text>
          )}
        </>
      );
    } else if (formula && tag) {
      tone = "destructive";
      content = <Text size="sm">{t("resultCantRead", { message: formula.message ?? tag })}</Text>;
    } else if (formula) {
      // Board case: the board has no lower case.
      const value = (formula.value.split("\n")[0] ?? "").trim().toUpperCase();
      const cols = preview!.boardCols;
      // Tiles, as the overflow card counts them: a colour code is one (FABLE-2685 M4).
      const tiles = lineTiles(value);
      const used = tiles.length;
      const notes = [
        !value && missing ? t("resultNoValue", { name: missing.label }) : null,
        used > cols ? t("resultCutOff", { used, cols, cut: used - cols }) : t("resultColumns", { used, cols }),
      ].filter(Boolean);
      tone = used > cols ? "destructive" : value ? "ok" : "warning";
      content = (
        <>
          <Text as="span" aria-hidden className={cn(tone === "ok" ? "text-success" : "text-destructive")}>
            →
          </Text>{" "}
          <Text as="span" size="sm" weight="semibold" className="min-w-0 truncate font-mono whitespace-pre">
            {value ? <BoardValue tiles={tiles} /> : "—"}
          </Text>
          <Text as="span" size="xs" tone="muted" className="shrink-0">
            {notes.map((note) => ` · ${note}`).join("")}
          </Text>
        </>
      );
    }
  }

  return (
    // The row is reserved while it has nothing to say, so the footer never moves.
    <Flex
      align="center"
      gap="2"
      data-testid="formula-result-row"
      aria-live="polite"
      className={cn("mt-2 min-h-9 rounded-lg border px-3", content ? TONES[tone] : "border-transparent")}
    >
      {content}
    </Flex>
  );
}
