"use client";

import { Input, Label, Skeleton, Stack, Text } from "@fiestaboard/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Tag } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { toast } from "sonner";

import { SettingsPanel } from "@/components/settings/settings-panel";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import { api } from "@/lib/api";
import { HUB_NAME_MAX_LENGTH } from "@/lib/hub-identity";

export function InstanceNameCard() {
  const t = useTranslations("profile");
  const tc = useTranslations("common");
  const countId = useId();
  const queryClient = useQueryClient();

  const [instanceName, setInstanceName] = useState("");

  const { data: allSettings, isLoading } = useQuery({
    queryKey: ["all-settings"],
    queryFn: api.getAllSettings,
  });

  // Mirror the server value into the input during render rather than from an
  // effect, so the field is populated in the first commit instead of the
  // second (react-hooks/set-state-in-effect, issue #1568).
  const general = allSettings?.general;
  if (useDepsChanged([general]) && general) {
    setInstanceName(general.instance_name ?? "");
  }

  const updateGeneralMutation = useMutation({
    mutationFn: api.updateGeneralConfig,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["all-settings"] }),
    onError: (error: Error) => toast.error(error.message),
  });

  const handleBlur = useCallback(() => {
    const current = allSettings?.general?.instance_name ?? "";
    if (instanceName !== current) {
      updateGeneralMutation.mutate({ instance_name: instanceName });
    }
  }, [instanceName, allSettings?.general?.instance_name, updateGeneralMutation]);

  return (
    <SettingsPanel
      id="general"
      icon={<Tag />}
      title={t("instanceNameTitle")}
      description={t("instanceNameDescription")}
      {...anchorProps("settings.general")}
    >
      {isLoading ? (
        <Skeleton className="h-10 w-full max-w-sm" />
      ) : (
        <Stack gap="2" className="max-w-sm">
          <Label htmlFor="instance-name">{t("instanceNameTitle")}</Label>
          <Input
            id="instance-name"
            value={instanceName}
            onChange={(e) => setInstanceName(e.target.value)}
            onBlur={handleBlur}
            placeholder={t("instanceNamePlaceholder")}
            maxLength={HUB_NAME_MAX_LENGTH}
            aria-describedby={countId}
          />
          <Text id={countId} size="xs" tone="muted">
            {tc("characterCount", { count: instanceName.length, max: HUB_NAME_MAX_LENGTH })}
          </Text>
        </Stack>
      )}
    </SettingsPanel>
  );
}
