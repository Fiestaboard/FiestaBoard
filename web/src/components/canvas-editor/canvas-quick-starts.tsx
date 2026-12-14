"use client";

// A new canvas's quick starts (canvas stage B, Figma 07c 3.16; the phone's
// 120 px row): Rectangle · Text · { } Variable · Brush. Rectangle and Text arm
// that tool (the next click on the board places), Variable arms Text and opens
// the picker once the text lands, Brush opens the pad (until C).

import { Button, cn, Flex, Text } from "@fiestaboard/ui";
import { Brush, Square, Type } from "lucide-react";

import { useTranslations } from "@/i18n/translations";

export type QuickStart = "rect" | "text" | "variable" | "brush";

export function CanvasQuickStarts({
  onStart,
  touch = false,
  className,
}: {
  onStart: (start: QuickStart) => void;
  touch?: boolean;
  className?: string;
}) {
  const t = useTranslations("canvasStage");
  const starts: [QuickStart, React.ReactNode, string][] = [
    ["rect", <Square key="i" aria-hidden="true" />, t("quickRect")],
    ["text", <Type key="i" aria-hidden="true" />, t("quickText")],
    [
      "variable",
      <Text key="i" as="span" aria-hidden="true" className="font-mono text-xs">
        {"{ }"}
      </Text>,
      t("quickVariable"),
    ],
    ["brush", <Brush key="i" aria-hidden="true" />, t("quickBrush")],
  ];
  return (
    <Flex
      role="group"
      aria-label={t("quickStartsLabel")}
      data-slot="canvas-quick-starts"
      gap="1.5"
      className={cn("flex-wrap", className)}
    >
      {starts.map(([start, icon, label]) => (
        <Button
          key={start}
          type="button"
          size="sm"
          variant="outline"
          data-quick-start={start}
          // Its own name: "Text" is also the Text | Canvases switch.
          aria-label={t("quickStartItem", { name: label })}
          className={cn(
            "gap-1.5",
            touch ? "min-h-11 flex-1 flex-col gap-0.5 px-1 text-[11px]" : "pointer-coarse:min-h-11",
          )}
          onClick={() => onStart(start)}
        >
          {icon}
          {label}
        </Button>
      ))}
    </Flex>
  );
}
