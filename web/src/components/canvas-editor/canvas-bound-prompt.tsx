"use client";

// The Unbind prompt (canvas stage spec "Bound values", M5; Figma 3.15 desktop,
// 4.18 phone): a drag (or an arrow key) that would change a value a formula
// gives asks first. "Unbind and set to N" writes the number, one undo step;
// "Keep the formula" leaves the shape as it was. On desktop it is an
// alertdialog beside the shape that takes focus; on the phone it takes the
// sheet's place with two full-width 44 px buttons.

import { Box, Button, cn, Stack, Text } from "@fiestaboard/ui";
import { useEffect, useId, useRef } from "react";

import { useTranslations } from "@/i18n/translations";
import type { CanvasShape } from "@/lib/api";

/** A drag or key that wants to change a bound value. */
export interface BoundPrompt {
  canvasId: string;
  index: number;
  /** The bound fields the change writes, and the shape with them set (what Unbind and set commits). */
  fields: string[];
  next: CanvasShape;
  /** Each bound field's formula and its value today. */
  formulas: Record<string, { expression: string; now: number | null }>;
  /** The canvases the prompt was asked about: any change since makes it stale. */
  base?: unknown;
}

/**
 * Whether *prompt* still applies: nothing changed the canvases since it was asked,
 * and its shape is still the selected one. A stale prompt must not write
 * `next` at `index`, which may be another shape by now (FABLE-2708 must-fix 2).
 */
export function promptApplies(
  prompt: BoundPrompt,
  canvases: unknown,
  selection: { activeId: string | null; shapeIndex?: number | null },
): boolean {
  return (
    canvases === prompt.base &&
    selection.activeId === prompt.canvasId &&
    (selection.shapeIndex ?? null) === prompt.index
  );
}

export function CanvasBoundPrompt({
  prompt,
  fieldLabel,
  onUnbind,
  onKeep,
  touch = false,
  className,
}: {
  prompt: BoundPrompt;
  fieldLabel: (field: string) => string;
  onUnbind: () => void;
  onKeep: () => void;
  touch?: boolean;
  className?: string;
}) {
  const t = useTranslations("canvasShapes");
  const titleId = useId();
  const bodyId = useId();
  const unbindRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    unbindRef.current?.focus({ preventScroll: true });
  }, []);
  const field = prompt.fields[0];
  const formula = prompt.formulas[field];
  const label = fieldLabel(field);
  const value = (prompt.next as unknown as Record<string, unknown>)[field];
  return (
    <Box
      role="alertdialog"
      aria-modal={touch ? true : undefined}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      data-slot="canvas-bound-prompt"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onKeep();
      }}
      className={cn(
        "rounded-lg border bg-background p-3 shadow-lg",
        touch ? "w-full rounded-none border-0 shadow-none" : "w-72",
        className,
      )}
    >
      <Stack gap="2">
        <Text id={titleId} size="sm" weight="medium">
          {t("promptTitle", { field: label })}
        </Text>
        <Text id={bodyId} size="xs" tone="muted">
          {t("promptBody", {
            formula: formula?.expression ?? "",
            value: formula?.now ?? "–",
            field: label.toLowerCase(),
          })}
        </Text>
        {/* Stacked, full width: side by side they ran past the 288 px dialog. */}
        <Stack gap="1.5">
          <Button
            ref={unbindRef}
            size="sm"
            className={cn("w-full pointer-coarse:min-h-11", touch && "min-h-11")}
            onClick={onUnbind}
            data-slot="canvas-bound-unbind"
          >
            {t("promptUnbind", { value: String(value ?? "") })}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={cn("w-full pointer-coarse:min-h-11", touch && "min-h-11")}
            onClick={onKeep}
            data-slot="canvas-bound-keep"
          >
            {t("promptKeep")}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
