/**
 * React NodeView for Variable nodes.
 *
 * Displays {{plugin.field|filter}} as the kit FormulaAtom (kind "variable",
 * Figma 111:30911 "Atom · weather.temperature"): the source as written, a `{}`
 * glyph, and, in the page editor, the value the preview sees ("= 62"). The
 * value is the variable's own; display filters (`|pad:3`) stay in the source.
 */
import { FormulaAtom, Text, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@fiestaboard/ui";
import type { ReactNodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import React from "react";

import { atomValueText } from "@/components/formula-ide/atom-text";
import { useFormulaIdeBridge } from "@/components/formula-ide/formula-ide-context";
import { useTranslations } from "@/i18n/translations";
import { cn } from "@/lib/utils";

import { useChipsShow } from "../chips-show";
import { caretBeforeChip } from "./chip-click";
import { ChipValue, MISSING_VALUE, NAME_ATOM_BESIDE_VALUE, TOUCHED_OUTLINE } from "./ChipValue";

/** Attributes VariableNode declares (see extensions/variable-node.ts). */
interface VariableAttrs {
  pluginId: string;
  field: string;
  filters: Array<{ name: string; arg?: string }>;
  /** Never set by the editor or serialized (defaults to 10), so not shown. */
  maxLength?: number;
}

export function VariableNodeView({ node, editor, getPos }: ReactNodeViewProps) {
  const t = useTranslations("templateEditor");
  const tIde = useTranslations("formulaIde");
  const { pluginId, field, filters } = node.attrs as VariableAttrs;
  const path = `${pluginId}.${field}`;
  const filterText = (filters ?? []).map((filter) => `${filter.name}${filter.arg ? `:${filter.arg}` : ""}`);
  const source = [path, ...filterText].join("|");
  const hint = useFormulaIdeBridge()?.variableHint?.(path);
  // Z-2: Values (default) draws the value at tile width off the caret's line;
  // Names draws the name everywhere, with no value box.
  const show = useChipsShow();
  // F6-1: a blank value in Missing data (the probe's `???`) is drawn as the
  // board prints it, three red tiles, never as a red name box.
  const blank = hint?.value.kind === "error" && hint.value.tag === MISSING_VALUE;
  const valueText = blank
    ? MISSING_VALUE
    : hint?.value.kind === "value" && hint.value.text !== '""' && hint.state !== "error"
      ? hint.value.text
      : null;
  const drawValue = show === "values" && valueText !== null;

  return (
    <NodeViewWrapper
      as="span"
      data-drag-handle
      style={{
        display: "inline-flex",
        verticalAlign: "baseline",
        whiteSpace: "nowrap",
        // F6-1: no chip is taller than its row, in Values, Names or Missing.
        maxHeight: "1lh",
      }}
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            {/* eslint-disable-next-line react/forbid-elements -- inline wrapper around the chip's two drawings inside TipTap contentEditable */}
            <span
              // F6-1: a click puts the caret before the chip.
              onClick={(e) => caretBeforeChip(editor, getPos, e)}
              className={cn("inline-flex cursor-grab active:cursor-grabbing", !drawValue && "mr-0.5")}
            >
              {drawValue && <ChipValue kind="variable" text={valueText} testId="variable-value-chip" />}
              {/* The template editor surface is uppercase; a chip shows its source as written (BB-FP-10). */}
              {/* eslint-disable-next-line react/forbid-elements -- inline wrapper around the noninteractive kit FormulaAtom inside TipTap contentEditable */}
              <span
                data-testid="variable-atom-chip"
                className={cn(
                  "inline-flex normal-case",
                  drawValue ? NAME_ATOM_BESIDE_VALUE : cn("rounded-sm outline-tag-variable", TOUCHED_OUTLINE),
                )}
              >
                <FormulaAtom
                  kind="variable"
                  source={source}
                  // Outside the page editor nothing renders a value; the kit then draws no value segment.
                  value={hint && show === "values" ? atomValueText(hint.value, tIde) : undefined}
                  state={hint?.state ?? "ok"}
                />
              </span>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <Text size="xs" className="font-mono">
              {`{{${source}}}`}
            </Text>
            {filterText.map((filter) => (
              <Text key={filter} size="xs" tone="muted">
                {t("variableFilterTooltip", { filter })}
              </Text>
            ))}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </NodeViewWrapper>
  );
}
