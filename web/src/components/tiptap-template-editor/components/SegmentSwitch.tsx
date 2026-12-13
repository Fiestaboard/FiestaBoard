"use client";

/**
 * The template card's segmented switch (`Rich | Plain`, `Names | Values`): a
 * bordered pair of toggle buttons, the one in use filled. One Tab stop, on the
 * option in use (FABLE-WALK-6 F6-8: the two switches were four stops); the
 * arrows, Home and End move inside it and Enter or Space picks, so a mode
 * never changes just because focus passed over it.
 */
import { Button, Flex } from "@fiestaboard/ui";
import type { KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

const SEGMENT = "h-7 pointer-coarse:h-11 px-3 text-[11px] rounded-none";
const ON = "bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground";
/**
 * `muted` (F7-6): the kit DataSourceSwitch's look, for a list that already
 * holds one (the phone's More: `Live | Sample | Missing` above `Names | Values`).
 */
const MUTED_TRACK = "gap-0.5 rounded-md bg-muted p-0.75";
const MUTED_SEGMENT =
  "h-auto min-h-control-touch min-w-control-touch rounded-sm px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-background/50 hover:text-foreground";
const MUTED_ON = "bg-background text-foreground shadow-sm hover:bg-background";

export interface SegmentOption<V extends string> {
  value: V;
  label: string;
  disabled?: boolean;
}

const NEXT: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Arrows (wrapping), Home and End move focus between the enabled segments. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = NEXT[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const segments = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  if (segments.length === 0) return;
  const at = segments.indexOf(document.activeElement as HTMLButtonElement);
  const to =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? segments.length - 1
        : (Math.max(at, 0) + step + segments.length) % segments.length;
  event.preventDefault();
  segments[to].focus();
}

export function SegmentSwitch<V extends string>({
  options,
  value,
  onValueChange,
  disabled = false,
  className,
  appearance = "filled",
  "aria-label": label,
  "data-slot": slot,
}: {
  /** `filled` (the card header's) or `muted` (the kit's segmented look, in More). */
  appearance?: "filled" | "muted";
  options: readonly SegmentOption<V>[];
  /** The option in use; null when none is (a switch that is off). */
  value: V | null;
  onValueChange: (value: V) => void;
  /** Every option off. */
  disabled?: boolean;
  className?: string;
  "aria-label": string;
  "data-slot"?: string;
}) {
  // The Tab stop: the option in use, else the first one that is on.
  const enabled = options.filter((option) => !disabled && !option.disabled);
  const stop = enabled.find((option) => option.value === value)?.value ?? enabled[0]?.value;
  return (
    <Flex
      align="center"
      role="group"
      onKeyDown={moveFocus}
      aria-label={label}
      data-slot={slot}
      data-appearance={appearance}
      className={cn(appearance === "muted" ? MUTED_TRACK : "overflow-hidden rounded-md border", className)}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <Button
            key={option.value}
            size="sm"
            variant="ghost"
            disabled={disabled || option.disabled}
            aria-pressed={on}
            tabIndex={option.value === stop ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            className={appearance === "muted" ? cn(MUTED_SEGMENT, on && MUTED_ON) : cn(SEGMENT, on && ON)}
          >
            {option.label}
          </Button>
        );
      })}
    </Flex>
  );
}
