/**
 * v11 i18n sweep (A18): one form of address per locale.
 *
 * German mixed formal and informal "you" ("Erstellen Sie Ihre erste Seite"
 * next to "Öffne …" and "deine …"); French, Portuguese and Russian had the
 * same drift on a smaller scale. Each locale now uses the form that dominated
 * when counted:
 *
 *   de  Sie        fr  vous       pt  você (Brazilian)   ru  вы (lower case mid-sentence)
 *   es  tú         it  tu         nl  je/jouw
 *
 * The page-editor namespaces are owned by the editor work and are left out,
 * and so are FiestaBot's suggested prompts: those are the user talking to the
 * bot, not the app addressing the user.
 */
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const messagesDir = path.resolve(__dirname, "../../messages");

const EDITOR_NAMESPACES = new Set([
  "canvasEditor",
  "canvasShapes",
  "canvasStage",
  "canvasPaint",
  "complexEditing",
  "creatorIde",
  "formulaIde",
  "formulaEditor",
  "templateEditor",
  "ledEditor",
  "ideQuiet",
  "editorShortcuts",
  "editorTouch",
  "editorHeader",
  "editorHeaderPhone",
  "pageBuilder",
  "variablePicker",
  "templateCard",
  "previewView",
  "plainTextEditor",
  "filterPicker",
  "formattingPicker",
]);

type Messages = { [key: string]: string | Messages };

function leaves(obj: Messages, prefix = ""): Array<[string, string]> {
  return Object.entries(obj).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [[full, value] as [string, string]] : leaves(value, full);
  });
}

function offenders(locale: string, pattern: RegExp): string[] {
  const messages = JSON.parse(fs.readFileSync(path.join(messagesDir, `${locale}.json`), "utf-8"));
  return leaves(messages)
    .filter(([key]) => !EDITOR_NAMESPACES.has(key.split(".")[0]))
    .filter(([key]) => !key.startsWith("aiChatPanel.suggestions."))
    .filter(([, value]) => pattern.test(value))
    .map(([key, value]) => `${key}: ${value}`);
}

// \b is ASCII-only in JS, so word edges are spelled out for accented scripts.
const edge = (words: string) => new RegExp(`(?<![\\p{L}])(?:${words})(?![\\p{L}])`, "u");

describe("one form of address per locale", () => {
  it("German uses Sie, never du", () => {
    expect(
      offenders("de", edge("[Dd]u|[Dd]ein|[Dd]eine|[Dd]einen|[Dd]einem|[Dd]einer|[Dd]eines|[Dd]eins|[Dd]ir|[Dd]ich")),
    ).toEqual([]);
  });

  it("French uses vous, never tu", () => {
    expect(offenders("fr", edge("tu|ton|ta|tes|toi|te"))).toEqual([]);
  });

  it("Portuguese uses você, never tu", () => {
    expect(offenders("pt", edge("tu|teu|tua|teus|tuas|contigo"))).toEqual([]);
  });

  it("Portuguese is Brazilian, not European", () => {
    expect(
      offenders("pt", edge("ecrã|ecrãs|ficheiro|ficheiros|utilizador|utilizadores|telemóvel|definições|gerir")),
    ).toEqual([]);
  });

  it("Spanish uses tú, never usted", () => {
    expect(offenders("es", edge("usted|ustedes"))).toEqual([]);
  });

  it("Italian uses tu, never Lei", () => {
    expect(offenders("it", /(?<![\p{L}])(?:Lei|Suo|Sua|Suoi|Sue)(?![\p{L}])/u)).toEqual([]);
  });

  it("Dutch uses je, never u", () => {
    expect(offenders("nl", edge("u|uw"))).toEqual([]);
  });

  it("Russian writes вы in lower case mid-sentence", () => {
    expect(offenders("ru", /[\p{Ll},;:]\s+(?:Вы|Вас|Вам|Ваш\p{L}*)(?![\p{L}])/u)).toEqual([]);
  });
});
