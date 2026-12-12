"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import type { PluginManifest } from "@/lib/api";
import { api } from "@/lib/api";

import { buildVariableGroups } from "./variable-rows";

/**
 * The template variable catalog and each enabled plugin's manifest, under the
 * query keys the rest of the editor already uses, so the toolbar picker, the
 * starter picker and the inline `{{` list share one fetch.
 */
export function useVariableCatalog() {
  const { data: templateVars, isLoading: isLoadingVars } = useQuery({
    queryKey: ["template-variables"],
    queryFn: api.getTemplateVariables,
  });
  const plugins = useMemo(() => Object.keys(templateVars?.variables ?? {}), [templateVars]);
  // `combine` keeps the map's identity until a manifest actually changes.
  const { manifests, isLoadingManifests } = useQueries({
    queries: plugins.map((pluginId) => ({
      queryKey: ["plugin-manifest", pluginId],
      queryFn: () => api.getPluginManifest(pluginId),
      enabled: !!pluginId,
      retry: 1,
    })),
    combine: (results) => {
      const map: Record<string, PluginManifest | undefined> = {};
      results.forEach((result, index) => {
        if (result.data) map[plugins[index]] = result.data;
      });
      return { manifests: map, isLoadingManifests: results.some((result) => result.isLoading) };
    },
  });
  const groups = useMemo(() => buildVariableGroups(templateVars, manifests), [templateVars, manifests]);
  return { templateVars, manifests, groups, isLoadingVars, isLoadingManifests };
}
