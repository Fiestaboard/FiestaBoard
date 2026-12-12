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
 * How well a row matches: 0 when a word of its label or a segment of its id
 * starts with the query ("ti" → "Time"), 1 when the query is only inside a word
 * ("ti" in "condition"), null when it does not match.
 */
function matchRank(row: VariableRow, q: string): 0 | 1 | null {
  const label = row.label.toLowerCase();
  const id = row.id.toLowerCase();
  if (!label.includes(q) && !id.includes(q)) return null;
  const words = [...label.split(/[\s·,/()-]+/), ...id.split(/[._-]+/)];
  return words.some((word) => word.startsWith(q)) ? 0 : 1;
}

/**
 * Rows whose label or id contains the query, case-insensitively; empty groups
 * drop. Rows that start a word with the query come first, in each group and
 * across groups, so the highlighted first match is the likely one.
 */
export function filterVariableGroups(groups: VariableRowGroup[], query: string): VariableRowGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups.filter((group) => group.rows.length > 0);
  return groups
    .map((group) => {
      const ranked = group.rows
        .map((row, index) => ({ row, index, rank: matchRank(row, q) }))
        .filter((entry): entry is { row: VariableRow; index: number; rank: 0 | 1 } => entry.rank !== null)
        .sort((a, b) => a.rank - b.rank || a.index - b.index);
      return { group: { ...group, rows: ranked.map((entry) => entry.row) }, best: ranked[0]?.rank ?? 2 };
    })
    .filter((entry) => entry.group.rows.length > 0)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => a.best - b.best || a.index - b.index)
    .map((entry) => entry.group);
}
