/**
 * v11 i18n sweep: no English sentence left behind in a translation.
 *
 * Live QA found whole sentences (the pause tooltip, the Collections rule
 * editor, the setup wizard, the display catalog) still in English in all 13
 * non-English locales — they had been copied over when the key was added and
 * never translated. Key parity alone cannot catch that: the key exists, its
 * value is just English.
 *
 * This fails when a locale's value is byte-identical to English for any copy
 * of three or more words, outside the page-editor namespaces (those are owned
 * by the editor work and swept separately). Short labels are left out on
 * purpose: "Status", "Version" or "Online" are legitimately the same word in
 * several languages.
 */
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

import { locales } from "@/i18n/config";

const messagesDir = path.resolve(__dirname, "../../messages");

/** Page-editor namespaces: out of scope for this sweep. */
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

/**
 * Copy that is the same in every language: brand names, board text, and
 * format strings made only of names and placeholders.
 */
const SAME_IN_EVERY_LOCALE = new Set([
  "aboutDialog.webVersion",
  "debugSettings.vestaboardCloudApiLabel",
  "debugSettings.vestaboardLocalApiLabel",
  "deviceSignIn.androidTV",
  "displays.transition.previewAlternate",
  "displays.transition.previewMessage",
  "mqttSettings.title",
  "profile.dateFormatDDMMYYYY",
  "profile.dateFormatISO",
  "profile.dateFormatMMDDYYYY",
  "profile.welcomePlaceholder",
  "settings.ai.protocolAnthropicOption",
  "signedInDevices.androidTV",
]);

/** Copy that is spelled the same in one language: French "page(s)", "message(s)". */
const SAME_IN_LOCALE: Record<string, Set<string>> = {
  fr: new Set([
    "aiChatPanel.history.messageCount",
    "collections.editorMeta",
    "common.pageCount",
    "pagePickerDialog.pageCount",
    "pages.libraryCount",
  ]),
};

type Messages = { [key: string]: string | Messages };

function leaves(obj: Messages, prefix = ""): Array<[string, string]> {
  return Object.entries(obj).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [[full, value] as [string, string]] : leaves(value, full);
  });
}

/** Words a translator would translate: placeholders, tags and symbols removed. */
function wordCount(value: string): number {
  const text = value
    .replace(/\{[^{}]*\}/g, " ")
    .replace(/<\/?\w+>/g, " ")
    .replace(/[^\p{L}\s'’-]/gu, " ");
  return text.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;
}

function load(locale: string): Messages {
  return JSON.parse(fs.readFileSync(path.join(messagesDir, `${locale}.json`), "utf-8"));
}

const english = new Map(leaves(load("en")));

describe("translations are not English copies", () => {
  for (const locale of locales) {
    if (locale === "en") continue;
    it(`${locale} has no untranslated English sentences outside the editor`, () => {
      const untranslated = leaves(load(locale))
        .filter(([key]) => !EDITOR_NAMESPACES.has(key.split(".")[0]))
        .filter(([key]) => !SAME_IN_EVERY_LOCALE.has(key) && !SAME_IN_LOCALE[locale]?.has(key))
        .filter(([key, value]) => english.get(key) === value && wordCount(value) >= 3)
        .map(([key, value]) => `${key}: ${value}`);
      expect(untranslated).toEqual([]);
    });
  }
});
