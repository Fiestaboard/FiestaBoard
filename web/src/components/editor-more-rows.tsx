// The editor's More sheet / popover grammar below 1024 px (W-12, Figma 07c
// "More · phone (W4-C)", after 09c's native More tool 364:140111): kit
// ListRows in labelled groups. Each row is a title (and at most a one-line
// why) on the left and its control on the right, 48 px; actions are button
// rows; Delete comes last, in a group of its own.

"use client";

import { ListRowGroup, Stack, Text } from "@fiestaboard/ui";
import type { ReactNode, SyntheticEvent } from "react";

export interface MoreSectionProps {
  /** The group's small label ("Preview", "Page"); omitted for the Delete group. */
  label?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}

/** A labelled group of More rows: a plain kit ListRowGroup (dividers between rows). */
export function MoreSection({ label, children, ...rest }: MoreSectionProps) {
  return (
    <Stack gap="1" data-slot="editor-more-section" data-testid={rest["data-testid"]}>
      {label && (
        <Text as="p" size="xs" tone="muted" className="pt-2 text-[11px] leading-4 uppercase tracking-wide">
          {label}
        </Text>
      )}
      {/* Flush with the sheet's other rows ("Wrap this line") and the label. */}
      <ListRowGroup variant="plain" className="[&_[data-slot=list-row]]:px-0">
        {children}
      </ListRowGroup>
    </Stack>
  );
}

/**
 * An action row in More closes More before it acts, as a menu item does, so a
 * dialog it opens is never under the (inert) More panel. More has several hosts
 * (the touch toolbar's sheet and popover, the tablet tool, the LED editor), so
 * this asks whichever popup holds the row to close, with the Escape every one
 * of them honours, and acts on the next frame, after the popup has let go.
 */
export function closeMoreThen(event: SyntheticEvent, action: () => void) {
  const inPopup = (event.currentTarget as HTMLElement).closest(
    '[data-slot="popover-content"], [data-slot="sheet-content"], [role="dialog"]',
  );
  if (inPopup) {
    event.currentTarget.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    requestAnimationFrame(action);
  } else action();
}
