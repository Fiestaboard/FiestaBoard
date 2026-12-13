import { parseTemplateSimple, serializeTemplateSimple } from "@/components/tiptap-template-editor/utils/serialization";

/**
 * The template as the rich editor would save it (FABLE-WALK-4 Y-2). The editor
 * writes a page's `{red}` back as `{{red}}` and its text in capitals on any
 * transaction, so two spellings of one board must compare equal: dirty is
 * decided on what Save would write, not on the characters a page was stored as.
 */
export function canonicalTemplate(lines: readonly string[]): string {
  const count = lines.length;
  return serializeTemplateSimple(parseTemplateSimple(lines.join("\n"), count), count);
}

/** The two templates save the same board text. */
export function sameTemplate(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === b.length && a.every((line, index) => line === b[index])) return true;
  return canonicalTemplate(a) === canonicalTemplate(b);
}
