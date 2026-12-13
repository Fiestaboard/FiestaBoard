/**
 * Variable Picker Content - Extensible variable list for toolbar dropdown
 * Automatically detects and renders nested arrays from plugin manifests.
 * Supports rich metadata (descriptions, previews, groups) when available.
 */
"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Badge,
  Box,
  Code,
  Flex,
  Input,
  ScrollArea,
  Skeleton,
  Stack,
  Text,
  TextLink,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { icons as lucideIcons, Search } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router";

import { useTranslations } from "@/i18n/translations";
import type { PluginManifest } from "@/lib/api";
import { api } from "@/lib/api";
import { itemFieldMeta, itemFieldNames } from "@/lib/plugin-variables";
import { cn } from "@/lib/utils";

import { useVariableCatalog } from "./use-variable-catalog";
import { filterVariableGroups } from "./variable-rows";
import { flattenVariableRows, VariableKeyHints, variableOptionId, VariableRowList } from "./VariableRowList";

interface VariablePickerContentProps {
  onInsert: (variable: string) => void;
  /** The whole picker's max height (search, list and key hints); the list scrolls inside it. */
  maxHeight?: string;
  autoFocusSearch?: boolean;
  /** Extra classes applied to the root div — use to override min-width in constrained layouts */
  className?: string;
}

/**
 * Plugin display payloads arrive as untyped JSON, so array-valued fields have
 * to be narrowed before they can be indexed or measured. Returns undefined for
 * anything that is not an array, which every caller already treats as
 * "nothing configured".
 */
function asItemArray(value: unknown): Record<string, unknown>[] | undefined {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : undefined;
}

/** Same narrowing for a sub-array, which the schema models as a keyed map. */
function asItemMap(value: unknown): Record<string, Record<string, unknown>> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Record<string, unknown>>)
    : undefined;
}

/**
 * Current value of an array item field, formatted for the pill preview.
 * Only scalars are shown; nested objects/arrays and empty values get no preview.
 */
export function formatItemPreview(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

function resolveIcon(iconName: string | undefined): LucideIcon | null {
  if (!iconName) return null;
  const pascalName = iconName
    .split(/[-_]/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join("");
  return (lucideIcons as Record<string, LucideIcon>)[pascalName] ?? null;
}

function VariablePill({
  label,
  description,
  preview,
  onInsert,
}: {
  label: string;
  value: string;
  description?: string;
  preview?: string;
  onInsert: () => void;
}) {
  const pill = (
    <Badge variant="variable" asChild className="px-2.5 py-1 cursor-pointer hover:bg-tag-variable/25">
      <button type="button" onClick={onInsert}>
        {label}
        {preview && (
          <Text as="span" tone="muted" weight="normal" className="ml-1.5 text-[10px] opacity-70">
            {preview.length > 12 ? preview.slice(0, 12) + "…" : preview}
          </Text>
        )}
      </button>
    </Badge>
  );

  if (description) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{pill}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-[220px] text-xs">
          {description}
        </TooltipContent>
      </Tooltip>
    );
  }

  return pill;
}

function hasNestedArrays(manifest: PluginManifest | undefined): boolean {
  if (!manifest?.variables?.arrays) return false;
  return Object.keys(manifest.variables.arrays).length > 0;
}

function getArrayNames(manifest: PluginManifest | undefined): string[] {
  if (!manifest?.variables?.arrays) return [];
  return Object.keys(manifest.variables.arrays);
}

function matchesSearch(text: string, searchQuery: string): boolean {
  if (!searchQuery.trim()) return true;
  return text.toLowerCase().includes(searchQuery.toLowerCase());
}

function renderSubArraySection(
  pluginId: string,
  parentIndex: number,
  parentArrayName: string,
  subArrayName: string,
  subArrayData: Record<string, Record<string, unknown>> | undefined,
  manifest: PluginManifest,
  onInsert: (variable: string) => void,
  searchQuery: string,
  showAll: boolean = false,
  IconComp?: LucideIcon | null,
) {
  if (!subArrayData || Object.keys(subArrayData).length === 0) return null;

  const subArraySchema = manifest.variables.arrays?.[parentArrayName]?.sub_arrays?.[subArrayName];
  if (!subArraySchema) return null;

  const itemFields = itemFieldNames(subArraySchema.item_fields);
  const keyType = subArraySchema.key_type || "index";
  const keyField = subArraySchema.key_field;
  const labelField = subArraySchema.label_field;

  const getItemLabel = (itemData: Record<string, unknown>): string => {
    const raw = (labelField && itemData[labelField]) || (keyField && itemData[keyField]) || itemData[itemFields[0]];
    return raw == null || raw === "" ? "" : String(raw);
  };

  const filteredEntries = showAll
    ? Object.entries(subArrayData)
    : Object.entries(subArrayData).filter(([key, itemData]) => {
        if (!searchQuery.trim()) return true;
        const displayKey = keyType === "dynamic" && keyField ? String(itemData[keyField] ?? key) : key;
        const displayValue = getItemLabel(itemData) || displayKey;
        return (
          matchesSearch(subArrayName, searchQuery) ||
          matchesSearch(displayKey, searchQuery) ||
          matchesSearch(displayValue, searchQuery) ||
          itemFields.some((field: string) => matchesSearch(field, searchQuery))
        );
      });

  if (filteredEntries.length === 0) return null;

  return (
    <Box>
      <Text size="xs" tone="muted" className="mb-1.5 flex items-center gap-1">
        {IconComp && <IconComp className="h-3 w-3" />}
        {subArrayName.charAt(0).toUpperCase() + subArrayName.slice(1)} ({filteredEntries.length})
      </Text>
      <Accordion type="single" collapsible className="w-full">
        {filteredEntries.map(([key, itemData]) => {
          const displayKey = keyType === "dynamic" && keyField ? String(itemData[keyField] ?? key) : key;
          const itemLabel = getItemLabel(itemData) || displayKey;
          const filteredFields = showAll
            ? itemFields
            : itemFields.filter((field: string) => !searchQuery.trim() || matchesSearch(field, searchQuery));

          if (filteredFields.length === 0) return null;

          return (
            <AccordionItem
              key={key}
              value={`${parentArrayName}-${parentIndex}-${subArrayName}-${key}`}
              className="border-b-0"
            >
              <AccordionTrigger className="py-1.5 hover:no-underline text-xs">
                <Flex align="center" gap="2">
                  {keyType === "dynamic" && (
                    <Badge variant="outline" className="text-[10px] font-mono px-1.5">
                      {displayKey}
                    </Badge>
                  )}
                  <Text as="span" size="xs" className="text-left">
                    {itemLabel}
                  </Text>
                </Flex>
              </AccordionTrigger>
              <AccordionContent>
                <Stack gap="2" className="pt-2 pl-2">
                  <Flex wrap gap="1.5">
                    {filteredFields.map((field: string) => {
                      const varValue = `{{${pluginId}.${parentArrayName}.${parentIndex}.${subArrayName}.${key}.${field}}}`;
                      return (
                        <VariablePill
                          key={field}
                          label={field}
                          value={varValue}
                          description={itemFieldMeta(subArraySchema.item_fields, field)?.description}
                          preview={formatItemPreview(itemData[field])}
                          onInsert={() => onInsert(varValue)}
                        />
                      );
                    })}
                  </Flex>
                  <Box className="text-xs text-muted-foreground bg-muted/50 p-2 rounded">
                    <Code className="text-xs bg-transparent px-0">
                      {parentArrayName}.{parentIndex}.{subArrayName}.{key}.*
                    </Code>
                  </Box>
                </Stack>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </Box>
  );
}

function renderArraySection(
  pluginId: string,
  arrayName: string,
  arrayData: Record<string, unknown>[] | undefined,
  manifest: PluginManifest,
  onInsert: (variable: string) => void,
  searchQuery: string,
  showAll: boolean = false,
  IconComp?: LucideIcon | null,
  t?: ReturnType<typeof useTranslations>,
) {
  if (!arrayData || arrayData.length === 0) {
    return (
      <Box className="p-3 bg-muted/30 rounded-lg text-xs text-muted-foreground">
        <Text size="xs" tone="muted" className="mb-2">
          {t ? t("configureHint", { arrayName }) : `Configure ${arrayName} in Settings to see indexed variables here.`}
        </Text>
        <Text tone="muted" className="font-mono text-[10px]">
          {t ? t("configureExample") : "Example:"}{" "}
          <Code className="bg-background px-1 text-[10px]">{arrayName}.0.*</Code>
        </Text>
      </Box>
    );
  }

  const arraySchema = manifest.variables.arrays?.[arrayName];
  if (!arraySchema) return null;

  const labelField = arraySchema.label_field || "name";
  const itemFields = itemFieldNames(arraySchema.item_fields);
  const subArrays = arraySchema.sub_arrays || {};

  const filteredArrayData = showAll
    ? arrayData.map((item, index) => ({ item, index }))
    : arrayData
        .map((item, index) => ({ item, index }))
        .filter(({ item, index }) => {
          if (!searchQuery.trim()) return true;
          const itemLabel = String(item[labelField] || item.name || `Item ${index}`);
          return (
            matchesSearch(arrayName, searchQuery) ||
            matchesSearch(itemLabel, searchQuery) ||
            itemFields.some((field: string) => matchesSearch(field, searchQuery)) ||
            Object.keys(subArrays).some((subArrayName) => {
              const subArrayData = item[subArrayName] as Record<string, unknown> | undefined;
              if (!subArrayData) return false;
              return (
                matchesSearch(subArrayName, searchQuery) ||
                Object.keys(subArrayData).some((key) => matchesSearch(key, searchQuery))
              );
            })
          );
        });

  if (filteredArrayData.length === 0) {
    return (
      <Box className="p-3 bg-muted/30 rounded-lg text-xs text-muted-foreground">
        <Text size="xs" tone="muted">
          {t ? t("noMatchingVariables") : "No matching variables found."}
        </Text>
      </Box>
    );
  }

  return (
    // No nested ScrollArea here: the picker's own list already scrolls. A
    // max-height ScrollArea inside it clipped expanded items without
    // scrolling them (#2209).
    <Box className="pr-1">
      <Accordion type="single" collapsible className="w-full">
        {filteredArrayData.map(({ item, index }) => {
          const itemLabel = String(item[labelField] || item.name || `Item ${index}`);

          const filteredItemFields = showAll
            ? itemFields.filter((field: string) => !field.includes("."))
            : itemFields
                .filter((field: string) => !field.includes("."))
                .filter((field: string) => !searchQuery.trim() || matchesSearch(field, searchQuery));

          const filteredSubArrays = Object.entries(subArrays).filter(([subArrayName]) => {
            const subArrayData = item[subArrayName];
            if (!subArrayData) return false;
            if (showAll || !searchQuery.trim()) return true;
            return (
              matchesSearch(subArrayName, searchQuery) ||
              Object.keys(subArrayData).some((key) => matchesSearch(key, searchQuery))
            );
          });

          const hasMatchingContent = filteredItemFields.length > 0 || filteredSubArrays.length > 0;
          if (!hasMatchingContent) return null;

          return (
            <AccordionItem key={index} value={`${arrayName}-${index}`} className="border-b-0">
              <AccordionTrigger className="py-2 hover:no-underline">
                <Flex align="center" gap="2" className="text-xs">
                  {IconComp && <IconComp className="h-3 w-3" />}
                  <Box className="text-left">
                    <Text size="xs" weight="medium">
                      {itemLabel}
                    </Text>
                    <Text size="xs" tone="muted">
                      {t ? t("indexLabel", { index }) : `Index: ${index}`}
                    </Text>
                  </Box>
                </Flex>
              </AccordionTrigger>
              <AccordionContent>
                <Stack gap="3" className="pt-2 pl-2">
                  {filteredItemFields.length > 0 && (
                    <Box>
                      <Text size="xs" tone="muted" className="mb-1.5">
                        {t ? t("itemInfo") : "Item Info"}
                      </Text>
                      <Flex wrap gap="1.5">
                        {filteredItemFields.map((field: string) => {
                          const varValue = `{{${pluginId}.${arrayName}.${index}.${field}}}`;
                          return (
                            <VariablePill
                              key={field}
                              label={field}
                              value={varValue}
                              description={itemFieldMeta(arraySchema.item_fields, field)?.description}
                              preview={formatItemPreview(item[field])}
                              onInsert={() => onInsert(varValue)}
                            />
                          );
                        })}
                      </Flex>
                    </Box>
                  )}

                  {filteredSubArrays.map(([subArrayName]) => {
                    const subArrayData = asItemMap(item[subArrayName]);
                    if (!subArrayData) return null;
                    return (
                      <Box key={subArrayName}>
                        {renderSubArraySection(
                          pluginId,
                          index,
                          arrayName,
                          subArrayName,
                          subArrayData,
                          manifest,
                          onInsert,
                          searchQuery,
                          showAll,
                          IconComp,
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              </AccordionContent>
            </AccordionItem>
          );
        })}
      </Accordion>
    </Box>
  );
}

/** Inside the app the link navigates in-app, so an unsaved page's leave guard still asks. */
function RouterIntegrationsLink({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <TextLink
      href="/integrations"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        void navigate("/integrations");
      }}
    >
      {children}
    </TextLink>
  );
}

/** "Open Integrations" (07c 437:60758); a plain link outside a router (stories, tests). */
function IntegrationsLink({ children }: { children: React.ReactNode }) {
  return useInRouterContext() ? (
    <RouterIntegrationsLink>{children}</RouterIntegrationsLink>
  ) : (
    <TextLink href="/integrations">{children}</TextLink>
  );
}

export function VariablePickerContent({
  onInsert,
  maxHeight = "min(560px, 70vh)",
  autoFocusSearch = true,
  className,
}: VariablePickerContentProps) {
  const t = useTranslations("variablePicker");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();

  const { templateVars, manifests, groups, isLoadingVars, isLoadingManifests } = useVariableCatalog();
  const enabledPlugins = useMemo(() => Object.keys(templateVars?.variables ?? {}), [templateVars]);

  const pluginsWithArrays = useMemo(() => {
    return enabledPlugins.filter((pluginId) => hasNestedArrays(manifests[pluginId]));
  }, [enabledPlugins, manifests]);

  const { data: pluginDisplayData } = useQuery({
    queryKey: ["plugin-displays-batch", pluginsWithArrays],
    queryFn: () => api.getDisplaysRawBatch(pluginsWithArrays),
    refetchInterval: 15000,
    enabled: pluginsWithArrays.length > 0,
  });

  const pluginData = useMemo(() => {
    const data: Record<string, Record<string, unknown>> = {};
    if (pluginDisplayData?.displays) {
      pluginsWithArrays.forEach((pluginId) => {
        const display = pluginDisplayData.displays[pluginId];
        if (display?.data) {
          data[pluginId] = display.data;
        }
      });
    }
    return data;
  }, [pluginDisplayData, pluginsWithArrays]);

  const deferredPluginData = useDeferredValue(pluginData);

  // X-8: the plain variables are one keyboard list; arrays keep their sections.
  const rowGroups = useMemo(() => filterVariableGroups(groups, searchQuery), [groups, searchQuery]);
  const rows = useMemo(() => flattenVariableRows(rowGroups), [rowGroups]);
  const active = rows.length ? Math.min(activeIndex, rows.length - 1) : -1;

  if (isLoadingVars || isLoadingManifests) {
    return (
      <Box className="p-3 min-w-[300px]">
        <Skeleton className="h-4 w-full mb-2" />
        <Skeleton className="h-4 w-3/4 mb-2" />
        <Skeleton className="h-4 w-1/2" />
      </Box>
    );
  }

  if (!templateVars?.variables) {
    return (
      <Text tone="muted" className="p-3 min-w-[300px]">
        {t("noVariablesAvailable")}
      </Text>
    );
  }

  /** Array sections of one plugin that still match the query (unchanged from before X-8). */
  const arraySections = (category: string) => {
    const manifest = manifests[category];
    const arrayNames = getArrayNames(manifest);
    if (!manifest || arrayNames.length === 0) return [];
    const q = searchQuery.trim();
    const categoryMatches =
      !!q &&
      (matchesSearch(category, q) ||
        category
          .toLowerCase()
          .replace(/_/g, " ")
          .split(/\s+/)
          .some((w) => w.includes(q.toLowerCase())));
    const IconComp = resolveIcon(manifest.icon);
    return arrayNames.flatMap((arrayName) => {
      const arrayData = asItemArray(deferredPluginData[category]?.[arrayName]);
      const arraySchema = manifest.variables?.arrays?.[arrayName];
      const matches =
        !q ||
        categoryMatches ||
        matchesSearch(arrayName, q) ||
        (!!arrayData &&
          !!arraySchema &&
          arrayData.some(
            (item) =>
              matchesSearch(String(item[arraySchema.label_field || "name"] || ""), q) ||
              itemFieldNames(arraySchema.item_fields).some((f: string) => matchesSearch(f, q)),
          ));
      if (!matches) return [];
      return [
        <Stack key={`${category}-${arrayName}`} gap="1.5" className="px-2 pt-2">
          <Text size="xs" tone="muted" className="flex items-center gap-1">
            {IconComp && <IconComp className="h-3 w-3" />}
            {arrayName.charAt(0).toUpperCase() + arrayName.slice(1)}{" "}
            {arrayData ? `(${arrayData.length})` : t("noneConfigured")}
          </Text>
          {renderArraySection(category, arrayName, arrayData, manifest, onInsert, q, categoryMatches, IconComp, t)}
        </Stack>,
      ];
    });
  };
  const arrays = enabledPlugins.flatMap(arraySections);
  const nothing = rows.length === 0 && arrays.length === 0;

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (rows.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((active + step + rows.length) % rows.length);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onInsert(rows[active].value);
    }
  };

  return (
    <TooltipProvider delayDuration={300}>
      <Flex
        direction="col"
        data-testid="variable-picker"
        className={cn("w-[min(400px,calc(100vw-24px))] min-h-0", className)}
        style={{ maxHeight }}
      >
        <Box className="p-2 border-b shrink-0">
          <Box className="relative">
            <Search className="absolute left-2.5 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              autoFocus={autoFocusSearch}
              type="text"
              role="combobox"
              aria-expanded={!nothing}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? variableOptionId(listId, active) : undefined}
              placeholder={t("searchPlaceholder")}
              aria-label={t("searchPlaceholder")}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={onKeyDown}
              className="pl-8 h-9"
            />
          </Box>
        </Box>

        {nothing ? (
          <Text tone="muted" size="sm" className="px-3 py-4 text-center">
            <Text as="span">{t("noVariableMatches", { query: searchQuery.trim() })}</Text>
            {" · "}
            <IntegrationsLink>{t("openIntegrations")}</IntegrationsLink>
          </Text>
        ) : (
          // The rows are an aria-activedescendant listbox (no Tab stops), so a
          // long list would scroll with no keyboard way in: the scroll region
          // takes focus itself (axe scrollable-region-focusable, WCAG 2.1.1).
          <Box
            tabIndex={0}
            role="group"
            aria-label={t("listLabel")}
            className="min-h-0 flex-1 overflow-y-auto focus-ring"
          >
            <VariableRowList
              listId={listId}
              label={t("listLabel")}
              groups={rowGroups}
              activeIndex={active}
              onActiveIndexChange={setActiveIndex}
              onPick={(row) => onInsert(row.value)}
              className="overflow-visible"
            />
            {arrays}
          </Box>
        )}
        <VariableKeyHints escape={t("hintClose")} onlyEscape={nothing} />
      </Flex>
    </TooltipProvider>
  );
}
