"use client";

import { Box, Tooltip, TooltipContent, TooltipTrigger } from "@fiestaboard/ui";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** As long as a kit tooltip takes to open. */
const OPEN_DELAY_MS = 600;

/**
 * Says why a toolbar button is disabled when it is hovered, as Word says
 * "Nothing to undo" (W-12, W4-A). A disabled button gets `pointerover` but no
 * mouse events, so a tooltip on the button itself never opens; this listens on
 * the document (no wrapper, so the toolbar's layout and DOM stay the kit's)
 * and opens a kit tooltip at the button's place. `reasons` maps a disabled
 * button's accessible name (its aria-label, else its text) to what the tooltip
 * says. Until the kit's toolbar can do this itself (KIT-ASKS: tooltips on
 * disabled buttons).
 */
export function DisabledToolReasons({ reasons }: { reasons: Record<string, string> }) {
  const [shown, setShown] = useState<{ rect: DOMRect; text: string } | null>(null);
  const reasonsRef = useRef(reasons);
  useEffect(() => {
    reasonsRef.current = reasons;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hovered: Element | null = null;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      hovered = null;
      setShown(null);
    };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const button = event.target instanceof Element ? event.target.closest("button:disabled") : null;
      if (button === hovered) return;
      const name = button && (button.getAttribute("aria-label") ?? button.textContent ?? "").trim();
      const text = name ? reasonsRef.current[name] : undefined;
      if (!button || !text) {
        if (hovered) clear();
        return;
      }
      clear();
      hovered = button;
      timer = setTimeout(() => setShown({ rect: button.getBoundingClientRect(), text }), OPEN_DELAY_MS);
    };
    // The pointer left the window.
    const onOut = (event: PointerEvent) => {
      if (event.relatedTarget === null && hovered) clear();
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("pointerdown", clear);
    window.addEventListener("scroll", clear, true);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("pointerdown", clear);
      window.removeEventListener("scroll", clear, true);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!shown) return null;
  // On the body: a toolbar ancestor can be the containing block of a fixed box.
  return createPortal(
    <Tooltip open>
      <TooltipTrigger asChild>
        <Box
          aria-hidden="true"
          data-slot="disabled-tool-anchor"
          className="pointer-events-none fixed"
          style={{ left: shown.rect.left, top: shown.rect.top, width: shown.rect.width, height: shown.rect.height }}
        />
      </TooltipTrigger>
      <TooltipContent>{shown.text}</TooltipContent>
    </Tooltip>,
    document.body,
  );
}
