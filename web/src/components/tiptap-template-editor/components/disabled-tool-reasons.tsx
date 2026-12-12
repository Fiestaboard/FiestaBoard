"use client";

import { Box, Tooltip, TooltipContent, TooltipTrigger } from "@fiestaboard/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** As long as a kit tooltip takes to open. */
const OPEN_DELAY_MS = 600;

/**
 * Says why a toolbar button is disabled when it is hovered, as Word says
 * "Nothing to undo" (W-12, W4-A). A disabled button gets `pointerover` but no
 * mouse events, so a tooltip on the button itself never opens; this listens
 * on a layout-free wrapper instead and opens one at the button's place.
 * `reasons` maps a disabled button's accessible name (its aria-label, else its
 * text) to what the tooltip says. Until the kit's toolbar can do this itself
 * (KIT-ASKS: tooltips on disabled buttons).
 */
export function DisabledToolReasons({ reasons, children }: { reasons: Record<string, string>; children: ReactNode }) {
  const [shown, setShown] = useState<{ rect: DOMRect; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hovered = useRef<Element | null>(null);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    hovered.current = null;
    setShown(null);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <Box
      className="contents"
      onPointerOver={(event) => {
        if (event.pointerType === "touch") return;
        const button = (event.target as Element).closest?.("button:disabled");
        if (button === hovered.current) return;
        clear();
        const name = button && (button.getAttribute("aria-label") ?? button.textContent ?? "").trim();
        const text = name ? reasons[name] : undefined;
        if (!button || !text) return;
        hovered.current = button;
        timer.current = setTimeout(() => setShown({ rect: button.getBoundingClientRect(), text }), OPEN_DELAY_MS);
      }}
      onPointerLeave={clear}
      onPointerDown={clear}
    >
      {children}
      {/* On the body: a toolbar ancestor can be the containing block of a fixed box. */}
      {shown &&
        createPortal(
          <Tooltip open>
            <TooltipTrigger asChild>
              <Box
                aria-hidden="true"
                data-slot="disabled-tool-anchor"
                className="pointer-events-none fixed"
                style={{
                  left: shown.rect.left,
                  top: shown.rect.top,
                  width: shown.rect.width,
                  height: shown.rect.height,
                }}
              />
            </TooltipTrigger>
            <TooltipContent>{shown.text}</TooltipContent>
          </Tooltip>,
          document.body,
        )}
    </Box>
  );
}
