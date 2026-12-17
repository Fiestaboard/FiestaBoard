"use client";

import { Box, Flex, Kbd, Text } from "@fiestaboard/ui";
import { useEffect, useRef } from "react";

import { useTranslations } from "@/i18n/translations";
import { cn } from "@/lib/utils";

import type { VariableRow, VariableRowGroup } from "./variable-rows";

/** The DOM id of the row at a flat index, for `aria-activedescendant`. */
export const variableOptionId = (listId: string, index: number) => `${listId}-option-${index}`;

/** Rows in the order the keyboard walks them. */
export const flattenVariableRows = (groups: VariableRowGroup[]): VariableRow[] => groups.flatMap((g) => g.rows);

/**
 * The picker's rows (07c 437:60609): 36 px, label · mono id · sample, the
 * highlighted row marked `Enter`. Shared by the toolbar picker and the inline
 * `{{` list, so both read the same.
 *
 * The rows never take focus: the search field (or the template) keeps it and
 * points at the highlighted row with `aria-activedescendant`, and a press on a
 * row is kept from blurring it.
 */
export function VariableRowList({
  listId,
  groups,
  activeIndex,
  onActiveIndexChange,
  onPick,
  showGroups = true,
  label,
  className,
}: {
  listId: string;
  groups: VariableRowGroup[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onPick: (row: VariableRow) => void;
  showGroups?: boolean;
  label: string;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(variableOptionId(listId, activeIndex))}`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [listId, activeIndex]);

  // Each group's first flat index, so a row knows its place in the keyboard walk.
  const starts = groups.reduce<number[]>(
    (acc, group, i) => [...acc, i === 0 ? 0 : acc[i - 1] + groups[i - 1].rows.length],
    [],
  );
  return (
    <Box ref={listRef} id={listId} role="listbox" aria-label={label} className={cn("overflow-y-auto p-1", className)}>
      {groups.map((group, groupIndex) => (
        <Box key={group.plugin} role="group" aria-label={showGroups ? group.name : undefined}>
          {showGroups && (
            <Flex
              align="center"
              justify="between"
              role="presentation"
              className="px-2 pt-2 pb-1 text-xs text-muted-foreground"
            >
              <Text as="span" size="xs" tone="muted" weight="medium">
                {group.name}
              </Text>
              <Text as="span" size="xs" tone="muted" className="tabular-nums">
                {group.rows.length}
              </Text>
            </Flex>
          )}
          {group.rows.map((row, i) => {
            const rowIndex = starts[groupIndex] + i;
            const active = rowIndex === activeIndex;
            // With both a sample and the keycap, let the label yield space to the ID.
            const showBoth = active && !!row.sample;
            return (
              <Flex
                key={row.id}
                id={variableOptionId(listId, rowIndex)}
                role="option"
                aria-selected={active}
                title={row.description}
                align="center"
                gap="2"
                data-variable={row.id}
                className={cn(
                  "h-9 min-w-0 cursor-pointer rounded-md px-2 pointer-coarse:h-11",
                  active ? "bg-accent text-accent-foreground" : "hover:bg-muted/60",
                )}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => !active && onActiveIndexChange(rowIndex)}
                onClick={() => onPick(row)}
              >
                <Text as="span" size="sm" className={cn("truncate max-w-[55%]", showBoth ? "min-w-0" : "shrink-0")}>
                  {row.label}
                </Text>
                <Text
                  as="span"
                  className={cn(
                    "flex-1 truncate font-mono text-[11px]",
                    showBoth ? "min-w-[20%]" : "min-w-0",
                    active ? "text-accent-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.id}
                </Text>
                {/* Keep the preview or example visible when this row is selected. */}
                {row.sample && (
                  <Text
                    as="span"
                    data-slot="variable-row-sample"
                    className={cn(
                      "max-w-[30%] shrink-0 truncate font-mono text-[11px]",
                      active ? "text-accent-foreground" : "text-muted-foreground",
                    )}
                  >
                    {row.sample}
                  </Text>
                )}
                {active && <Kbd className="shrink-0 pointer-coarse:hidden" keys={["Enter"]} />}
              </Flex>
            );
          })}
        </Box>
      ))}
    </Box>
  );
}

/** `↑↓ move · Enter insert · Esc close` (or `keep as text` in the inline list). */
export function VariableKeyHints({ escape, onlyEscape = false }: { escape: string; onlyEscape?: boolean }) {
  const t = useTranslations("variablePicker");
  return (
    <Flex
      align="center"
      gap="3"
      data-testid="variable-picker-hints"
      // S5: no keyboard hints where there is no keyboard.
      className="pointer-coarse:hidden shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground"
    >
      {!onlyEscape && (
        <>
          <Flex inline align="center" gap="1">
            <Kbd>↑↓</Kbd>
            {t("hintMove")}
          </Flex>
          <Flex inline align="center" gap="1">
            <Kbd keys={["Enter"]} />
            {t("hintInsert")}
          </Flex>
        </>
      )}
      <Flex inline align="center" gap="1">
        <Kbd keys={["Esc"]} />
        {escape}
      </Flex>
    </Flex>
  );
}
