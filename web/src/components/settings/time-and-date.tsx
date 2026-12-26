"use client";

import {
  Grid,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatInTimeZone } from "date-fns-tz";
import { Clock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsPanel } from "@/components/settings/settings-panel";
import { TimezonePicker } from "@/components/ui/timezone-picker";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useTranslations } from "@/i18n/translations";
import { api, fieldErrorsOf } from "@/lib/api";

type TimeFormat = "12h" | "24h";
type DateFormat = "MM/DD/YYYY" | "DD/MM/YYYY" | "YYYY-MM-DD";

export function TimeAndDateCard() {
  const t = useTranslations("profile");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();

  const [timezone, setTimezone] = useState("America/Los_Angeles");
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("12h");
  const [dateFormat, setDateFormat] = useState<DateFormat>("MM/DD/YYYY");
  // The zone the hub last refused, worded under the picker until the next pick.
  const [timezoneError, setTimezoneError] = useState<string | null>(null);

  const { data: allSettings, isLoading } = useQuery({
    queryKey: ["all-settings"],
    queryFn: api.getAllSettings,
  });

  // Mirror the server values into the three controls during render rather than
  // from an effect, so they are correct in the first commit instead of
  // flashing defaults (react-hooks/set-state-in-effect, issue #1568).
  const general = allSettings?.general;
  if (useDepsChanged([general]) && general) {
    setTimezone(general.timezone ?? "America/Los_Angeles");
    setTimeFormat((general.time_format as TimeFormat) ?? "12h");
    setDateFormat((general.date_format as DateFormat) ?? "MM/DD/YYYY");
  }

  const updateMutation = useMutation({
    mutationFn: api.updateGeneralConfig,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["all-settings"] }),
    onError: (error: Error, sent) => {
      // Nothing was saved: put every control back on what the hub has.
      setTimezone(general?.timezone ?? "America/Los_Angeles");
      setTimeFormat((general?.time_format as TimeFormat) ?? "12h");
      setDateFormat((general?.date_format as DateFormat) ?? "MM/DD/YYYY");
      if (sent.timezone !== undefined && fieldErrorsOf(error).timezone) {
        setTimezoneError(t("timezoneRefused", { zone: sent.timezone }));
        toast.error(tCommon("saveFieldErrors"));
        return;
      }
      toast.error(error.message);
    },
  });

  const handleTimezoneChange = (value: string) => {
    setTimezone(value);
    setTimezoneError(null);
    updateMutation.mutate({ timezone: value });
  };

  const handleTimeFormatChange = (value: TimeFormat) => {
    setTimeFormat(value);
    updateMutation.mutate({ time_format: value });
  };

  const handleDateFormatChange = (value: DateFormat) => {
    setDateFormat(value);
    updateMutation.mutate({ date_format: value });
  };

  const getFormatPreview = () => {
    try {
      const now = new Date();
      const timeStr =
        timeFormat === "24h" ? formatInTimeZone(now, timezone, "HH:mm") : formatInTimeZone(now, timezone, "h:mm a");
      const dateFmt =
        dateFormat === "DD/MM/YYYY" ? "dd/MM/yyyy" : dateFormat === "YYYY-MM-DD" ? "yyyy-MM-dd" : "MM/dd/yyyy";
      const dateStr = formatInTimeZone(now, timezone, dateFmt);
      return t("dateFormatPreview", { time: timeStr, date: dateStr });
    } catch {
      return null;
    }
  };

  return (
    <SettingsPanel id="time" icon={<Clock />} title={t("timeAndDateTitle")} description={t("timeAndDateDescription")}>
      {isLoading ? (
        <Stack gap="4">
          <Skeleton className="h-10 w-full max-w-sm" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-10 w-48" />
        </Stack>
      ) : (
        <Stack gap="4">
          <Stack gap="2" className="max-w-sm">
            <Label id="timezone-label" htmlFor="timezone-picker" className="text-sm font-medium">
              {t("timezoneLabel")}
            </Label>
            <TimezonePicker
              id="timezone-picker"
              value={timezone}
              onChange={handleTimezoneChange}
              error={timezoneError ?? undefined}
            />
          </Stack>

          <Grid cols="1" sm="2" gap="4" className="max-w-md">
            <Stack gap="2">
              <Label htmlFor="time-format" className="text-sm font-medium">
                {t("timeFormat")}
              </Label>
              <Select
                value={timeFormat}
                onValueChange={(v) => handleTimeFormatChange(v as TimeFormat)}
                disabled={updateMutation.isPending}
              >
                <SelectTrigger id="time-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="12h">{t("timeFormat12h")}</SelectItem>
                  <SelectItem value="24h">{t("timeFormat24h")}</SelectItem>
                </SelectContent>
              </Select>
            </Stack>

            <Stack gap="2">
              <Label htmlFor="date-format" className="text-sm font-medium">
                {t("dateFormat")}
              </Label>
              <Select
                value={dateFormat}
                onValueChange={(v) => handleDateFormatChange(v as DateFormat)}
                disabled={updateMutation.isPending}
              >
                <SelectTrigger id="date-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MM/DD/YYYY">{t("dateFormatMMDDYYYY")}</SelectItem>
                  <SelectItem value="DD/MM/YYYY">{t("dateFormatDDMMYYYY")}</SelectItem>
                  <SelectItem value="YYYY-MM-DD">{t("dateFormatISO")}</SelectItem>
                </SelectContent>
              </Select>
            </Stack>
          </Grid>

          {(() => {
            const preview = getFormatPreview();
            return preview ? (
              <Text size="xs" tone="muted">
                {preview}
              </Text>
            ) : null;
          })()}
        </Stack>
      )}
    </SettingsPanel>
  );
}
