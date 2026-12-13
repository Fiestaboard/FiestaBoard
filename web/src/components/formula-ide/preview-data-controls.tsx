// The preview card's header controls (UX-4-1, DD-W156): Figma 307:46094's
// `Live | Sample | Missing` and `🕓 At 7:00 AM` chip, then one ⋯ View menu
// for what the frames don't draw (Preview at a time…, Inspect, zoom, ruler),
// so the header is one 40 px row at every width.

"use client";

import {
  BoardPreviewModeToggle,
  Button,
  type DataSource,
  DataSourceSwitch,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Flex,
  ListRow,
  Text,
} from "@fiestaboard/ui";
import { ChevronDown, Clock, Ellipsis, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ChipsShow } from "@/components/tiptap-template-editor/chips-show";
import { TimePicker } from "@/components/ui/time-picker";
import { useTranslations } from "@/i18n/translations";
import {
  EDITOR_SHORTCUTS,
  hasOpenOverlay,
  isTypingTarget,
  matchesShortcut,
  primaryChord,
} from "@/lib/editor-shortcuts";
import { cn } from "@/lib/utils";

/** The formula IDE's preview state, as the header shows and changes it. */
export interface PreviewDataView {
  mode: DataSource;
  onModeChange: (mode: DataSource) => void;
  /** `HH:MM`, or "" for now. */
  atTime: string;
  onAtTimeChange: (value: string) => void;
  inspect: boolean;
  onInspectChange: (inspect: boolean) => void;
}

export type PreviewTile = "sm" | "md" | "lg";

/** Fit / Actual size, and on big boards the tile size Actual uses. */
export interface PreviewZoom {
  mode: "fit" | "actual";
  onModeChange: (mode: "fit" | "actual") => void;
  /** Big boards (04b): the tile size, offered as Tile sm · md · lg. */
  tile?: PreviewTile;
  onTileChange?: (tile: PreviewTile) => void;
}

export interface PreviewToggle {
  on: boolean;
  onChange: (on: boolean) => void;
}

export type BoardColor = "black" | "white";

/** The preview's board colour: View › Board color on a saved page (D3). */
export interface PreviewBoardColor {
  value: BoardColor;
  onChange: (value: BoardColor) => void;
}

export interface PreviewHeaderControlsProps {
  /** The formula IDE's data controls; null where the IDE is off (canvases, the dock). */
  data: PreviewDataView | null;
  zoom: PreviewZoom | null;
  /**
   * F7-5: the zoom F and 1 drive when `zoom` is not drawn (a board Fit does not
   * shrink): the shortcut list's keys stay true without pills or a Size group.
   */
  zoomKeys?: PreviewZoom | null;
  /** The column ruler (big boards). */
  ruler?: PreviewToggle | null;
  /** A saved page's preview board colour (D3, DD-W159: from the retired target popover). */
  boardColor?: PreviewBoardColor | null;
  size: "default" | "touch";
  /**
   * F6-6 (Figma 473:78197): from 480 to 1279 px the two view switches leave the
   * preview and Template headers and live here, in View, as "Preview data" and
   * "Chips show" (in that order); the button then says what differs from the
   * defaults ("View · Missing, Names").
   */
  switchesInMenu?: boolean;
  /**
   * Names | Values when the Template header does not draw it (FABLE-2691: one
   * rule, whatever a header cannot hold is View's): null while it is there.
   */
  chips?: PreviewChipsShow | null;
}

/** The template chips' Names | Values, as View's "Chips show" group offers it. */
export interface PreviewChipsShow {
  value: ChipsShow;
  onChange: (value: ChipsShow) => void;
  /** Plain has no chips: the group is off and says "Chips show in Rich". */
  disabled: boolean;
}

function shortcutHint(keys: (typeof EDITOR_SHORTCUTS)[keyof typeof EDITOR_SHORTCUTS]) {
  return <DropdownMenuShortcut>{primaryChord(keys).join("")}</DropdownMenuShortcut>;
}

/**
 * F (Fit / Actual size) and 1 (Actual size), outside text, while the header
 * offers zoom. A focused BoardViewport handles F itself first (FiestaUI 1.5a)
 * and marks the event handled, so the two never both toggle.
 */
function useZoomKeys(zoom: PreviewZoom | null, enabled: boolean) {
  const latest = useRef(zoom);
  useEffect(() => {
    latest.current = zoom;
  });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const current = latest.current;
      if (!current || event.defaultPrevented || isTypingTarget(event.target) || hasOpenOverlay()) return;
      if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault();
        current.onModeChange(current.mode === "fit" ? "actual" : "fit");
      } else if (matchesShortcut(event, EDITOR_SHORTCUTS.previewActualSize)) {
        event.preventDefault();
        current.onModeChange("actual");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/**
 * The preview header's width (px) under which the title, the data modes and
 * View no longer fit one row: the modes then move into View. A 1024 px window
 * with the Explorer open leaves the card about 290 px; the At chip needs more.
 */
const NARROW_HEADER = 410;
const NARROW_HEADER_WITH_CHIP = 540;

/** The preview header width (px) that holds `Live | Sample | Missing` (and the At chip when it shows). */
export function previewHeaderHoldsModes(width: number, chip: boolean): boolean {
  return width > 0 && width >= (chip ? NARROW_HEADER_WITH_CHIP : NARROW_HEADER);
}

/** Whether the preview card's header is too narrow for the modes; measured before paint. */
function useNarrowHeader(enabled: boolean, chip: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const header = ref.current?.closest<HTMLElement>('[data-slot="editor-preview-header"]');
    if (!enabled || !header) return;
    // FABLE-2691: a new page's picker drops its model (then cuts its name) before
    // the modes leave the header, as a saved page's meta does: one floor for both.
    const measure = () => setNarrow(header.clientWidth > 0 && !previewHeaderHoldsModes(header.clientWidth, chip));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [enabled, chip]);
  return { ref, narrow };
}

/** Figma 307:46094's `🕓 At 7:00 AM ×`: a state in the row, not a control of its own. */
function PreviewTimeChip({
  atTime,
  onAtTimeChange,
  picking,
  onPickingChange,
}: {
  atTime: string;
  onAtTimeChange: (value: string) => void;
  picking: boolean;
  /** `cleared`: × reset the time, so the chip goes away. */
  onPickingChange: (picking: boolean, cleared?: boolean) => void;
}) {
  const t = useTranslations("formulaIde");
  const tv = useTranslations("previewView");
  if (!atTime && !picking) return null;
  return (
    <Flex
      align="center"
      gap="1"
      data-testid="preview-time-chip"
      className="h-7 shrink-0 rounded-md border border-border bg-background pl-2"
    >
      <Clock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <Text as="span" size="xs" className="shrink-0 pl-1">
        {tv("at")}
      </Text>
      <TimePicker
        value={atTime}
        onChange={onAtTimeChange}
        placeholder={t("atNow")}
        aria-label={t("renderAtLabel")}
        open={picking}
        onOpenChange={(open) => onPickingChange(open)}
        className="ml-0.5 h-6 w-auto border-0 bg-transparent px-1 text-xs text-foreground shadow-none hover:bg-transparent [&>svg]:hidden"
      />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("renderAtReset")}
        onClick={() => {
          onAtTimeChange("");
          onPickingChange(false, true);
        }}
      >
        <X aria-hidden />
      </Button>
    </Flex>
  );
}

export function PreviewHeaderControls({
  data,
  zoom,
  zoomKeys = null,
  ruler,
  boardColor,
  size,
  switchesInMenu = false,
  chips = null,
}: PreviewHeaderControlsProps) {
  const t = useTranslations("formulaIde");
  const tc = useTranslations("common");
  const tp = useTranslations("pageBuilder");
  const tv = useTranslations("previewView");
  const tz = useTranslations("complexEditing");
  const tb = useTranslations("boardDisplay");
  const tc2 = useTranslations("templateCard");
  const [picking, setPicking] = useState(false);
  // F6-6, FABLE-2691: one rule for both switches. One not drawn in its header
  // (480–1279, or a header too narrow from 1280) is in View, in 473:78197's
  // group with its hints, and counts toward the button's label.
  const { ref, narrow } = useNarrowHeader(
    size === "default" && data !== null && !switchesInMenu,
    !!data?.atTime || picking,
  );
  const dataInMenu = data !== null && (switchesInMenu || narrow);
  const chipsInMenu = chips !== null;
  const menuSwitches = dataInMenu || chipsInMenu;
  // The desktop pane's header carries the View menu when it has more than Fit / Actual to offer.
  const view =
    menuSwitches || (size === "default" && (data !== null || zoom?.tile !== undefined || !!ruler || !!boardColor));
  // Under 1024 the pills keep the zoom and the time is in More: View holds only the switches.
  const menuOnlySwitches = size === "touch";
  // The button names what differs from the defaults (Live, Values), in menu order.
  const differs = [
    dataInMenu && data && data.mode !== "live" && t(data.mode),
    chipsInMenu && chips && !chips.disabled && chips.value === "names" && tc2("chipsNames"),
  ].filter((part): part is string => !!part);
  const viewLabel = differs.length > 0 ? tv("viewDiffers", { what: differs.join(", ") }) : tv("view");
  // FABLE-2691 M3: under 1024 the second difference is "+1", so More keeps its place.
  const shownLabel =
    menuOnlySwitches && differs.length > 1
      ? tv("viewDiffers", { what: `${differs[0]} +${differs.length - 1}` })
      : viewLabel;
  // Bound wherever the header zooms, so the list's F and 1 are true on the dock too.
  useZoomKeys(zoom ?? zoomKeys, (zoom ?? zoomKeys) !== null);
  const viewTrigger = useRef<HTMLButtonElement>(null);
  // The chip unmounts when the picker closes without a time, or on ×: focus
  // goes back to View, where "Preview at a time…" was chosen (OPUS-2651).
  const closePicker = (open: boolean, cleared = false) => {
    setPicking(open);
    if (!open && (cleared || !data?.atTime)) requestAnimationFrame(() => viewTrigger.current?.focus());
  };
  const zoomPills = zoom ? (
    <BoardPreviewModeToggle
      mode={zoom.mode}
      onModeChange={zoom.onModeChange}
      size={size}
      labels={{ previewSize: tb("previewSizeLabel"), fit: tb("fitMode"), actual: tb("actualMode") }}
    />
  ) : null;

  if (!view) {
    return zoom ? (
      <BoardPreviewModeToggle
        mode={zoom.mode}
        onModeChange={zoom.onModeChange}
        size={size}
        labels={{ previewSize: tb("previewSizeLabel"), fit: tb("fitMode"), actual: tb("actualMode") }}
      />
    ) : null;
  }

  return (
    <Flex
      ref={ref}
      align="center"
      gap="2"
      // FABLE-2691 M3: the row never outgrows the card; the View label gives way.
      // Only the View button shrinks; the modes and the time chip keep their row.
      className="min-w-0 shrink flex-nowrap [&>*:not([data-testid=preview-view-menu])]:shrink-0"
      data-testid="preview-data-controls"
    >
      {menuOnlySwitches && zoomPills && <Flex className="shrink-0">{zoomPills}</Flex>}
      {data && !menuOnlySwitches && (
        <>
          {!dataInMenu && (
            <DataSourceSwitch
              aria-label={t("dataSourceLabel")}
              value={data.mode}
              onValueChange={data.onModeChange}
              size={size}
              options={[
                { value: "live", label: t("live") },
                { value: "sample", label: t("sample") },
                { value: "missing", label: t("missing") },
              ]}
            />
          )}
          <PreviewTimeChip
            atTime={data.atTime}
            onAtTimeChange={data.onAtTimeChange}
            picking={picking}
            onPickingChange={closePicker}
          />
        </>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {menuSwitches ? (
            <Button
              ref={viewTrigger}
              variant="outline"
              // The 1024 size with a fine pointer at every width; 44 px on a coarse one.
              size="sm"
              data-testid="preview-view-menu"
              data-differs={differs.length > 0 || undefined}
              aria-label={viewLabel}
              title={viewLabel}
              // An amber tint while the preview is not at its defaults (473:78197).
              className={cn(
                "min-w-0 shrink px-3 pointer-coarse:h-11",
                differs.length > 0 && "border-warning/50 bg-warning/10",
              )}
            >
              <Text as="span" size="sm" className="min-w-0 truncate">
                {shownLabel}
              </Text>
              {/* F8-5 (505:81849): under 1024 View keeps its word and drops its chevron. */}
              {!menuOnlySwitches && <ChevronDown aria-hidden />}
            </Button>
          ) : (
            <Button ref={viewTrigger} variant="ghost" size="sm" data-testid="preview-view-menu" className="shrink-0">
              <Ellipsis aria-hidden />
              {tv("view")}
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {dataInMenu && data && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("dataSourceLabel")}</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={data.mode}
                onValueChange={(value) => data.onModeChange(value as DataSource)}
              >
                {(["live", "sample", "missing"] as const).map((mode) => (
                  <DropdownMenuRadioItem closeOnClick key={mode} value={mode}>
                    {t(mode)}{" "}
                    <Text as="span" size="xs" tone="muted">
                      {tv(mode === "live" ? "liveHint" : mode === "sample" ? "sampleHint" : "missingHint")}
                    </Text>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          )}
          {chipsInMenu && chips && (
            <>
              {dataInMenu && <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tc2("chipsShow")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={chips.disabled ? "" : chips.value}
                  onValueChange={(value) => chips.onChange(value as ChipsShow)}
                >
                  <DropdownMenuRadioItem closeOnClick value="values" disabled={chips.disabled}>
                    {tc2("chipsValues")}{" "}
                    <Text as="span" size="xs" tone="muted">
                      {chips.disabled ? tc2("chipsShowInRich") : tv("valuesHint")}
                    </Text>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem closeOnClick value="names" disabled={chips.disabled}>
                    {tc2("chipsNames")}
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </>
          )}
          {menuSwitches && !menuOnlySwitches && <DropdownMenuSeparator />}
          {data && !menuOnlySwitches && (
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => setPicking(true)}>
                <Clock aria-hidden />
                {tv("previewAt")}
              </DropdownMenuItem>
              <DropdownMenuCheckboxItem
                closeOnClick
                checked={data.inspect}
                onCheckedChange={(checked) => data.onInspectChange(checked)}
                aria-keyshortcuts="I"
                data-testid="inspect-toggle"
              >
                {t("inspect")}
                {shortcutHint(EDITOR_SHORTCUTS.inspect)}
              </DropdownMenuCheckboxItem>
            </DropdownMenuGroup>
          )}
          {zoom && !menuOnlySwitches && (
            <>
              {data && <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tv("zoom")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={zoom.mode}
                  onValueChange={(value) => zoom.onModeChange(value as "fit" | "actual")}
                >
                  <DropdownMenuRadioItem closeOnClick value="fit" aria-keyshortcuts="F">
                    {tb("fitMode")}
                    <DropdownMenuShortcut>F</DropdownMenuShortcut>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem closeOnClick value="actual" aria-keyshortcuts="1">
                    {tb("actualMode")}
                    {shortcutHint(EDITOR_SHORTCUTS.previewActualSize)}
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
              {zoom.tile !== undefined && (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{tz("zoomSizes")}</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={zoom.mode === "actual" ? zoom.tile : ""}
                    onValueChange={(value) => zoom.onTileChange?.(value as PreviewTile)}
                  >
                    {(["sm", "md", "lg"] as const).map((tile) => (
                      <DropdownMenuRadioItem closeOnClick key={tile} value={tile}>
                        {tz(tile === "sm" ? "zoomSm" : tile === "md" ? "zoomMd" : "zoomLg")}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              )}
            </>
          )}
          {ruler && !menuOnlySwitches && (
            <DropdownMenuCheckboxItem
              closeOnClick
              checked={ruler.on}
              onCheckedChange={(checked) => ruler.onChange(checked)}
            >
              {tv("ruler")}
            </DropdownMenuCheckboxItem>
          )}
          {boardColor && !menuOnlySwitches && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuLabel>{tp("boardColorLabel")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  aria-label={tp("boardColorLabel")}
                  value={boardColor.value}
                  onValueChange={(value) => boardColor.onChange(value as BoardColor)}
                >
                  {(["black", "white"] as const).map((colour) => (
                    <DropdownMenuRadioItem closeOnClick key={colour} value={colour}>
                      {tc(colour)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </Flex>
  );
}

/** The dock's data controls (< 1024 px), in its ⋯ More instead of a row over the board (UX-10-2). */
export function PreviewDataControls({
  data,
  rows = "both",
}: {
  data: PreviewDataView;
  /** F6-6: under 480 px the source row is More's View group; from 480 it is in View, and only the time stays here. */
  rows?: "both" | "source" | "time";
}) {
  const t = useTranslations("formulaIde");
  // Two More rows (W-12): each control under a visible title, never a bare `🕓 Now`.
  return (
    <>
      {rows !== "time" && (
        <ListRow
          data-testid="preview-data-controls"
          title={t("dataSourceLabel")}
          trailing={
            <DataSourceSwitch
              aria-label={t("dataSourceLabel")}
              value={data.mode}
              onValueChange={data.onModeChange}
              size="touch"
              options={[
                { value: "live", label: t("live") },
                { value: "sample", label: t("sample") },
                { value: "missing", label: t("missing") },
              ]}
            />
          }
        />
      )}
      {rows !== "source" && (
        <ListRow
          title={t("renderAtRowTitle")}
          trailing={
            <Flex align="center" gap="1">
              <TimePicker
                value={data.atTime}
                onChange={data.onAtTimeChange}
                placeholder={t("atNow")}
                aria-label={t("renderAtLabel")}
              />
              {data.atTime && (
                <Button
                  variant="ghost"
                  size="icon-touch"
                  aria-label={t("renderAtReset")}
                  onClick={() => data.onAtTimeChange("")}
                >
                  <X aria-hidden />
                </Button>
              )}
            </Flex>
          }
        />
      )}
    </>
  );
}
