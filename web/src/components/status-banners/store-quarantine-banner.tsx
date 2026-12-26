"use client";

import { StatusBanner, StatusBannerAction } from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import Link from "@/components/smart-link";
import { useTranslations } from "@/i18n/translations";
import { api } from "@/lib/api";

export const HEALTH_QUERY_KEY = ["health"] as const;

/** Store files the hub set aside at startup (`GET /health` `quarantined_stores`, #2733). */
export function useQuarantinedStores(): string[] {
  const { data } = useQuery({
    queryKey: HEALTH_QUERY_KEY,
    queryFn: () => api.getHealth(),
    staleTime: 60_000,
    retry: false,
  });
  return data?.quarantined_stores ?? [];
}

/**
 * Says that a store file could not be read when the hub started and was set
 * aside (FABLE-2745 walk, should-fix 2). Without it, a corrupt-store restart
 * lands on Home, or on the first-run wizard when the recovered snapshot
 * predates the displays, with no word about what happened.
 *
 * Persistent: it stays while the hub reports the quarantine. The one fix is
 * restoring a backup in Settings → System; `action` replaces the link where a
 * plain navigation is not the way out (the setup wizard).
 */
export function StoreQuarantineBanner({ action }: { action?: ReactNode }) {
  const t = useTranslations("statusBanners");
  const stores = useQuarantinedStores();
  if (stores.length === 0) return null;
  return (
    <StatusBanner
      data-testid="store-quarantine-banner"
      kind="init-error"
      title={t("quarantineTitle")}
      description={t("quarantineDetail", { stores: stores.join(", ") })}
      action={
        action ?? (
          <StatusBannerAction asChild>
            <Link href="/settings/system">{t("quarantineRestore")}</Link>
          </StatusBannerAction>
        )
      }
    />
  );
}
