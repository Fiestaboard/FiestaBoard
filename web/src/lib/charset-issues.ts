import type { BoardTokenJson, CharsetIssue } from "@/lib/api";

/**
 * A board token as the page editor writes it, for a charset warning: a
 * character as itself (a space as "␣", so it is visible), a colour tile as
 * its `{code}` shortcut, an icon by name.
 */
export function charsetTokenText(token: BoardTokenJson): string {
  if (token.icon) return `{${token.icon}}`;
  if (token.type === "color") return `{${token.code ?? ""}}`;
  const value = token.value ?? "";
  return value === " " ? "␣" : value;
}

/**
 * The cells a board really draws differently: everything but lowercase it
 * shows in capitals (`reason: "case"`), which every split-flap board does and
 * loses nothing. Text from data ("Launch") gave one warning per letter (BB-B-7).
 *
 * With the template lines, the braces of a `{{token` still being typed at the
 * end of its line are not reported either: they are half-typed syntax the
 * variable list is completing, not text (FABLE-2681 S4).
 *
 * A no-break space (U+00A0) is a space: the kit wrote every typed space as
 * one until FiestaUI#455, and pages saved before it keep them until edited
 * (LED walk 1 · L1-1). The board draws it blank, as it draws a space.
 */
export function drawnDifferently(
  issues: readonly CharsetIssue[] | null | undefined,
  templateLines?: readonly string[],
): CharsetIssue[] {
  return (issues ?? []).filter(
    (issue) =>
      issue.reason !== "case" &&
      !isNoBreakSpace(issue) &&
      !(isBrace(issue) && endsWithOpenToken(templateLines?.[issue.row])),
  );
}

/** `{{` still being typed at the end of a line (`NOW {{ti`): the variable list's token. */
const OPEN_TOKEN = /\{\{[A-Za-z0-9_.]*$/;
const endsWithOpenToken = (line: string | undefined) => !!line && OPEN_TOKEN.test(line);
const isBrace = (issue: CharsetIssue) => issue.token.type === "char" && issue.token.value === "{";
const isNoBreakSpace = (issue: CharsetIssue) => issue.token.type === "char" && issue.token.value === "\u00a0";
