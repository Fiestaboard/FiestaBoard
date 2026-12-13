"use client";

import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, Stack, Text } from "@fiestaboard/ui";
import { ChevronDown, MonitorCog } from "lucide-react";
import type { ReactNode } from "react";

import { useTranslations } from "@/i18n/translations";

export interface PreviewTargetPopoverProps {
  /** The target as the preview header states it: "Kitchen board · Flagship 22 × 6". */
  target: string;
  /**
   * `meta`: the pane header's mono text with a chevron. `icon`: the phone dock's
   * icon button. `title`: the dock's title is the trigger, with a chevron
   * (F8-5, 505:81849: under 1024 the display picker is the board's name, not a
   * second icon); its name is the title it shows.
   */
  variant?: "meta" | "icon" | "title";
  /** The `title` variant's text: the dock's title. */
  title?: ReactNode;
  /** The board picker, the size picker and the board colour. */
  children: ReactNode;
  /** Extra attributes for the trigger, e.g. the AI walkthrough's `page-editor.device` anchor. */
  triggerProps?: Record<string, string>;
  /**
   * F6-8: the target's parts for the `meta` trigger, the board's name and its
   * model. The name leads and stays; the model drops whole first ("Kitch…" kept
   * 46 of 175 px). Without them the trigger shows `target` cut at its end.
   */
  parts?: { name?: string | null; model?: string | null };
}

/**
 * The preview's target, said once (BB-E-6, D3). Figma 53:137378 draws the
 * target as the preview header's mono meta and nothing else on the canvas, so
 * that meta is the one place to change it: which board the preview and mirror
 * use, the page's board size, and the preview's board colour.
 */
export function PreviewTargetPopover({
  target,
  variant = "meta",
  children,
  triggerProps,
  parts,
  title,
}: PreviewTargetPopoverProps) {
  const t = useTranslations("editorTouch");
  const label = t("previewTargetTrigger", { target });
  return (
    <Popover>
      <PopoverTrigger
        {...triggerProps}
        // The title variant is named by the title it shows, so the preview region
        // labelled by it still reads "Live preview · Kitchen · 22 × 6".
        aria-label={variant === "title" ? undefined : label}
        title={label}
        data-testid="preview-target-trigger"
        className={
          variant === "icon"
            ? // F8-2 (504:81834): a 44 px target in the dock's 22 px header row: it
              // reaches up to the dock's top edge and down into the board's margin,
              // so the header is 52 px with or without the picker.
              "relative z-10 -mt-2 -mb-3.5 inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            : variant === "title"
              ? // FABLE-2703: to a finger the title is a 44 px target (16 + 2 × 14),
                // inside the header row as the phone's icon is, so nothing grows.
                "relative inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:z-10 pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:-inset-y-3.5 pointer-coarse:before:content-['']"
              : "inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm font-mono text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        }
      >
        {variant === "icon" ? (
          <MonitorCog aria-hidden className="size-5" />
        ) : variant === "title" ? (
          <>
            {title}
            <ChevronDown aria-hidden className="size-3 shrink-0" />
          </>
        ) : (
          <>
            {parts?.name ? (
              // A drop order, not an ellipsis (X-16, as the saved page's meta): the
              // model carries its separator and wraps whole onto the line the fixed
              // height clips. Only a name too long for the slot alone is cut.
              <Text
                as="span"
                className="flex h-4 min-w-0 flex-wrap overflow-hidden whitespace-pre font-mono text-xs leading-4"
              >
                <Text as="span" data-testid="preview-target-board" className="min-w-0 truncate font-mono text-xs">
                  {parts.name}
                </Text>
                {parts.model && (
                  <Text as="span" data-testid="preview-target-model" className="shrink-0 font-mono text-xs">
                    {` · ${parts.model}`}
                  </Text>
                )}
              </Text>
            ) : (
              <Text as="span" className="truncate font-mono text-xs">
                {target}
              </Text>
            )}
            <ChevronDown aria-hidden className="size-3 shrink-0" />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-24px)]" label={t("previewTarget")}>
        <Stack gap="3">
          <PopoverTitle className="text-sm font-semibold">{t("previewTarget")}</PopoverTitle>
          {children}
        </Stack>
      </PopoverContent>
    </Popover>
  );
}
