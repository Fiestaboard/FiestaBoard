/**
 * The variable picker's rows (FABLE-WALK-3 X-8, 07c 437:60609): one row per
 * plain variable, read as a human label, the id in mono and a sample value.
 *
 * Everything here comes from what `/v1/variables` and the plugin manifests
 * serve. A manifest variable has a description, not a label, so the label is
 * the description without its bracketed format ("Current time (HH:MM)" →
 * "Current time"); with no description the id is humanised. The sample is the
 * live value the API previews, else the manifest's example. Nothing invented.
 *
 * Array variables (`stops.0.name`, …) keep their own sections in the picker:
 * their items exist only once a plugin is configured.
 */
import type { PluginManifest, TemplateVariables } from "@/lib/api";

export interface VariableRow {
  /** `plugin.field`, as the template spells it between the braces. */
  id: string;
  /** What insertion writes: `{{plugin.field}}`. */
  value: string;
  label: string;
  sample?: string;
  description?: string;
}

export interface VariableRowGroup {
  plugin: string;
  /** The plugin's display name (manifest), else its humanised id. */
  name: string;
  rows: VariableRow[];
}

/** `time_12h` → `Time 12h`; `n_judah.next` → `N judah next`. */
export function humaniseVariableId(id: string): string {
  const words = id.replace(/[._-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The manifest description without its bracketed format, else the humanised id. */
export function variableLabel(field: string, description?: string): string {
  const label = description?.replace(/\s*\([^)]*\)/g, "").trim();
  return label || humaniseVariableId(field);
}

/** Fields under a declared array belong to the array sections, not the rows. */
export function isArrayVariable(field: string, arrayNames: readonly string[]): boolean {
  return field.includes(".*.") || arrayNames.some((name) => field === name || field.startsWith(`${name}.`));
}

export function buildVariableGroups(
  templateVars: TemplateVariables | undefined,
  manifests: Record<string, PluginManifest | undefined>,
): VariableRowGroup[] {
  if (!templateVars?.variables) return [];
  return Object.entries(templateVars.variables).map(([plugin, fields]) => {
    const manifest = manifests[plugin];
    const arrayNames = Object.keys(manifest?.variables?.arrays ?? {});
    const metadata = templateVars.variable_metadata?.[plugin] ?? {};
    // Rows follow the plugin's declared groups (Time, then Date …), ungrouped last.
    const groupOrder = Object.keys(templateVars.variable_groups?.[plugin] ?? {});
    const rank = (field: string) => {
      const index = groupOrder.indexOf(metadata[field]?.group ?? "");
      return index === -1 ? groupOrder.length : index;
    };
    // The catalog types fields as an array; a malformed entry lists nothing.
    const rows = (Array.isArray(fields) ? fields : [])
      .filter((field) => !isArrayVariable(field, arrayNames))
      .map((field, index) => ({ field, index }))
      .sort((a, b) => rank(a.field) - rank(b.field) || a.index - b.index)
      .map(({ field }): VariableRow => {
        const meta = metadata[field];
        return {
          id: `${plugin}.${field}`,
          value: `{{${plugin}.${field}}}`,
          label: variableLabel(field, meta?.description),
          sample: meta?.preview || meta?.example || undefined,
          description: meta?.description || undefined,
        };
      });
    return { plugin, name: manifest?.name || humaniseVariableId(plugin), rows };
  });
}

/**
 * How well a row matches, best first (FABLE-2681 M3):
 * 0 the field is the query (`time` → `date_time.time`);
 * 1 the field starts with it (`ti` → `time_12h`);
 * 2 the label starts with it;
 * 3 another id segment or label word starts with it;
 * 4 it is only inside a word ("ti" in "condition");
 * null: no match.
 */
function matchRank(row: VariableRow, q: string): number | null {
  const label = row.label.toLowerCase();
  const id = row.id.toLowerCase();
  if (!label.includes(q) && !id.includes(q)) return null;
  const field = id.slice(id.indexOf(".") + 1);
  if (field === q) return 0;
  if (field.startsWith(q)) return 1;
  if (label.startsWith(q)) return 2;
  const words = [...label.split(/[\s·,/()-]+/), ...id.split(/[._-]+/)];
  return words.some((word) => word.startsWith(q)) ? 3 : 4;
}

type Ranked = { row: VariableRow; rank: number; group: number; index: number };

function ranked(groups: VariableRowGroup[], q: string): Ranked[] {
  return groups.flatMap((group, g) =>
    group.rows.flatMap((row, index) => {
      const rank = matchRank(row, q);
      return rank === null ? [] : [{ row, rank, group: g, index }];
    }),
  );
}

const byRank = (a: Ranked, b: Ranked) => a.rank - b.rank || a.group - b.group || a.index - b.index;

/**
 * Rows whose label or id contains the query, case-insensitively; empty groups
 * drop. Groups are ordered by their best match and rows by theirs, so the
 * highlighted first row is the likely one.
 */
export function filterVariableGroups(groups: VariableRowGroup[], query: string): VariableRowGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups.filter((group) => group.rows.length > 0);
  const matches = ranked(groups, q);
  return groups
    .map((group, g) => {
      const own = matches.filter((m) => m.group === g).sort(byRank);
      return { group: { ...group, rows: own.map((m) => m.row) }, best: own[0]?.rank ?? Infinity, g };
    })
    .filter((entry) => entry.group.rows.length > 0)
    .sort((a, b) => a.best - b.best || a.g - b.g)
    .map((entry) => entry.group);
}

/** The matching rows as one list in rank order: the inline `{{` list has no groups. */
export function rankVariableRows(groups: VariableRowGroup[], query: string): VariableRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups.flatMap((group) => group.rows);
  return ranked(groups, q)
    .sort(byRank)
    .map((m) => m.row);
}

/**
 * Colour tiles (`{{red}}`) and spacing (`{{fill_space}}`) as rows, for the
 * inline `{{` list: typing `{{red` means the red tile (FABLE-2681 S7). Only
 * what the catalog serves.
 */
export function buildMarkupGroups(
  templateVars: TemplateVariables | undefined,
  names: { colors: string; spacing: string; colorName: (color: string) => string },
): VariableRowGroup[] {
  const colors = Object.keys(templateVars?.colors ?? {}).map((color): VariableRow => ({
    id: color,
    value: `{{${color}}}`,
    label: names.colorName(color),
  }));
  const spacing = Object.entries(templateVars?.formatting ?? {}).map(([key, entry]): VariableRow => ({
    id: key,
    value: entry.syntax,
    label: humaniseVariableId(key),
    description: entry.description || undefined,
  }));
  return [
    { plugin: "__colors", name: names.colors, rows: colors },
    { plugin: "__spacing", name: names.spacing, rows: spacing },
  ].filter((group) => group.rows.length > 0);
}
