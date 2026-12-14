"use client";

// The phone's Canvases surface (canvas stage A1, spec "Phone: layout by rule"
// M1; Figma 4.11, 4.17, 4.19, 4.20): a merged 52 px header, the stage, a short
// sheet that never covers it, and the 64 px canvas bar above the safe area.
// The stage takes what is left, at least 240; the sheet (120 one row, 172 the
// peek, at most 40%) gives way first. Until the stage has their replacements,
// the old editors open as a full-height sheet over the stage (R2).

import { Box, Button, cn } from "@fiestaboard/ui";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useMainContentLeft } from "@/hooks/use-main-content-left";
import { useTranslations } from "@/i18n/translations";

export const PHONE_HEADER = 52;
export const PHONE_BAR = 64;
export const MIN_STAGE = 240;
export const SHEET_ROW = 120;
export const SHEET_PEEK = 172;
/** The sheet's cap, as a share of the viewport. */
export const SHEET_CAP = 0.4;

/** `cap`: the Layers sheet and the inspector's More (A2), at the 40% cap; the stage keeps 240. */
export type PhoneSheet = "none" | "row" | "peek" | "cap";

/** The stage's and sheet's heights at *viewport* (the visual viewport) above a *safeArea* inset. */
export function phoneLayout({ viewport, safeArea, sheet }: { viewport: number; safeArea: number; sheet: PhoneSheet }): {
  stage: number;
  sheet: number;
} {
  const room = viewport - PHONE_HEADER - PHONE_BAR - safeArea;
  const cap = Math.floor(viewport * SHEET_CAP);
  if (sheet === "cap") {
    // As tall as the cap allows while the stage keeps its 240; never under one row.
    const height = Math.max(SHEET_ROW, Math.min(cap, room - MIN_STAGE));
    return { stage: room - height, sheet: height };
  }
  let height = sheet === "peek" ? SHEET_PEEK : sheet === "row" ? SHEET_ROW : 0;
  height = Math.min(height, cap);
  // The sheet gives way first: one row before the stage drops below 240.
  if (height > SHEET_ROW && room - height < MIN_STAGE) height = SHEET_ROW;
  return { stage: room - height, sheet: height };
}

/** B (4.13, 4.14): the input row while text is typed, the keyboard's place the variable list takes, the stage over a search. */
export const INPUT_ROW = 56;
export const KEYBOARD_PLACE = 336;
export const SEARCH_STAGE = 160;

/** Text being typed on the phone: `typing` (the input row), `list` (variables in the keyboard's place), `search` (the keyboard back, over the list). */
export type PhoneTextMode = "typing" | "list" | "search";

/**
 * The stage's and sheet's heights while text is typed: no header, switch or
 * bar; *viewport* is the visual viewport (the keyboard, when up, already out
 * of it). The stage keeps its zoom whatever its height (lesson 2).
 */
export function phoneTextLayout({
  viewport,
  safeArea,
  mode,
  keyboard,
}: {
  viewport: number;
  safeArea: number;
  mode: PhoneTextMode;
  keyboard: boolean;
}): { stage: number; sheet: number } {
  const room = viewport - (keyboard ? 0 : safeArea);
  // The list while the keyboard is still leaving: the typing layout until it has gone, so the
  // stage never drops to a sliver in between (FABLE-2711 must-fix 2).
  if (mode === "list" && keyboard) return { stage: room - INPUT_ROW, sheet: INPUT_ROW };
  if (mode === "search") return { stage: SEARCH_STAGE, sheet: room - SEARCH_STAGE };
  if (mode === "list") {
    const list = Math.min(KEYBOARD_PLACE, Math.floor(room * 0.6));
    return { stage: room - INPUT_ROW - list, sheet: INPUT_ROW + list };
  }
  return { stage: room - INPUT_ROW, sheet: INPUT_ROW };
}

/** The visual viewport's height (the keyboard and browser bars excluded), and the safe area under it. */
function useViewport(): { height: number; safeArea: number; tallest: number } {
  const probe = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState(() => {
    const height = typeof window === "undefined" ? 844 : (window.visualViewport?.height ?? window.innerHeight);
    return { height, safeArea: 0, tallest: height };
  });
  useEffect(() => {
    const element = document.createElement("div");
    element.style.cssText =
      "position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)";
    document.body.appendChild(element);
    probe.current = element;
    const read = () =>
      setState((current) => {
        const height = Math.round(window.visualViewport?.height ?? window.innerHeight);
        return {
          height,
          safeArea: Math.round(parseFloat(getComputedStyle(element).paddingBottom) || 0),
          // The tallest it has been: the keyboard takes it well under that.
          tallest: Math.max(current.tallest, height),
        };
      });
    read();
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", read);
    window.addEventListener("resize", read);
    return () => {
      viewport?.removeEventListener("resize", read);
      window.removeEventListener("resize", read);
      element.remove();
    };
  }, []);
  return state;
}

export function CanvasPhoneShell({
  header,
  stage,
  sheet,
  sheetKind,
  bar,
  interim,
  interimOpen,
  onCloseInterim,
  textMode = null,
}: {
  /** The merged header row: ←, Text | Canvases, Save, Show now. */
  header: ReactNode;
  stage: ReactNode;
  /** The short sheet under the stage. */
  sheet: ReactNode;
  sheetKind: PhoneSheet;
  bar: ReactNode;
  /** The existing editors (the canvases panel), shown as a full-height sheet over the stage while one is open. */
  interim: ReactNode;
  interimOpen: boolean;
  onCloseInterim: () => void;
  /** B: text is being typed: the header, switch and bar go, and `sheet` is the input row (and the variable list). */
  textMode?: PhoneTextMode | null;
}) {
  const t = useTranslations("canvasStage");
  const left = useMainContentLeft();
  const { height, safeArea, tallest } = useViewport();
  // The keyboard is up when the visual viewport has dropped well under the tallest it has been.
  const keyboard = height < tallest - 100;
  const layout = textMode
    ? phoneTextLayout({ viewport: height, safeArea, mode: textMode, keyboard })
    : phoneLayout({ viewport: height, safeArea, sheet: sheetKind });
  // Opening a sheet moves focus into it, onto its way back.
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (interimOpen) closeRef.current?.focus({ preventScroll: true });
  }, [interimOpen]);
  return (
    <Box
      data-slot="canvas-phone-shell"
      data-stage-height={layout.stage}
      data-text-mode={textMode ?? undefined}
      className="fixed top-0 right-0 z-[var(--z-mobile-menu)] flex flex-col overflow-hidden bg-background"
      style={{ left, height }}
    >
      <Box
        data-slot="canvas-phone-header"
        className="flex shrink-0 items-center gap-1.5 border-b px-2"
        style={{ height: PHONE_HEADER }}
        hidden={!!textMode || undefined}
      >
        {header}
      </Box>
      <Box className="relative flex min-h-0 flex-1 flex-col">
        <Box
          data-slot="canvas-phone-stage"
          className="flex min-h-0 flex-col"
          style={{ height: layout.stage }}
          // Under the interim sheet nothing is reachable by Tab or a screen reader.
          inert={interimOpen || undefined}
        >
          {stage}
        </Box>
        {layout.sheet > 0 && (
          <Box
            inert={interimOpen || undefined}
            data-slot="canvas-phone-sheet"
            className={cn("shrink-0 overflow-y-auto border-t bg-background", textMode ? "p-0" : "px-3 py-2")}
            style={{ height: layout.sheet }}
          >
            {sheet}
          </Box>
        )}
        {/* R2: the old editors, full height over the stage, with a way back to it. Kept
            mounted while closed, so the panel keeps its tabs and drafts. */}
        <Box
          data-slot="canvas-interim-sheet"
          hidden={!interimOpen}
          role="dialog"
          aria-modal="true"
          aria-label={t("interimLabel")}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            onCloseInterim();
          }}
          className={cn("absolute inset-0 z-10 flex flex-col bg-background", !interimOpen && "hidden")}
        >
          <Box className="flex shrink-0 items-center justify-end border-b px-2 py-1">
            <Button ref={closeRef} variant="ghost" className="min-h-11 gap-1.5" onClick={onCloseInterim}>
              <X aria-hidden="true" />
              {t("backToStage")}
            </Button>
          </Box>
          <Box className="min-h-0 flex-1 overflow-y-auto px-3 py-3">{interim}</Box>
        </Box>
      </Box>
      <Box
        className="shrink-0"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        hidden={!!textMode || undefined}
      >
        {bar}
      </Box>
    </Box>
  );
}
