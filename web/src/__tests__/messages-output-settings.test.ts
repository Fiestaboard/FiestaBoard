/**
 * v11 i18n sweep (A11): every piece of a first-party output's settings
 * screen has a translation.
 *
 * Output manifests are English; `localizeOutput` swaps in
 * `outputSettings.<output>.…` from the messages when the app carries it
 * (see localize-output.ts). Live QA found the Vestaboard "Auto-detect from
 * board" action description ("Read the board's current layout…") still in
 * English: the label had a key, the description did not. This walks the
 * first-party outputs fixture the same way `localizeOutput` does and fails on
 * any manifest text with no message behind it.
 */
import { describe, expect, it } from "vitest";

import en from "../../messages/en.json";
import outputs from "./mocks/first-party-outputs.json";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

function lookup(path: string): unknown {
  return path.split(".").reduce<unknown>((node, part) => (isObject(node) ? node[part] : undefined), en.outputSettings);
}

/** Every `outputSettings` key `localizeOutput` would read for text the manifest shows. */
function expectedKeys(): string[] {
  const keys: string[] = [];
  const property = (prop: Json, prefix: string) => {
    if (prop.title) keys.push(`${prefix}.title`);
    if (prop.description) keys.push(`${prefix}.description`);
    if (prop["ui:placeholder"]) keys.push(`${prefix}.placeholder`);
    const options = prop["ui:options"];
    if (isObject(options) && Array.isArray(options.cards)) {
      for (const card of options.cards.filter(isObject)) {
        if (card.title) keys.push(`${prefix}.cards.${String(card.value)}.title`);
        if (card.description) keys.push(`${prefix}.cards.${String(card.value)}.description`);
      }
    }
    if (isObject(prop.items) && isObject(prop.items.properties)) properties(prop.items.properties, `${prefix}.items`);
    if (isObject(prop.properties)) properties(prop.properties, prefix);
  };
  const properties = (props: Json, prefix: string) => {
    for (const [name, prop] of Object.entries(props)) if (isObject(prop)) property(prop, `${prefix}.${name}`);
  };
  const schema = (s: unknown, prefix: string, at: string) => {
    if (!isObject(s)) return;
    if (isObject(s.properties)) properties(s.properties, `${at}.${prefix}`);
    if (Array.isArray(s["ui:sections"])) {
      for (const section of s["ui:sections"].filter(isObject)) {
        if (section.title) keys.push(`${at}.sections.${String(section.id)}.title`);
        if (section.description) keys.push(`${at}.sections.${String(section.id)}.description`);
      }
    }
  };
  for (const output of outputs as Json[]) {
    const id = String(output.id);
    schema(output.settings_schema, "fields", id);
    for (const action of (output.actions as Json[]) ?? []) {
      const at = `${id}.actions.${String(action.id)}`;
      if (action.label) keys.push(`${at}.label`);
      if (action.description) keys.push(`${at}.description`);
      schema(action.input_schema, "input", at);
    }
  }
  return keys;
}

describe("first-party output settings are translatable", () => {
  it("has a message for every label, title, description and placeholder the outputs show", () => {
    const missing = expectedKeys().filter((key) => typeof lookup(key) !== "string");
    expect(missing).toEqual([]);
  });
});
