import type { CharsetIssue } from "@/lib/api";
import type { BoardValidationCode, BoardValidationError } from "@/lib/api/page-history";
import { drawnDifferently } from "@/lib/charset-issues";

export type IdeProblemKind = BoardValidationCode | "substitution";

/** One row of the Problems / Warnings console, before localization. */
export interface IdeProblem {
  id: string;
  severity: "error" | "warning";
  kind: IdeProblemKind;
  /** 1-based template line, when the problem has a source location. */
  line: number | null;
  /** Hub wording (H4 validate) or the substitution itself ("é → E"). */
  message: string;
  /** A too-long line: its width and the board's, worded as the H4 card words them (UX-4-3). */
  overflow?: { columns: number; maxColumns: number };
  /** A too-long line that fits today (Z-1): its width today; worded as the amber row words it. */
  grow?: { now: number };
}

/** The template lines the editor shows a card for (H4 overflow, past the last row). */
export interface CardedLines {
  overflow: readonly number[];
  pastBoard: readonly number[];
  /** Lines that fit today and can grow (Z-1's amber row), with today's width: warnings, not problems. */
  grow?: readonly { line: number; now: number }[];
  /** Wrapped lines with variables the shown render stopped short, with what doesn't show (FABLE-2687 B). */
  stopped?: readonly { line: number; hidden: string }[];
  /**
   * The cards have answered for the template on screen (the hub's line check and
   * the shown render). Until then a too-long line may still prove "fits now, can
   * grow" (a warning), so the Console does not count it. Absent: settled.
   */
  settled?: boolean;
}

/**
 * Y-8 (Figma 452:73710): the cards own the problems they show. A too-long line
 * with an overflow card, or a line past the board with its card, is "above";
 * the Console lists only the rest (formula errors, substitutions, …).
 */
export function splitCarded(
  problems: readonly IdeProblem[],
  carded: CardedLines | null | undefined,
): { carded: IdeProblem[]; rest: IdeProblem[] } {
  const above: IdeProblem[] = [];
  const rest: IdeProblem[] = [];
  for (const problem of problems) {
    const shown =
      !!carded &&
      problem.line !== null &&
      ((problem.kind === "line_too_long" && carded.overflow.includes(problem.line)) ||
        ((problem.kind === "beyond_board" || problem.kind === "wrap_stopped") &&
          carded.pastBoard.includes(problem.line)));
    (shown ? above : rest).push(problem);
  }
  return { carded: above, rest };
}

/** Every H4 board-width validation error is an error: the board would show the page wrong. */
export function problemsFromValidation(errors: readonly BoardValidationError[]): IdeProblem[] {
  return errors.map((error, index) => ({
    id: `validate-${index}-${error.line}-${error.column}-${error.code}`,
    severity: "error",
    kind: error.code,
    line: error.line,
    message: error.message,
    // The hub reports a too-long line at the board's last column, with its width.
    ...(error.code === "line_too_long" && error.max_length && error.column > 0
      ? { overflow: { columns: error.max_length, maxColumns: error.column } }
      : {}),
  }));
}

function tokenText(token: CharsetIssue["token"]): string {
  if (token.type === "color") return `{${token.code ?? ""}}`;
  return token.value ?? "";
}

/** The locale's words for a fallback that is not a visible character (W-11). */
export interface SubstitutionWords {
  /** A blank tile: "· → space". */
  space: string;
  /** No tile at all: "· dropped". */
  dropped: (from: string) => string;
}

/** "é → E", "· → space", or "· dropped": an empty fallback never reads as nothing. */
function substitutionText(issue: CharsetIssue, words: SubstitutionWords): string {
  const from = tokenText(issue.token);
  const to = tokenText(issue.fallback);
  if (to === "") return words.dropped(from);
  return `${from} → ${to.trim() === "" ? words.space : to}`;
}

/**
 * Charset substitutions at the target board (render `charset_issues`) are
 * warnings: the page still shows, with "é" drawn as "E". One row per distinct
 * substitution on a row, so a repeated letter is not twenty warnings.
 */
export function warningsFromCharset(
  issues: readonly CharsetIssue[] | null | undefined,
  words: SubstitutionWords,
  templateLines?: readonly string[],
): IdeProblem[] {
  const seen = new Set<string>();
  const warnings: IdeProblem[] = [];
  for (const issue of drawnDifferently(issues, templateLines)) {
    const message = substitutionText(issue, words);
    const key = `${issue.row}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push({ id: `charset-${key}`, severity: "warning", kind: "substitution", line: issue.row + 1, message });
  }
  return warnings;
}

/** Substitutions summarized for the Sent line ("1 substitution (é → E)"). */
export function substitutionSummary(warnings: readonly IdeProblem[]): string[] {
  return [...new Set(warnings.filter((w) => w.kind === "substitution").map((w) => w.message))];
}

/** The hub's formula error wording: "Formula #REF: Unknown source: missing". */
const FORMULA_ERROR = /^Formula (#[A-Z0-9/?]+(?::\d+)?):\s*(.*)$/s;

/**
 * Figma 184:159319 titles a formula problem by its error tag ("#REF · Row 12")
 * with the reason beside it (BB-FP-18). Other problems keep their kind title.
 */
export function problemTitleParts(problem: Pick<IdeProblem, "kind" | "message">): {
  tag: string | null;
  detail: string;
} {
  const match = problem.kind === "formula" ? FORMULA_ERROR.exec(problem.message) : null;
  return match ? { tag: match[1], detail: match[2] } : { tag: null, detail: problem.message };
}
