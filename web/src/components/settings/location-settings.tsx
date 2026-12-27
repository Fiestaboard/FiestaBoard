"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Box,
  Button,
  Flex,
  Grid,
  Input,
  Label,
  Stack,
  Text,
} from "@fiestaboard/ui";
import { Spinner } from "@fiestaboard/ui/components/feedback/spinner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LocateFixed, MapPin } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { SettingsPanel } from "@/components/settings/settings-panel";
import { UnsavedSettingsGuard } from "@/components/settings/unsaved-settings-guard";
import { queryKeys } from "@/hooks/use-board";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import type { LocationSettings } from "@/lib/api";
import { api } from "@/lib/api";

type CoordinatePair = { latitude: string; longitude: string };

const pairOf = (location?: Partial<LocationSettings> | null): CoordinatePair => ({
  latitude: location?.latitude != null ? String(location.latitude) : "",
  longitude: location?.longitude != null ? String(location.longitude) : "",
});

/** "40" and "40.0" are the same coordinate; anything unparsable compares as typed. */
function sameCoordinate(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (x === y) return true;
  if (!x || !y) return false;
  const nx = Number(x);
  const ny = Number(y);
  return !Number.isNaN(nx) && !Number.isNaN(ny) && nx === ny;
}

export function LocationSettingsCard() {
  const t = useTranslations("locationSettings");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();

  const { data: location, isLoading } = useQuery({
    queryKey: ["settings", "location"],
    queryFn: () => api.getLocationSettings(),
  });

  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  // The pair the hub last stored. Dirty is derived from it, so typing a value
  // back to what is stored is clean again (no Save, no leave prompt).
  const [saved, setSaved] = useState<CoordinatePair>({ latitude: "", longitude: "" });
  const isDirty = !sameCoordinate(latitude, saved.latitude) || !sameCoordinate(longitude, saved.longitude);
  const [isGeolocating, setIsGeolocating] = useState(false);
  // Save found the pair changed elsewhere since this form's read: said, and
  // the next Save is the informed overwrite (FABLE-2717 S7).
  const [remoteChanged, setRemoteChanged] = useState(false);
  // Clear asked about a typed, unsaved pair.
  const [confirmClear, setConfirmClear] = useState(false);
  const [checking, setChecking] = useState(false);
  // Where a Save was refused, said on the field itself (not only in a toast).
  const [errors, setErrors] = useState<{ latitude?: string; longitude?: string }>({});
  const latitudeRef = useRef<HTMLInputElement>(null);
  // Each position request's ticket; typing, Save or Clear voids an outstanding
  // one, so a late answer never overwrites newer input (independent review 2026-12).
  const locateTicket = useRef(0);
  const voidLocate = () => {
    locateTicket.current += 1;
    setIsGeolocating(false);
  };
  const longitudeRef = useRef<HTMLInputElement>(null);

  // Mirror the stored coordinates into the inputs during render rather than
  // from an effect, so they are populated in the first commit
  // (react-hooks/set-state-in-effect, issue #1568).
  // A refetch only replaces what is on screen when nothing there is unsaved:
  // an edit made after a save resolved but before its refetch survives it.
  if (useDepsChanged([location]) && location) {
    const stored = pairOf(location);
    if (!isDirty) {
      setLatitude(stored.latitude);
      setLongitude(stored.longitude);
    }
    setSaved(stored);
  }

  const mutation = useMutation({
    mutationFn: (settings: Partial<LocationSettings>) => api.updateLocationSettings(settings),
    // The fields are read-only while this runs, so what is on screen is what
    // was sent; the hub's answer becomes both the stored pair and the fields
    // (a Clear empties them only now, once it has worked).
    onSuccess: (stored) => {
      const pair = pairOf(stored);
      setSaved(pair);
      setLatitude(pair.latitude);
      setLongitude(pair.longitude);
      setErrors({});
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.schedules("") });
      toast.success(t("toastSaved"));
    },
    onError: (err: Error) => {
      toast.error(t("toastSaveFailed", { error: err.message }));
    },
  });

  const handleSave = () => {
    voidLocate();
    const latStr = latitude.trim();
    const lonStr = longitude.trim();
    const lat = latStr ? parseFloat(latStr) : null;
    const lon = lonStr ? parseFloat(lonStr) : null;

    // Range first (the hub refuses it), then both-or-neither: sun times need a
    // whole location, and half of one used to save as "not configured".
    const next: { latitude?: string; longitude?: string } = {};
    if (latStr && (lat === null || isNaN(lat) || lat < -90 || lat > 90)) next.latitude = t("latitudeRange");
    if (lonStr && (lon === null || isNaN(lon) || lon < -180 || lon > 180)) next.longitude = t("longitudeRange");
    if (!next.latitude && !next.longitude && !latStr !== !lonStr) {
      if (latStr) next.longitude = t("bothRequired");
      else next.latitude = t("bothRequired");
    }
    if (next.latitude || next.longitude) {
      setErrors(next);
      toast.error((next.latitude ?? next.longitude)!);
      (next.latitude ? latitudeRef : longitudeRef).current?.focus();
      return;
    }

    // Read what is stored now: a pair another client stored since this
    // form's read is not overwritten blind (FABLE-2717 S7). The fresh read
    // becomes the baseline, so the next Save is an informed choice.
    setChecking(true);
    void api
      .getLocationSettings()
      .then((fresh) => {
        const now = pairOf(fresh);
        const moved = !sameCoordinate(now.latitude, saved.latitude) || !sameCoordinate(now.longitude, saved.longitude);
        const same = sameCoordinate(now.latitude, latStr) && sameCoordinate(now.longitude, lonStr);
        if (moved && !same) {
          setSaved(now);
          setRemoteChanged(true);
          return;
        }
        setRemoteChanged(false);
        mutation.mutate({ latitude: lat, longitude: lon });
      })
      .catch((err: Error) => toast.error(t("toastSaveFailed", { error: err.message })))
      .finally(() => setChecking(false));
  };

  // Clears on the hub first; a failed Clear leaves the fields (and any draft) as they were.
  const clearNow = () => {
    voidLocate();
    setErrors({});
    setRemoteChanged(false);
    mutation.mutate({ latitude: null, longitude: null });
  };
  // A typed, unsaved pair is asked about first (FABLE-2717 S7).
  const handleClear = () => {
    if (isDirty) setConfirmClear(true);
    else clearNow();
  };

  // An edit clears its own field's error, and the pair's "enter both" on
  // either field: that rule is about both, so it no longer holds once either
  // changes (clearing the lone value leaves both blank, which is valid).
  const clearErrorsFor = (field: "latitude" | "longitude") =>
    setErrors((current) => {
      const both = t("bothRequired");
      return {
        latitude: field === "latitude" || current.latitude === both ? undefined : current.latitude,
        longitude: field === "longitude" || current.longitude === both ? undefined : current.longitude,
      };
    });

  const handleLatChange = (v: string) => {
    voidLocate();
    setLatitude(v);
    clearErrorsFor("latitude");
  };
  const handleLonChange = (v: string) => {
    voidLocate();
    setLongitude(v);
    clearErrorsFor("longitude");
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error(t("locationUnavailable"));
      return;
    }
    setIsGeolocating(true);
    const ticket = ++locateTicket.current;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (ticket !== locateTicket.current) return;
        const lat = position.coords.latitude.toFixed(6);
        const lon = position.coords.longitude.toFixed(6);
        setLatitude(lat);
        setLongitude(lon);
        // Both fields are filled now: an earlier "enter both" error no longer holds.
        setErrors({});
        setIsGeolocating(false);
      },
      (error) => {
        if (ticket !== locateTicket.current) return;
        setIsGeolocating(false);
        if (error.code === error.PERMISSION_DENIED) {
          toast.error(t("locationDenied"));
        } else {
          toast.error(t("locationUnavailable"));
        }
      },
      { timeout: 10000 },
    );
  };

  const isConfigured = location?.latitude != null && location?.longitude != null;

  return (
    <SettingsPanel
      id="location"
      icon={<MapPin />}
      title={t("title")}
      description={t("description")}
      contentClassName="space-y-4"
      {...anchorProps("settings.location")}
    >
      <UnsavedSettingsGuard dirty={isDirty} />
      {isLoading ? (
        <Stack gap="3">
          <Box className="h-10 bg-muted animate-pulse rounded" />
          <Box className="h-10 bg-muted animate-pulse rounded" />
        </Stack>
      ) : (
        <>
          <Grid cols="2" gap="4">
            <Stack gap="2">
              <Label htmlFor="latitude">{t("latitudeLabel")}</Label>
              <Input
                id="latitude"
                ref={latitudeRef}
                // Read-only while saving, so a newer edit is never overtaken by the older save.
                readOnly={mutation.isPending || checking}
                aria-invalid={errors.latitude ? true : undefined}
                aria-describedby={errors.latitude ? "latitude-error" : undefined}
                type="number"
                step="any"
                min={-90}
                max={90}
                placeholder={t("latitudePlaceholder")}
                value={latitude}
                onChange={(e) => handleLatChange(e.target.value)}
              />
              {errors.latitude && (
                <Text id="latitude-error" size="sm" tone="destructive">
                  {errors.latitude}
                </Text>
              )}
            </Stack>
            <Stack gap="2">
              <Label htmlFor="longitude">{t("longitudeLabel")}</Label>
              <Input
                id="longitude"
                ref={longitudeRef}
                // Read-only while saving, so a newer edit is never overtaken by the older save.
                readOnly={mutation.isPending || checking}
                aria-invalid={errors.longitude ? true : undefined}
                aria-describedby={errors.longitude ? "longitude-error" : undefined}
                type="number"
                step="any"
                min={-180}
                max={180}
                placeholder={t("longitudePlaceholder")}
                value={longitude}
                onChange={(e) => handleLonChange(e.target.value)}
              />
              {errors.longitude && (
                <Text id="longitude-error" size="sm" tone="destructive">
                  {errors.longitude}
                </Text>
              )}
            </Stack>
          </Grid>
          <Text size="xs" tone="muted">
            {t("tip")}
          </Text>
          <Flex gap="2">
            <Button
              variant="outline"
              onClick={handleUseMyLocation}
              disabled={mutation.isPending || isGeolocating}
              size="sm"
            >
              {isGeolocating ? (
                <Spinner label={null} className="mr-2 h-4 w-4" />
              ) : (
                <LocateFixed className="mr-2 h-4 w-4" />
              )}
              {isGeolocating ? t("locating") : t("useMyLocation")}
            </Button>
            <Button
              onClick={handleSave}
              loading={mutation.isPending || checking}
              disabled={mutation.isPending || checking || !isDirty}
              size="sm"
            >
              {tCommon("save")}
            </Button>
            {isConfigured && (
              <Button variant="outline" onClick={handleClear} disabled={mutation.isPending || checking} size="sm">
                {t("clear")}
              </Button>
            )}
          </Flex>
          {remoteChanged && isDirty && (
            <Text size="sm" tone="warning" role="alert">
              {t("remoteChanged")}
            </Text>
          )}
          <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("clearDraftTitle")}</AlertDialogTitle>
                <AlertDialogDescription>{t("clearDraftDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("keepEditing")}</AlertDialogCancel>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setConfirmClear(false);
                    clearNow();
                  }}
                >
                  {t("clearDraftConfirm")}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </SettingsPanel>
  );
}
