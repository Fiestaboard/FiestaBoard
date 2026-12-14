"use client";

// The paint controls of the canvas stage (canvas stage C; Figma 07c 3.13,
// 4.15): the brush's colour and size, and Clear. On desktop they take the
// selection's place in the editor column while a paint tool is armed; on a
// phone they are the 120 px palette sheet under the stage, with the "none"
// swatch for the eraser (spec recommendation 2).

import { Box, Button, cn, Flex, Input, Label, Stack, Text, Toggle } from "@fiestaboard/ui";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { useTranslations } from "@/i18n/translations";
import { BOARD_COLOR_HEX, normalizeHex } from "@/lib/canvas-editing";
import type { BrushSize } from "@/lib/canvas-paint";

/** The swatches before any colour was used this session: the board's colours. */
export const BOARD_SWATCHES: readonly string[] = Object.values(BOARD_COLOR_HEX);
const SIZES: readonly BrushSize[] = [1, 2, 3];

export interface CanvasPaintPanelProps {
  /** The phone's palette sheet: one row of 44 px swatches. */
  touch?: boolean;
  color: string;
  size: BrushSize;
  /** The colours to offer, most recent first (eight at most). */
  swatches: readonly string[];
  /** The eraser is armed: the "none" swatch is pressed. */
  erasing: boolean;
  onColor: (color: string) => void;
  onSize: (size: BrushSize) => void;
  /** The "none" swatch: arm the eraser. */
  onEraser: () => void;
  /** Painted pixels on the canvas, and Clear (one step). */
  painted: number;
  onClear: () => void;
}

export function CanvasPaintPanel({
  touch = false,
  color,
  size,
  swatches,
  erasing,
  onColor,
  onSize,
  onEraser,
  painted,
  onClear,
}: CanvasPaintPanelProps) {
  const t = useTranslations("canvasPaint");
  const tEditor = useTranslations("canvasEditor");
  const hexId = useId();
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [hexOpen, setHexOpen] = useState(!touch);
  const shownHex = hexDraft ?? color;
  const chooseHex = (value: string) => {
    setHexDraft(value);
    const hex = normalizeHex(value);
    if (hex) onColor(hex);
  };
  const swatchSize = touch ? "size-11" : "size-8";
  // The phone's row fits five colours, the eraser and "#" at 44 px in a 358 px sheet.
  const offered = swatches.slice(0, touch ? 5 : 8);

  const swatchRow = (
    <Flex
      role="group"
      aria-label={t("swatches")}
      align="center"
      gap={touch ? "1.5" : "1"}
      className={cn("flex-wrap", touch && "flex-nowrap overflow-x-auto")}
      data-slot="canvas-paint-swatches"
    >
      {offered.map((swatch) => {
        const pressed = !erasing && swatch === color;
        return (
          <Button
            key={swatch}
            type="button"
            variant="outline"
            aria-pressed={pressed}
            aria-label={t("swatch", { color: swatch })}
            title={swatch}
            data-swatch={swatch}
            onClick={() => {
              setHexDraft(null);
              onColor(swatch);
            }}
            className={cn("shrink-0 rounded-md p-0", swatchSize, pressed && "ring-2 ring-ring ring-offset-2")}
            style={{ backgroundColor: swatch }}
          />
        );
      })}
      <Button
        type="button"
        variant="outline"
        aria-pressed={erasing}
        aria-label={t("eraserSwatch")}
        title={t("eraserSwatch")}
        data-swatch="none"
        onClick={onEraser}
        className={cn(
          "relative shrink-0 overflow-hidden rounded-md bg-background p-0",
          swatchSize,
          erasing && "ring-2 ring-ring ring-offset-2",
        )}
      >
        {/* A diagonal slash: "no colour". */}
        <Box
          aria-hidden="true"
          className="absolute top-1/2 left-1/2 h-0.5 w-[140%] -translate-1/2 -rotate-45 bg-destructive"
        />
      </Button>
      {touch && (
        <Button
          type="button"
          variant="outline"
          aria-expanded={hexOpen}
          aria-label={tEditor("hexLabel")}
          onClick={() => setHexOpen((open) => !open)}
          className="size-11 shrink-0 font-mono"
        >
          #
        </Button>
      )}
    </Flex>
  );

  const sizeRow = (
    <Flex role="group" aria-label={t("size")} align="center" gap="1" data-slot="canvas-paint-size">
      {!touch && (
        <Text size="xs" tone="muted" className="mr-1">
          {t("size")}
        </Text>
      )}
      {SIZES.map((n) => (
        <Toggle
          key={n}
          size="sm"
          pressed={size === n}
          onPressedChange={() => onSize(n)}
          aria-label={t("sizeOption", { n })}
          className={cn("font-mono", touch ? "size-11" : "min-w-8")}
        >
          {n}
        </Toggle>
      ))}
    </Flex>
  );

  const hexField = hexOpen && (
    <Flex align="center" gap="1.5">
      <Label htmlFor={hexId} className={touch ? "sr-only" : "text-xs"}>
        {tEditor("hexLabel")}
      </Label>
      <Input
        id={hexId}
        value={shownHex}
        onChange={(e) => chooseHex(e.target.value)}
        onBlur={() => setHexDraft(null)}
        aria-invalid={normalizeHex(shownHex) ? undefined : true}
        spellCheck={false}
        className={cn("w-28 font-mono text-xs", touch ? "h-11" : "h-8")}
      />
    </Flex>
  );

  if (touch) {
    return (
      <Stack gap="2" data-slot="canvas-paint-palette">
        {swatchRow}
        <Flex align="center" gap="2" className="flex-wrap">
          {sizeRow}
          {hexField}
          {/* Clear while painting, without leaving the brush (FABLE-2712 must-fix 4). */}
          <Button
            type="button"
            variant="ghost"
            onClick={onClear}
            disabled={painted === 0}
            className="ml-auto h-11 gap-1.5"
          >
            <Trash2 aria-hidden="true" />
            {t("clear")}
          </Button>
        </Flex>
      </Stack>
    );
  }

  return (
    <Stack gap="3" data-slot="canvas-paint-panel">
      <Text size="sm" weight="medium">
        {t("title")}
      </Text>
      {swatchRow}
      {hexField}
      {sizeRow}
      <Text size="xs" tone="muted">
        {t("hint")}
      </Text>
      <Text size="xs" tone="muted">
        {t("keyboardHint")}
      </Text>
      <Flex align="center" gap="2">
        <Button size="sm" variant="ghost" onClick={onClear} disabled={painted === 0} className="gap-1.5">
          <Trash2 aria-hidden="true" />
          {t("clear")}
        </Button>
        <Text size="xs" tone="muted">
          {t("painted", { count: painted })}
        </Text>
      </Flex>
    </Stack>
  );
}
