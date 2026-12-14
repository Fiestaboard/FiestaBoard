"use client";

// The Shapes tab of the page editor's canvas panel: add, edit, reorder and
// delete a canvas's shapes with typed fields (every field also takes a
// `{{…}}` expression, with variable autocompletion), or edit them all as
// JSON. Core is the validator: its message for a bad shape is shown by the
// panel (design PIXEL_CANVAS.md §1, §5).

import {
  Box,
  Button,
  Card,
  CardContent,
  Flex,
  Grid,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@fiestaboard/ui";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useId, useState } from "react";

import { type FieldKind, type FieldProblem, shapeFieldProblem } from "@/components/canvas-editor/canvas-field-checks";
import { VariableAutocompleteTextarea } from "@/components/variable-autocomplete-textarea";
import { useTranslations } from "@/i18n/translations";
import type { CanvasShape } from "@/lib/api";

type Translate = ReturnType<typeof useTranslations>;

/** The `{{…}}` shown in the field sentences (kept out of the messages, which treat braces as placeholders). */
const EXPRESSION_EXAMPLE = "{{…}}";

/** The sentence under a shape field that the hub would refuse (L1-7). */
export function fieldProblemSentence(t: Translate, field: string, problem: FieldProblem): string {
  const example = EXPRESSION_EXAMPLE;
  switch (problem.kind) {
    case "required":
      return t("fieldRequired", { field });
    case "number":
      return t("fieldNeedsNumber", { field, example });
    case "numberRange":
      return t("fieldNumberRange", { field, min: problem.min, max: problem.max });
    case "color":
      return t("fieldNeedsColor", { field, example });
    case "condition":
      return t("fieldNeedsCondition", { field, example });
    case "list":
      return t("fieldNeedsList", { field, example });
    case "name":
      return t("fieldNeedsName", { field });
  }
}

/** The problem a render issue or refusal implies for a field of *kind* named *name*. */
export function impliedProblem(name: string, kind: FieldKind): FieldProblem | null {
  if (name === "if") return { kind: "condition" };
  if (name === "foreach") return { kind: "list" };
  if (name === "as") return { kind: "name" };
  if (kind === "num") return { kind: "number" };
  if (kind === "color") return { kind: "color" };
  return null;
}

/** A shape field's label: its own name, or the loop fields' labels. */
export function shapeFieldLabel(t: Translate, name: string): string {
  if (name === "if") return t("conditionLabel");
  if (name === "foreach") return t("foreachLabel");
  if (name === "as") return t("asLabel");
  return t(`fields.${name}`);
}

export type ShapeType = CanvasShape["type"];

/** Each shape's own fields, required first (src/canvas/models.py). */
export const SHAPE_FIELDS: Record<ShapeType, { name: string; required: boolean; kind: "num" | "color" | "text" }[]> = {
  rect: [
    { name: "x", required: true, kind: "num" },
    { name: "y", required: true, kind: "num" },
    { name: "w", required: true, kind: "num" },
    { name: "h", required: true, kind: "num" },
    { name: "fill", required: false, kind: "color" },
    { name: "stroke", required: false, kind: "color" },
  ],
  circle: [
    { name: "cx", required: true, kind: "num" },
    { name: "cy", required: true, kind: "num" },
    { name: "r", required: true, kind: "num" },
    { name: "fill", required: false, kind: "color" },
    { name: "stroke", required: false, kind: "color" },
  ],
  ellipse: [
    { name: "cx", required: true, kind: "num" },
    { name: "cy", required: true, kind: "num" },
    { name: "rx", required: true, kind: "num" },
    { name: "ry", required: true, kind: "num" },
    { name: "fill", required: false, kind: "color" },
    { name: "stroke", required: false, kind: "color" },
  ],
  line: [
    { name: "x1", required: true, kind: "num" },
    { name: "y1", required: true, kind: "num" },
    { name: "x2", required: true, kind: "num" },
    { name: "y2", required: true, kind: "num" },
    { name: "stroke", required: true, kind: "color" },
    { name: "width", required: false, kind: "num" },
  ],
  polygon: [
    { name: "points", required: true, kind: "text" },
    { name: "fill", required: false, kind: "color" },
    { name: "stroke", required: false, kind: "color" },
  ],
  text: [
    { name: "x", required: true, kind: "num" },
    { name: "y", required: true, kind: "num" },
    { name: "text", required: true, kind: "text" },
    { name: "color", required: true, kind: "color" },
    { name: "font", required: false, kind: "text" },
  ],
  gradient: [
    { name: "from", required: true, kind: "color" },
    { name: "to", required: true, kind: "color" },
    { name: "angle", required: false, kind: "num" },
    { name: "x", required: false, kind: "num" },
    { name: "y", required: false, kind: "num" },
    { name: "w", required: false, kind: "num" },
    { name: "h", required: false, kind: "num" },
  ],
};

export const SHAPE_TYPES = Object.keys(SHAPE_FIELDS) as ShapeType[];

/** A new shape of *type* with sensible starting values. */
export function defaultShape(type: ShapeType): CanvasShape {
  switch (type) {
    case "rect":
      return { type, x: 0, y: 0, w: 8, h: 8, fill: "#ff0000" };
    case "circle":
      return { type, cx: 8, cy: 8, r: 4, fill: "#ffcc00" };
    case "ellipse":
      return { type, cx: 8, cy: 8, rx: 6, ry: 3, fill: "#00aaff" };
    case "line":
      return { type, x1: 0, y1: 0, x2: 8, y2: 8, stroke: "#ffffff" };
    case "polygon":
      return {
        type,
        points: [
          [0, 8],
          [4, 0],
          [8, 8],
        ],
        fill: "#7ed321",
      };
    case "text":
      return { type, x: 0, y: 0, text: "HI", color: "#ffffff" };
    case "gradient":
      // A place and a size, so it has handles and doesn't cover the canvas (FABLE-2708 nit 6).
      return { type, x: 0, y: 0, w: 16, h: 8, from: "#000033", to: "#3366ff" };
  }
}

/** Coerce only numeric fields and literal conditions; preserve text and expressions. */
export function parseFieldValue(name: string, raw: string): unknown {
  const text = raw.trim();
  if (text === "") return undefined;
  if (name === "points" && text.startsWith("[")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (name === "if" && (text === "true" || text === "false")) return text === "true";
  const numeric = Object.values(SHAPE_FIELDS).some((fields) =>
    fields.some((field) => field.name === name && field.kind === "num"),
  );
  if (numeric && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return raw;
}

export function fieldText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

export function ShapeField({
  name,
  kind,
  label,
  value,
  required = false,
  flagged,
  onChange,
  addon,
  inputRef,
  onKeyDown,
}: {
  name: string;
  kind: FieldKind;
  label: string;
  value: string;
  required?: boolean;
  /** The sentence the last render or the hub's refusal gave for this field. */
  flagged?: string;
  onChange: (raw: string) => void;
  /** Beside the label (the inspector's ƒ). */
  addon?: ReactNode;
  inputRef?: Ref<HTMLTextAreaElement>;
  /** Keys the field's suggestions didn't take (B: a canvas text's Enter, Esc and `{`). */
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const t = useTranslations("canvasEditor");
  const id = useId();
  // Typed text is kept as typed ("1." stays "1." until it parses), and
  // refreshed when the shape changes from outside (JSON edit, reorder).
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  // A value the hub would refuse stays here with its sentence; the shape keeps
  // its last good value, so the preview keeps drawing (L1-7).
  const local = shapeFieldProblem(name, kind, required, draft);
  const sentence = local ? fieldProblemSentence(t, label, local) : flagged && draft === value ? flagged : null;
  const sentenceId = `${id}-problem`;
  return (
    <Stack gap="1">
      <Flex align="center" justify="between" gap="1">
        <Label htmlFor={id} className="text-xs">
          {label}
          {required ? " *" : ""}
        </Label>
        {addon}
      </Flex>
      <VariableAutocompleteTextarea
        ref={inputRef}
        id={id}
        value={draft}
        expressionOnly
        ariaInvalid={!!sentence}
        ariaDescribedBy={sentence ? sentenceId : undefined}
        onKeyDown={onKeyDown}
        onChange={(next) => {
          // One line per field; a text's lines that came from Source JSON stay (canvas stage B):
          // only a newly typed line break is refused.
          const lines = (text: string) => text.split("\n").length;
          const single =
            name === "text" && draft.includes("\n")
              ? lines(next) > lines(draft)
                ? draft
                : next
              : next.replace(/\n/g, "");
          // A refused line break changes nothing: nothing is sent.
          if (single === draft) return;
          setDraft(single);
          if (!shapeFieldProblem(name, kind, required, single)) onChange(single);
        }}
        className="min-h-8 resize-none py-1 font-mono text-xs"
      />
      {sentence && (
        <Text id={sentenceId} size="xs" tone="destructive">
          {sentence}
        </Text>
      )}
    </Stack>
  );
}

export function ShapesJsonEditor({
  shapes,
  onChange,
  onInvalidChange,
}: {
  shapes: CanvasShape[];
  onChange: (s: CanvasShape[]) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const t = useTranslations("canvasEditor");
  const id = useId();
  const [text, setText] = useState(() => JSON.stringify(shapes, null, 2));
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState(shapes);
  if (seen !== shapes) {
    setSeen(shapes);
    // Keep incomplete drafts intact; additions are disabled until repaired.
    if (!error) setText(JSON.stringify(shapes, null, 2));
  }
  return (
    <Stack gap="1">
      <Label htmlFor={id} className="text-xs">
        {t("jsonLabel")}
      </Label>
      <Textarea
        id={id}
        value={text}
        rows={10}
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        className="font-mono text-xs"
        onChange={(e) => {
          setText(e.target.value);
          try {
            const parsed: unknown = JSON.parse(e.target.value);
            if (!Array.isArray(parsed)) {
              setError(t("jsonNotList"));
              onInvalidChange(true);
              return;
            }
            if (
              parsed.some(
                (shape) =>
                  !shape ||
                  typeof shape !== "object" ||
                  Array.isArray(shape) ||
                  typeof shape.type !== "string" ||
                  !Object.hasOwn(SHAPE_FIELDS, shape.type),
              )
            ) {
              setError(t("jsonInvalidShape"));
              onInvalidChange(true);
              return;
            }
            setError(null);
            onInvalidChange(false);
            setSeen(parsed as CanvasShape[]);
            onChange(parsed as CanvasShape[]);
          } catch (err) {
            setError(t("jsonInvalid", { message: (err as Error).message }));
            onInvalidChange(true);
          }
        }}
      />
      {error && (
        <Text size="xs" tone="destructive" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
