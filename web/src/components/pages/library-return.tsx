"use client";

import { createContext, type MutableRefObject, useCallback, useContext, useEffect, useRef } from "react";

/** Where the library was when a card opened the editor (X-10). */
interface LibraryReturn {
  pageId: string;
  scrollY: number;
}

/**
 * Held by the Pages section, which stays mounted between the library and the
 * editor and unmounts when the reader leaves Pages: a later visit from the
 * sidebar starts at the top, only Back from the editor comes back to the card.
 */
const LibraryReturnContext = createContext<MutableRefObject<LibraryReturn | null> | null>(null);

export function LibraryReturnProvider({ children }: { children: React.ReactNode }) {
  const ref = useRef<LibraryReturn | null>(null);
  return <LibraryReturnContext.Provider value={ref}>{children}</LibraryReturnContext.Provider>;
}

/** Call as a card opens the editor: remembers the card and the scroll position. */
export function useRememberLibraryReturn(): (pageId: string) => void {
  const ref = useContext(LibraryReturnContext);
  return useCallback(
    (pageId: string) => {
      if (ref) ref.current = { pageId, scrollY: window.scrollY };
    },
    [ref],
  );
}

const WAIT_MS = 3000;

/** How long the card holds its place on screen while the previews above it redraw. */
const HOLD_MS = 2000;

/**
 * Back in the library: once the card is drawn (the grid loads lazily), scroll
 * back to where the reader was, centre the card if that no longer shows it
 * (its neighbours may have changed), and put focus on it. For a moment after,
 * the card keeps its place on screen while the previews above it redraw and
 * change height, until the reader scrolls or types.
 */
export function useRestoreLibraryReturn(): void {
  const ref = useContext(LibraryReturnContext);
  useEffect(() => {
    const target = ref?.current;
    if (!ref || !target) return;
    const started = Date.now();
    let frame = 0;
    let release = () => {};
    const hold = (card: HTMLElement) => {
      if (typeof ResizeObserver === "undefined") return;
      const top = card.getBoundingClientRect().top;
      const observer = new ResizeObserver(() => {
        const drift = card.getBoundingClientRect().top - top;
        if (Math.abs(drift) > 1) window.scrollBy({ top: drift });
      });
      observer.observe(document.body);
      const inputs = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
      const timer = window.setTimeout(() => release(), HOLD_MS);
      release = () => {
        observer.disconnect();
        window.clearTimeout(timer);
        for (const type of inputs) window.removeEventListener(type, release);
      };
      for (const type of inputs) window.addEventListener(type, release, { passive: true });
    };
    const attempt = () => {
      const card = document.querySelector<HTMLElement>(`[data-section-item="${CSS.escape(target.pageId)}"]`);
      if (!card) {
        if (Date.now() - started < WAIT_MS) frame = requestAnimationFrame(attempt);
        else ref.current = null;
        return;
      }
      // Spent only once it lands, so a re-run effect (Strict Mode) still finds it.
      ref.current = null;
      window.scrollTo({ top: target.scrollY });
      const rect = card.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) card.scrollIntoView({ block: "center" });
      card.focus({ preventScroll: true });
      hold(card);
    };
    attempt();
    return () => {
      cancelAnimationFrame(frame);
      release();
    };
  }, [ref]);
}
