// What the canvas form checks before a value leaves the field (LED walk 1,
// L1-7). The rules mirror the hub's (src/canvas/models.py): a value the hub
// would refuse stays in its field with a sentence under it, and the page keeps
// the last good shape, so the preview never goes blank over a typo.

import { type CanvasShape, MAX_SHAPE_NAME } from "@/lib/api";

/** The hub's coordinate bound (`MAX_COORD`). */
export const MAX_COORD = 1024;

export type FieldKind = "num" | "color" | "text";

export type FieldProblem =
  | { kind: "required" }
  | { kind: "number" }
  | { kind: "numberRange"; min: number; max: number }
  | { kind: "color" }
  | { kind: "condition" }
  | { kind: "list" }
  | { kind: "name" };

const NUMBER = /^-?\d+(\.\d+)?$/;
/** Exactly one `{{…}}` value: the only expression a number field can turn into a number. */
const ONE_EXPRESSION = /^\{\{(?:(?!\{\{|\}\}).)+\}\}$/s;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const BOARD_COLORS = new Set(["red", "orange", "yellow", "green", "blue", "violet", "white", "black"]);
const TRANSPARENT = new Set(["none", "transparent", "."]);
const PALETTE_KEY = /^[A-Za-z0-9]$/;
const LOOP_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

const hasExpression = (text: string) => text.includes("{{") && text.includes("}}");

/** The problem with *raw* typed into shape field *name* of *kind*, or null when the hub would take it. */
export function shapeFieldProblem(name: string, kind: FieldKind, required: boolean, raw: string): FieldProblem | null {
  const text = raw.trim();
  if (text === "") return required ? { kind: "required" } : null;
  if (kind === "num") {
    if (NUMBER.test(text)) {
      return Math.abs(Number(text)) > MAX_COORD ? { kind: "numberRange", min: -MAX_COORD, max: MAX_COORD } : null;
    }
    return ONE_EXPRESSION.test(text) ? null : { kind: "number" };
  }
  if (kind === "color") {
    if (hasExpression(text) || HEX.test(text) || PALETTE_KEY.test(text)) return null;
    const lowered = text.toLowerCase();
    return BOARD_COLORS.has(lowered) || TRANSPARENT.has(lowered) ? null : { kind: "color" };
  }
  if (name === "if") return text === "true" || text === "false" || hasExpression(text) ? null : { kind: "condition" };
  if (name === "foreach") return hasExpression(text) ? null : { kind: "list" };
  if (name === "as") return LOOP_NAME.test(text) ? null : { kind: "name" };
  return null;
}

/** Why the hub would refuse a shape `name` (canvas stage A0). */
export type ShapeNameProblem =
  { kind: "tooLong"; max: number } | { kind: "multiline" } | { kind: "control" } | { kind: "expression" };

// The hub's rules (src/canvas/models.py `_ShapeBase._name`), character for character:
// Python's `str.strip()` whitespace, `str.splitlines()` line breaks, Unicode Cc controls.
const PY_EDGE_SPACE =
  /^[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;
const LINE_BREAK = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;
const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

/**
 * The problem with *raw* as a shape's `name`, or null when the hub would take
 * it. A blank name is fine: it clears the name (stored as absent).
 */
export function shapeNameProblem(raw: string): ShapeNameProblem | null {
  const text = raw.replace(PY_EDGE_SPACE, "");
  if (text === "") return null;
  if (LINE_BREAK.test(text)) return { kind: "multiline" };
  if (CONTROL.test(text)) return { kind: "control" };
  if (text.includes("{{") || text.includes("}}")) return { kind: "expression" };
  // Code points, as the hub counts them (an emoji is one, not two UTF-16 units).
  return Array.from(text).length > MAX_SHAPE_NAME ? { kind: "tooLong", max: MAX_SHAPE_NAME } : null;
}

/** A shape field a hub refusal or render issue points at: `shapes[1].r` → shape 1, field r. */
export interface ShapeFieldRef {
  canvasIndex?: number;
  shapeIndex: number;
  field: string;
}

/** `shapes[1].r` (a render issue's path) → `{ shapeIndex: 1, field: "r" }`. */
export function shapeFieldFromPath(path: string): ShapeFieldRef | null {
  const match = /^shapes\[(\d+)\]\.([A-Za-z_]+)$/.exec(path.trim());
  return match ? { shapeIndex: Number(match[1]), field: match[2] } : null;
}

/** One entry of FastAPI's 422 detail. */
interface ValidationEntry {
  type?: unknown;
  loc?: unknown[];
  msg?: unknown;
  ctx?: { field?: unknown };
}

/** One refused value, read from the hub's 422. */
export interface RefusalEntry {
  canvasIndex: number | null;
  /** The shape field it names, when it names one. */
  ref: ShapeFieldRef | null;
  /**
   * The hub's own words for a `canvas_field` entry (#2694: one clause in the
   * editor's field labels, e.g. "Outline needs a colour"), shown as sent;
   * null for other entries, whose `msg` is not for people.
   */
  sentence: string | null;
}

/**
 * The hub's refusal of the canvases (the preview's error text), read as
 * structured entries when it is FastAPI's validation JSON; null when it is a
 * plain sentence.
 */
export function refusalEntries(message: string): RefusalEntry[] | null {
  const start = message.indexOf("[");
  const looksStructured = start !== -1 && message.includes('"loc"');
  if (!looksStructured) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.slice(start));
  } catch {
    return [{ canvasIndex: null, ref: null, sentence: null }];
  }
  if (!Array.isArray(parsed)) return [{ canvasIndex: null, ref: null, sentence: null }];
  return parsed.map((entry: ValidationEntry) => {
    const loc = Array.isArray(entry?.loc) ? entry.loc : [];
    const at = loc.indexOf("canvases");
    const canvasIndex = at !== -1 && typeof loc[at + 1] === "number" ? (loc[at + 1] as number) : null;
    const shapesAt = loc.indexOf("shapes");
    const shapeIndex = shapesAt !== -1 ? loc[shapesAt + 1] : undefined;
    // `canvas_field` names its field in `ctx.field` ("r", "points[1].x" → the form's "points").
    const named = entry?.type === "canvas_field" && typeof entry.ctx?.field === "string" ? entry.ctx.field : null;
    const field = named ? named.split(/[[.]/)[0] : loc.at(-1);
    const ref =
      typeof shapeIndex === "number" && typeof field === "string"
        ? { canvasIndex: canvasIndex ?? undefined, shapeIndex, field }
        : null;
    const sentence = entry?.type === "canvas_field" && typeof entry.msg === "string" ? entry.msg : null;
    return { canvasIndex, ref, sentence };
  });
}

/** The kind of a shape's field, for its sentence; null when the field is not a known one. */
export function fieldKindOf(
  fields: Record<string, { name: string; required: boolean; kind: FieldKind }[]>,
  shape: CanvasShape | undefined,
  field: string,
): FieldKind | null {
  if (field === "if" || field === "foreach" || field === "as") return "text";
  const all = shape ? (fields[shape.type] ?? []) : Object.values(fields).flat();
  return all.find((f) => f.name === field)?.kind ?? null;
}
