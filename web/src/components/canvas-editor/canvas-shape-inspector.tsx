"use client";

// The single-shape inspector (canvas stage A2, Figma 3.11 / 3.12 / 3.15 on
// desktop, 4.11 / 4.12 / 4.18 on the phone): every field of the selected shape,
// each number and colour with ƒ to bind it to a variable without typing
// braces, a bound field's value today with Edit formula and Unbind. On the
// phone it is the peek sheet: a field picker picks the value the − / + stepper
// changes, and More shows every field.

import {
  Box,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Flex,
  Grid,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Stack,
  Text,
  Toggle,
  ToggleGroup,
} from "@fiestaboard/ui";
import { ChevronDown, ChevronUp, Minus, Plus } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { fieldText, SHAPE_FIELDS, ShapeField } from "@/components/canvas-editor/canvas-shapes-editor";
import { useTranslations } from "@/i18n/translations";
import type { CanvasShape, StageShape } from "@/lib/api";
import { charsThatFit, isExpression } from "@/lib/canvas-stage-shapes";

const VariablePickerContent = lazy(() =>
  import("@/components/tiptap-template-editor/components/VariablePickerContent").then((m) => ({
    default: m.VariablePickerContent,
  })),
);

/** A change from the inspector: a key makes changes with it one undo step (a stepper's burst). */
export type InspectorChange = (next: CanvasShape, options?: { key?: string; burstMs?: number }) => void;

/** The fields with a number or a colour, in the inspector's order. */
export function inspectorFields(shape: CanvasShape) {
  return SHAPE_FIELDS[shape.type] ?? [];
}

/** The value a field shows today (from the hub's geometry): a number, a colour, or null. */
function resolvedValue(entries: readonly StageShape[] | undefined, field: string): string | number | null {
  const values = entries?.find((entry) => entry.values)?.values;
  const value = values?.[field];
  return typeof value === "number" || typeof value === "string" ? value : null;
}

/** ƒ: opens the variable picker; the pick goes into the field as a `{{…}}` chip. */
export function BindButton({
  label,
  onPick,
  size = "sm",
  openSignal = 0,
  onOpenChange,
}: {
  label: string;
  onPick: (expression: string) => void;
  size?: "sm" | "touch";
  /** B: opened from outside (`{` typed in a text, the Variable quick start). */
  openSignal?: number;
  /** Told when it opens or closes (a text puts its caret back when it closes). */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const seenSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal === seenSignal.current) return;
    seenSignal.current = openSignal;
    if (openSignal > 0) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a new signal only
  }, [openSignal]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          data-slot="canvas-bind"
          className={size === "touch" ? "size-11" : "pointer-coarse:size-11"}
        >
          <Text as="span" aria-hidden="true" className="font-serif text-sm italic">
            ƒ
          </Text>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" data-slot="canvas-bind-picker">
        <Suspense fallback={null}>
          <VariablePickerContent
            maxHeight="20rem"
            autoFocusSearch
            onInsert={(variable) => {
              setOpen(false);
              onPick(variable);
            }}
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}

/** A field bound to a formula: its chip, its value now, Edit formula and Unbind (Figma 3.15). */
function BoundField({
  label,
  expression,
  now,
  onEdit,
  onUnbind,
}: {
  label: string;
  expression: string;
  now: string | number | null;
  onEdit: () => void;
  onUnbind: (() => void) | null;
}) {
  const t = useTranslations("canvasShapes");
  return (
    <Stack gap="1" data-slot="canvas-bound-field" className="min-w-0">
      <Text size="xs">{label}</Text>
      <Flex align="center" gap="1.5" className="flex-wrap">
        {/* A long formula wraps inside its column, never over the next field (FABLE-2708 must-fix 10). */}
        <Text size="xs" className="max-w-full min-w-0 rounded bg-primary/15 px-1.5 py-0.5 font-mono break-all">
          {expression}
        </Text>
        {now !== null && (
          <Text size="xs" tone="muted">
            {t("boundNow", { value: String(now) })}
          </Text>
        )}
      </Flex>
      <Flex gap="1">
        <Button
          size="sm"
          variant="link"
          data-slot="canvas-bound-edit"
          className="h-auto p-0 text-xs pointer-coarse:min-h-11"
          onClick={onEdit}
        >
          {t("editFormula")}
        </Button>
        {onUnbind && (
          <Button size="sm" variant="link" className="h-auto p-0 text-xs pointer-coarse:min-h-11" onClick={onUnbind}>
            {t("unbind")}
          </Button>
        )}
      </Flex>
    </Stack>
  );
}

const STEP_BURST_MS = 600;

export interface CanvasShapeInspectorProps {
  shape: CanvasShape;
  index: number;
  /** The hub's entries for this shape (its `foreach` copies included). */
  geometry?: readonly StageShape[];
  onChange: InspectorChange;
  /** Phone: the peek (a field picker and a stepper), or every field when expanded. */
  touch?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Fields the last render named: `"<index>.<field>"` → the sentence. */
  fieldProblems?: ReadonlyMap<string, string>;
  /** Asked to focus the Text field (text placed, or a second click on text on the stage). */
  focusTextSignal?: number;
  /** The focus request was carried out: the host clears it, so selecting this text later leaves focus where it is (FABLE-2711 must-fix 3). */
  onFocusTextDone?: () => void;
  /** Heading slot (the shape's name). */
  title?: ReactNode;
  /** B: this text is being typed: Enter, Esc or leaving the field commits it. */
  textEditing?: boolean;
  /** *toStage*: focus goes to the stage (Enter, Esc, a click on nothing); false when it went to another control. */
  onTextCommit?: (toStage?: boolean) => void;
  /** B: open the Text field's variable picker (the Variable quick start). */
  textPickerSignal?: number;
  /** The content's size: how many characters fit before its edge. */
  contentSize?: readonly [number, number];
}

export function CanvasShapeInspector({
  shape,
  index,
  geometry,
  onChange,
  touch = false,
  expanded = false,
  onExpandedChange,
  fieldProblems,
  focusTextSignal = 0,
  onFocusTextDone,
  title,
  textEditing = false,
  onTextCommit,
  textPickerSignal = 0,
  contentSize,
}: CanvasShapeInspectorProps) {
  const t = useTranslations("canvasShapes");
  const tEditor = useTranslations("canvasEditor");
  const record = shape as unknown as Record<string, unknown>;
  const fields = inspectorFields(shape);
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const textRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focusTextSignal <= 0 || !textRef.current) return;
    textRef.current.focus();
    // Typing replaces the starter text rather than landing before it.
    textRef.current.select();
    onFocusTextDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a request only
  }, [focusTextSignal]);
  // Where focus goes after an action removes the control that had it (FABLE-2708 must-fix 8):
  // the field itself, or a bound field's Edit formula. Never <body>.
  const rootRef = useRef<HTMLDivElement>(null);
  const [focusField, setFocusField] = useState<{ field: string; n: number } | null>(null);
  const focusOn = (field: string) => setFocusField((p) => ({ field, n: (p?.n ?? 0) + 1 }));
  useEffect(() => {
    if (!focusField) return;
    const cell = rootRef.current?.querySelector<HTMLElement>(`[data-field="${focusField.field}"]`);
    (
      cell?.querySelector<HTMLElement>("textarea, input") ??
      cell?.querySelector<HTMLElement>('[data-slot="canvas-bound-edit"]')
    )?.focus();
  }, [focusField]);

  // B: `{` in the Text field opens its picker; the pick lands at the caret that was there.
  const [textPicker, setTextPicker] = useState(0);
  const textCaretAt = useRef<number | null>(null);
  // The picker opening takes focus from the field: that blur is not a commit.
  const textPickerOpen = useRef(false);
  const openTextPicker = () => {
    textCaretAt.current = textRef.current?.selectionStart ?? null;
    textPickerOpen.current = true;
    setTextPicker((n) => n + 1);
  };
  const seenPickerSignal = useRef(textPickerSignal);
  useEffect(() => {
    if (textPickerSignal === seenPickerSignal.current) return;
    seenPickerSignal.current = textPickerSignal;
    if (textPickerSignal > 0) openTextPicker();
  }, [textPickerSignal]);
  const insertAtCaret = (current: string, expression: string) => {
    const at = textCaretAt.current;
    textCaretAt.current = null;
    if (at === null || at > current.length) return `${current}${expression}`;
    return `${current.slice(0, at)}${expression}${current.slice(at)}`;
  };
  const textKeys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "{") {
      e.preventDefault();
      openTextPicker();
    } else if (textEditing && (e.key === "Enter" || e.key === "Escape")) {
      // Single line in v1: Enter commits; so does Esc (the text stays).
      e.preventDefault();
      e.stopPropagation();
      onTextCommit?.();
    }
  };

  const set = (field: string, value: unknown, options?: { key?: string; burstMs?: number }) => {
    const next = { ...record };
    if (value === undefined || (value === "" && field !== "text")) delete next[field];
    else next[field] = value;
    onChange(next as unknown as CanvasShape, options);
  };
  const label = (field: string) => tEditor(`fields.${field}`);
  const fieldInput = (field: { name: string; required: boolean; kind: "num" | "color" | "text" }) => {
    const value = record[field.name];
    const bindable = field.kind === "num" || field.kind === "color" || field.name === "text";
    // A bound field shows its chip and its value now, unless it's being edited here or the
    // last render named a problem with it (then the field and its sentence show).
    const flagged = fieldProblems?.get(`${index}.${field.name}`);
    if (isExpression(value) && field.name !== "text" && !editing.has(field.name) && !flagged) {
      const now = resolvedValue(geometry, field.name);
      return (
        <BoundField
          key={field.name}
          label={label(field.name)}
          expression={value}
          now={now}
          onEdit={() => {
            setEditing((s) => new Set(s).add(field.name));
            focusOn(field.name);
          }}
          onUnbind={
            now === null
              ? null
              : () => {
                  set(field.name, now);
                  focusOn(field.name);
                }
          }
        />
      );
    }
    return (
      <ShapeField
        key={field.name}
        name={field.name}
        kind={field.kind}
        label={label(field.name)}
        // A text being typed may be emptied: committed empty, it goes (canvas stage B).
        required={field.required && !(field.name === "text" && textEditing)}
        flagged={fieldProblems?.get(`${index}.${field.name}`)}
        value={fieldText(value)}
        inputRef={field.name === "text" ? textRef : undefined}
        onKeyDown={field.name === "text" ? textKeys : undefined}
        onChange={(raw) => {
          if (!editing.has(field.name)) setEditing((current) => new Set(current).add(field.name));
          const numeric = field.kind === "num" && /^-?\d+(\.\d+)?$/.test(raw.trim());
          // A text keeps an empty string (the board shows nothing; an empty commit removes it).
          if (field.name === "text") return set(field.name, raw);
          set(field.name, numeric ? Number(raw.trim()) : raw.trim() === "" ? undefined : raw);
        }}
        addon={
          bindable ? (
            <BindButton
              label={t("bind", { field: label(field.name) })}
              openSignal={field.name === "text" ? textPicker : undefined}
              onOpenChange={(open) => {
                if (field.name !== "text") return;
                textPickerOpen.current = open;
                if (open && textCaretAt.current === null) textCaretAt.current = textRef.current?.selectionStart ?? null;
                // Closed without a pick: the caret goes back to the Text field.
                if (!open) requestAnimationFrame(() => textRef.current?.focus());
              }}
              onPick={(expression) => {
                setEditing((s) => {
                  const next = new Set(s);
                  next.delete(field.name);
                  return next;
                });
                set(field.name, field.name === "text" ? insertAtCaret(fieldText(value), expression) : expression);
                focusOn(field.name);
              }}
            />
          ) : undefined
        }
      />
    );
  };

  const textEntry = shape.type === "text" ? geometry?.find((entry) => entry.values) : undefined;
  // 3.12: "11 characters fit before the edge".
  const fitCount =
    shape.type === "text" && contentSize && typeof shape.x === "number"
      ? charsThatFit({ x: shape.x, font: shape.font, align: shape.align }, contentSize[0])
      : null;
  const shownText = typeof textEntry?.values?.text === "string" ? textEntry.values.text : null;

  // The phone's peek: a field picker and the stepper.
  const steppable = fields.filter((field) => field.kind === "num");
  const [picked, setPicked] = useState<string | null>(steppable[0]?.name ?? null);
  const pickedField = steppable.find((field) => field.name === picked) ?? steppable[0];
  if (touch && !expanded) {
    const value = pickedField ? record[pickedField.name] : undefined;
    const bound = isExpression(value);
    const step = (by: number) => {
      if (!pickedField || typeof value !== "number") return;
      set(pickedField.name, value + by, { key: `step:${index}:${pickedField.name}`, burstMs: STEP_BURST_MS });
    };
    return (
      <Stack gap="2" data-slot="canvas-shape-peek">
        <Flex align="center" justify="between" gap="2">
          <Box className="min-w-0 truncate">{title}</Box>
          <Button
            size="sm"
            variant="ghost"
            className="min-h-11 shrink-0 gap-1"
            aria-expanded={false}
            onClick={() => onExpandedChange?.(true)}
          >
            {t("moreFields")}
            <ChevronUp aria-hidden="true" />
          </Button>
        </Flex>
        {steppable.length > 0 && pickedField && (
          <>
            <ToggleGroup
              aria-label={t("fieldPicker")}
              value={[pickedField.name]}
              onValueChange={(values) => values[0] && setPicked(values[0])}
              className="flex-nowrap overflow-x-auto"
              data-slot="canvas-field-picker"
            >
              {steppable.map((field) => (
                <Toggle
                  key={field.name}
                  value={field.name}
                  size="sm"
                  variant="outline"
                  className="min-h-11 shrink-0 font-mono text-xs"
                >
                  {t("pickerChip", {
                    field: label(field.name),
                    value: isExpression(record[field.name]) ? "ƒ" : fieldText(record[field.name]),
                  })}
                </Toggle>
              ))}
            </ToggleGroup>
            <Flex align="center" gap="2" data-slot="canvas-stepper">
              <StepButton
                label={t("stepDown", { field: label(pickedField.name) })}
                disabled={bound}
                onStep={() => step(-1)}
              >
                <Minus aria-hidden="true" />
              </StepButton>
              <Text className="min-w-0 flex-1 truncate text-center font-mono text-sm" data-slot="canvas-stepper-value">
                {bound
                  ? `${value} ${t("boundNow", { value: String(resolvedValue(geometry, pickedField.name) ?? "–") })}`
                  : fieldText(value)}
              </Text>
              <BindButton
                size="touch"
                label={t("bind", { field: label(pickedField.name) })}
                onPick={(expression) => set(pickedField.name, expression)}
              />
              <StepButton
                label={t("stepUp", { field: label(pickedField.name) })}
                disabled={bound}
                onStep={() => step(1)}
              >
                <Plus aria-hidden="true" />
              </StepButton>
            </Flex>
          </>
        )}
      </Stack>
    );
  }

  return (
    <Stack ref={rootRef} gap="3" data-slot="canvas-shape-inspector" data-index={index}>
      {(title || touch) && (
        <Flex align="center" justify="between" gap="2">
          <Box className="min-w-0 truncate">{title}</Box>
          {touch && (
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11 shrink-0 gap-1"
              aria-expanded
              onClick={() => onExpandedChange?.(false)}
            >
              {t("lessFields")}
              <ChevronDown aria-hidden="true" />
            </Button>
          )}
        </Flex>
      )}
      {shape.type === "text" && shownText !== null && isExpression(shape.text) && (
        <Text size="xs" tone="muted" data-slot="canvas-text-now">
          {t("showsNow", { text: shownText })}
        </Text>
      )}
      {textEntry?.clipped && (
        <Text size="xs" tone="warning" data-slot="canvas-text-clipped">
          {t("clipped")}
        </Text>
      )}
      <Grid cols="2" gap="2">
        {fields
          .filter((field) => field.name !== "font")
          .map((field) =>
            field.name === "text" ? (
              <Box
                key={field.name}
                className="col-span-2"
                data-field={field.name}
                // B: leaving the field (for anything but its picker) commits the text being typed.
                onBlur={(e) => {
                  if (!textEditing || textPickerOpen.current) return;
                  const to = e.relatedTarget as HTMLElement | null;
                  if (to && (e.currentTarget.contains(to) || to.closest('[data-slot="canvas-bind-picker"]'))) return;
                  if (document.querySelector('[data-slot="canvas-bind-picker"]')) return;
                  // To another control (X, Colour, Font, Align, a Tab): it keeps focus (FABLE-2711 must-fix 5).
                  onTextCommit?.(!to);
                }}
              >
                {fieldInput(field)}
                {fitCount !== null && (
                  <Text size="xs" tone="muted" data-slot="canvas-text-fit" className="mt-1">
                    {t("fitChars", { count: fitCount })}
                  </Text>
                )}
              </Box>
            ) : (
              <Box key={field.name} className="min-w-0" data-field={field.name}>
                {fieldInput(field)}
              </Box>
            ),
          )}
      </Grid>
      {shape.type === "text" && (
        <Grid cols="2" gap="2">
          <Stack gap="1">
            <Text size="xs">{label("font")}</Text>
            <ToggleGroup
              aria-label={label("font")}
              value={[shape.font ?? "5x7"]}
              onValueChange={(values) => values[0] && set("font", values[0] === "5x7" ? undefined : values[0])}
            >
              {(["5x7", "3x5"] as const).map((font) => (
                <Toggle key={font} value={font} size="sm" variant="outline" className="pointer-coarse:min-h-11">
                  {font.replace("x", "×")}
                </Toggle>
              ))}
            </ToggleGroup>
          </Stack>
          <Stack gap="1">
            <Text size="xs">{label("align")}</Text>
            <ToggleGroup
              aria-label={label("align")}
              data-slot="canvas-align"
              value={[shape.align ?? "left"]}
              onValueChange={(values) => values[0] && set("align", values[0] === "left" ? undefined : values[0])}
            >
              {(["left", "center", "right"] as const).map((align) => (
                <Toggle key={align} value={align} size="sm" variant="outline" className="pointer-coarse:min-h-11">
                  {t(`align.${align}`)}
                </Toggle>
              ))}
            </ToggleGroup>
          </Stack>
        </Grid>
      )}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button size="sm" variant="ghost" className="w-fit gap-1 px-1 pointer-coarse:min-h-11">
            <ChevronDown aria-hidden="true" />
            {t("advanced")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Grid cols="1" gap="2" className="pt-2">
            {(["if", "foreach", "as"] as const).map((name) => (
              <ShapeField
                key={name}
                name={name}
                kind="text"
                label={
                  name === "if"
                    ? tEditor("conditionLabel")
                    : name === "foreach"
                      ? tEditor("foreachLabel")
                      : tEditor("asLabel")
                }
                flagged={fieldProblems?.get(`${index}.${name}`)}
                value={fieldText(record[name])}
                onChange={(raw) =>
                  set(name, raw.trim() === "" ? undefined : raw === "true" ? true : raw === "false" ? false : raw)
                }
                addon={
                  name === "as" ? undefined : (
                    <BindButton label={t("bind", { field: name })} onPick={(expression) => set(name, expression)} />
                  )
                }
              />
            ))}
          </Grid>
        </CollapsibleContent>
      </Collapsible>
    </Stack>
  );
}

/** − or +: a press steps once; holding it repeats, as one undo step (the host keys the burst). */
function StepButton({
  label,
  disabled,
  onStep,
  children,
}: {
  label: string;
  disabled?: boolean;
  onStep: () => void;
  children: ReactNode;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  // A hold repeats with the latest step, which reads the value as it is now
  // (a step made from the press's render wrote the same number each time).
  const latest = useRef(onStep);
  useEffect(() => {
    latest.current = onStep;
  });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className="size-11 shrink-0"
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        // A hold already stepped; its click doesn't step again.
        if (held.current) {
          held.current = false;
          return;
        }
        onStep();
      }}
      onPointerDown={() => {
        stop();
        const repeat = () => {
          held.current = true;
          latest.current();
          timer.current = setTimeout(repeat, 90);
        };
        timer.current = setTimeout(repeat, 450);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    >
      {children}
    </Button>
  );
}
