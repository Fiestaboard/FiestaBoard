"use client";

import {
  Badge,
  Box,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Flex,
  Grid,
  Input,
  Label,
  Skeleton,
  Stack,
  Switch,
  Text,
} from "@fiestaboard/ui";
import { SecretInput } from "@fiestaboard/ui/components/forms/secret-input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, Radio, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsPanel } from "@/components/settings/settings-panel";
import { UnsavedSettingsGuard } from "@/components/settings/unsaved-settings-guard";
import { useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import type { MqttSettings } from "@/lib/api";
import { api } from "@/lib/api";

export function MqttSettingsCard() {
  const t = useTranslations("mqttSettings");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<Partial<MqttSettings>>({});

  const { data: settings, isLoading } = useQuery({
    queryKey: ["mqtt-settings"],
    queryFn: () => api.getMqttSettings(),
  });

  const { data: status } = useQuery({
    queryKey: ["mqtt-status"],
    queryFn: () => api.getMqttStatus(),
    refetchInterval: 5000,
  });

  const saveMutation = useMutation({
    mutationFn: (updates: Partial<MqttSettings>) => api.updateMqttSettings(updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mqtt-settings"] });
      queryClient.invalidateQueries({ queryKey: ["mqtt-status"] });
      setDraft({});
      toast.success(t("toastSaved"));
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  const stored: MqttSettings = {
    enabled: false,
    broker_host: "localhost",
    broker_port: 1883,
    username: "",
    password: "",
    external_url: "",
    ...settings,
  };
  const merged: MqttSettings = { ...stored, ...draft };

  const hasDraft = Object.keys(draft).length > 0;
  // Unsaved: a drafted field that differs from what is stored (a value typed
  // back is clean). A save clears the draft, so a saved card is clean.
  const isDirty = (Object.keys(draft) as (keyof MqttSettings)[]).some((key) => draft[key] !== stored[key]);

  const handleToggleEnabled = (checked: boolean) => {
    saveMutation.mutate({ ...merged, enabled: checked });
  };

  const handleSave = () => {
    saveMutation.mutate(merged);
  };

  if (isLoading) {
    return (
      <SettingsPanel id="mqtt">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-2 h-4 w-56" />
      </SettingsPanel>
    );
  }

  const isConnected = status?.connected;
  const isEnabled = merged.enabled;

  return (
    <SettingsPanel
      id="mqtt"
      icon={<Radio />}
      title={t("title")}
      description={t("description")}
      {...anchorProps("settings.mqtt")}
      action={
        <Flex align="center" gap="3">
          {isEnabled &&
            (isConnected ? (
              <Badge variant="default" className="text-[10px] h-5 bg-board-green flex items-center gap-1">
                <CheckCircle2 className="h-2.5 w-2.5" />
                {t("connected")}
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-[10px] h-5 flex items-center gap-1">
                <XCircle className="h-2.5 w-2.5" />
                {t("disconnected")}
              </Badge>
            ))}
          <Switch
            checked={isEnabled}
            onCheckedChange={handleToggleEnabled}
            disabled={saveMutation.isPending}
            aria-label={t("title")}
          />
        </Flex>
      }
    >
      <UnsavedSettingsGuard dirty={isDirty} />
      <Collapsible open={expanded} onOpenChange={setExpanded}>
        {/* -mx-6 px-6: the trigger still spans the surface edge to edge, but
            the surface is the page card now, so it bleeds out of the section's
            inset rather than assuming a card's own padding. */}
        <CollapsibleTrigger className="-mx-6 flex w-full items-center justify-between px-6 py-2 text-xs text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
          <Text as="span" size="xs" tone="muted">
            {t("brokerConfiguration")}
          </Text>
          <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`} />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <Box className="pt-2 space-y-4">
            <Grid cols="3" gap="3">
              <Stack gap="1" className="col-span-2">
                <Label htmlFor="mqtt-broker-host" className="text-xs">
                  {t("brokerHost")}
                </Label>
                <Input
                  id="mqtt-broker-host"
                  value={merged.broker_host}
                  onChange={(e) => setDraft((d) => ({ ...d, broker_host: e.target.value }))}
                  placeholder="localhost"
                  className="h-8 text-xs font-mono"
                />
              </Stack>
              <Stack gap="1">
                <Label htmlFor="mqtt-broker-port" className="text-xs">
                  {t("port")}
                </Label>
                <Input
                  id="mqtt-broker-port"
                  type="number"
                  value={merged.broker_port}
                  onChange={(e) => setDraft((d) => ({ ...d, broker_port: Number(e.target.value) }))}
                  placeholder="1883"
                  className="h-8 text-xs font-mono"
                />
              </Stack>
            </Grid>

            <Grid cols="2" gap="3">
              <Stack gap="1">
                <Label htmlFor="mqtt-username" className="text-xs">
                  {t("username")}
                </Label>
                <Input
                  id="mqtt-username"
                  value={merged.username}
                  onChange={(e) => setDraft((d) => ({ ...d, username: e.target.value }))}
                  placeholder={t("optional")}
                  className="h-8 text-xs"
                />
              </Stack>
              <Stack gap="1">
                <Label htmlFor="mqtt-password" className="text-xs">
                  {t("password")}
                </Label>
                <SecretInput
                  id="mqtt-password"
                  value={merged.password === "***" ? "" : merged.password}
                  onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
                  placeholder={settings?.password === "***" ? t("passwordSet") : t("optional")}
                  revealDisabled={merged.password === "***"}
                  showLabel={t("showPassword")}
                  hideLabel={t("hidePassword")}
                  className="h-8 text-xs"
                />
              </Stack>
            </Grid>

            <Stack gap="1">
              <Label htmlFor="mqtt-external-url" className="text-xs">
                {t("externalUrl")}
              </Label>
              <Input
                id="mqtt-external-url"
                value={merged.external_url}
                onChange={(e) => setDraft((d) => ({ ...d, external_url: e.target.value }))}
                placeholder={t("externalUrlPlaceholder")}
                className="h-8 text-xs font-mono"
              />
              <Text tone="muted" className="text-[10px]">
                {t("externalUrlHint")}
              </Text>
            </Stack>

            {hasDraft && (
              <Flex justify="end" className="pt-1">
                <Button
                  size="sm"
                  variant="brand"
                  onClick={handleSave}
                  loading={saveMutation.isPending}
                  disabled={saveMutation.isPending}
                  className="text-xs gap-1.5"
                >
                  {tCommon("save")}
                </Button>
              </Flex>
            )}
          </Box>
        </CollapsibleContent>
      </Collapsible>
    </SettingsPanel>
  );
}
