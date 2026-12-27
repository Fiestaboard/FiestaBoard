"use client";

import { Badge, Box, Flex, Text } from "@fiestaboard/ui";
import { type KeyboardEvent, useRef, useState } from "react";

import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useTranslations } from "@/i18n/translations";
import type { DayPattern } from "@/lib/api";
import { cn } from "@/lib/utils";

const PATTERNS: DayPattern[] = ["all", "weekdays", "weekends", "custom"];

interface DaySelectorProps {
  value: DayPattern;
  customDays?: string[];
  onChange: (pattern: DayPattern, customDays?: string[]) => void;
  className?: string;
}

// Stable identity for the default: the customDays sync compares by identity,
// and a fresh `[]` literal per render would re-fire it every render.
const NO_CUSTOM_DAYS: string[] = [];

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"];
const WEEKENDS = ["saturday", "sunday"];
const ALL_DAYS = [...WEEKDAYS, ...WEEKENDS];
const PRESET_DAYS: Record<Exclude<DayPattern, "custom">, string[]> = {
  all: ALL_DAYS,
  weekdays: WEEKDAYS,
  weekends: WEEKENDS,
};

// Chip rows wrap so trailing chips aren't clipped at phone widths.
// (Flex layout via <Flex wrap justify="end" gap="1"> at each usage.)
const CHIP_ROW_CLASS = "ml-auto min-w-0";

export function DaySelector({ value, customDays = NO_CUSTOM_DAYS, onChange, className }: DaySelectorProps) {
  const t = useTranslations("daySelector");
  const dayLabels = t.raw("dayLabels") as Record<string, string>;
  const [selectedCustomDays, setSelectedCustomDays] = useState<string[]>(customDays);
  const radioRefs = useRef<Record<DayPattern, HTMLButtonElement | null>>({
    all: null,
    weekdays: null,
    weekends: null,
    custom: null,
  });

  const handleRadioKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(e.key)) {
      return;
    }
    e.preventDefault();
    const currentIndex = PATTERNS.indexOf(value);
    let nextIndex: number;
    if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = PATTERNS.length - 1;
    } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % PATTERNS.length;
    } else {
      nextIndex = (currentIndex - 1 + PATTERNS.length) % PATTERNS.length;
    }
    const nextPattern = PATTERNS[nextIndex];
    handlePatternChange(nextPattern);
    radioRefs.current[nextPattern]?.focus();
  };

  // Update selectedCustomDays when the customDays prop changes. Done during
  // render so the checkboxes are right in the first commit
  // (react-hooks/set-state-in-effect, issue #1568).
  if (useDepsChanged([customDays])) {
    setSelectedCustomDays(customDays);
  }

  const handlePatternChange = (pattern: DayPattern) => {
    if (pattern === "custom") {
      // From a preset, Custom starts with the days that preset showed (Mon–Fri
      // for Weekdays), not Monday only or a stale list from an earlier rule.
      const days =
        value !== "custom" ? PRESET_DAYS[value] : selectedCustomDays.length > 0 ? selectedCustomDays : ["monday"];
      setSelectedCustomDays(days);
      onChange(pattern, days);
    } else {
      onChange(pattern, undefined);
    }
  };

  const handleCustomDayToggle = (day: string) => {
    const newCustomDays = selectedCustomDays.includes(day)
      ? selectedCustomDays.filter((d) => d !== day)
      : [...selectedCustomDays, day];

    // Ensure at least one day is selected
    if (newCustomDays.length > 0) {
      setSelectedCustomDays(newCustomDays);
      onChange("custom", newCustomDays);
    }
  };

  return (
    <fieldset className={cn("space-y-3 border-none p-0 m-0", className)}>
      <legend className="text-sm font-medium leading-none">{t("daysLegend")}</legend>

      {/* Pattern Radio Buttons */}
      <Flex
        direction="col"
        gap="2"
        role="radiogroup"
        aria-label={t("dayPatternAriaLabel")}
        onKeyDown={handleRadioKeyDown}
      >
        <button
          type="button"
          role="radio"
          aria-checked={value === "all"}
          tabIndex={value === "all" ? 0 : -1}
          ref={(el) => {
            radioRefs.current.all = el;
          }}
          onClick={() => handlePatternChange("all")}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-left transition-colors",
            value === "all" ? "border-primary bg-primary/5 text-primary" : "border-border hover:bg-accent",
          )}
        >
          <Flex
            align="center"
            justify="center"
            className={cn(
              "h-4 w-4 rounded-full border-2",
              value === "all" ? "border-primary" : "border-muted-foreground",
            )}
          >
            {value === "all" && <Box className="h-2 w-2 rounded-full bg-primary" />}
          </Flex>
          <Text as="span" size="sm" weight="medium" className={value === "all" ? "text-primary" : undefined}>
            {t("allDays")}
          </Text>
          <Flex wrap justify="end" gap="1" data-testid="day-pattern-chips" className={CHIP_ROW_CLASS}>
            {ALL_DAYS.map((day) => (
              <Badge key={day} variant="secondary" className="text-xs">
                {dayLabels[day]}
              </Badge>
            ))}
          </Flex>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={value === "weekdays"}
          tabIndex={value === "weekdays" ? 0 : -1}
          ref={(el) => {
            radioRefs.current.weekdays = el;
          }}
          onClick={() => handlePatternChange("weekdays")}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-left transition-colors",
            value === "weekdays" ? "border-primary bg-primary/5 text-primary" : "border-border hover:bg-accent",
          )}
        >
          <Flex
            align="center"
            justify="center"
            className={cn(
              "h-4 w-4 rounded-full border-2",
              value === "weekdays" ? "border-primary" : "border-muted-foreground",
            )}
          >
            {value === "weekdays" && <Box className="h-2 w-2 rounded-full bg-primary" />}
          </Flex>
          <Text as="span" size="sm" weight="medium" className={value === "weekdays" ? "text-primary" : undefined}>
            {t("weekdays")}
          </Text>
          <Flex wrap justify="end" gap="1" data-testid="day-pattern-chips" className={CHIP_ROW_CLASS}>
            {WEEKDAYS.map((day) => (
              <Badge key={day} variant="secondary" className="text-xs">
                {dayLabels[day]}
              </Badge>
            ))}
          </Flex>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={value === "weekends"}
          tabIndex={value === "weekends" ? 0 : -1}
          ref={(el) => {
            radioRefs.current.weekends = el;
          }}
          onClick={() => handlePatternChange("weekends")}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-left transition-colors",
            value === "weekends" ? "border-primary bg-primary/5 text-primary" : "border-border hover:bg-accent",
          )}
        >
          <Flex
            align="center"
            justify="center"
            className={cn(
              "h-4 w-4 rounded-full border-2",
              value === "weekends" ? "border-primary" : "border-muted-foreground",
            )}
          >
            {value === "weekends" && <Box className="h-2 w-2 rounded-full bg-primary" />}
          </Flex>
          <Text as="span" size="sm" weight="medium" className={value === "weekends" ? "text-primary" : undefined}>
            {t("weekends")}
          </Text>
          <Flex wrap justify="end" gap="1" data-testid="day-pattern-chips" className={CHIP_ROW_CLASS}>
            {WEEKENDS.map((day) => (
              <Badge key={day} variant="secondary" className="text-xs">
                {dayLabels[day]}
              </Badge>
            ))}
          </Flex>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={value === "custom"}
          tabIndex={value === "custom" ? 0 : -1}
          ref={(el) => {
            radioRefs.current.custom = el;
          }}
          onClick={() => handlePatternChange("custom")}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-left transition-colors",
            value === "custom" ? "border-primary bg-primary/5 text-primary" : "border-border hover:bg-accent",
            value === "custom" && "rounded-b-none border-b-0",
          )}
        >
          <Flex
            align="center"
            justify="center"
            className={cn(
              "h-4 w-4 rounded-full border-2",
              value === "custom" ? "border-primary" : "border-muted-foreground",
            )}
          >
            {value === "custom" && <Box className="h-2 w-2 rounded-full bg-primary" />}
          </Flex>
          <Text as="span" size="sm" weight="medium" className={value === "custom" ? "text-primary" : undefined}>
            {t("customDays")}
          </Text>
        </button>

        {value === "custom" && (
          <Flex
            wrap
            gap="2"
            className="ml-6 px-4 pb-3 pt-2 border border-t-0 border-primary bg-primary/5 rounded-b-lg"
            role="group"
            aria-label={t("selectCustomDaysAriaLabel")}
          >
            {ALL_DAYS.map((day) => (
              <label
                key={day}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5",
                  selectedCustomDays.includes(day)
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-accent",
                )}
              >
                <input
                  type="checkbox"
                  checked={selectedCustomDays.includes(day)}
                  onChange={() => handleCustomDayToggle(day)}
                  className="sr-only"
                  aria-label={day.charAt(0).toUpperCase() + day.slice(1)}
                />
                {dayLabels[day]}
              </label>
            ))}
          </Flex>
        )}
      </Flex>
    </fieldset>
  );
}
