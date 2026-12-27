/**
 * Focus the next screen's h1 after a programmatic move (WCAG 2.4.3).
 *
 * A save that navigates away, or the setup wizard handing back to the app,
 * unmounts the control that had focus, and focus falls to <body>: a keyboard
 * or screen-reader user is left at the top of nothing. Call this just before
 * (or as) the move starts. It waits for an h1 that is not the one on screen
 * now — the router renders the next route a beat later — and focuses it,
 * making it programmatically focusable (`tabindex="-1"`) if it is not.
 *
 * It only acts if focus really was lost: if the user has already put focus
 * somewhere by the time the heading appears, it is left there. A visually
 * hidden h1 is passed over for a visible one so the focus ring has somewhere
 * to show; it is used only when no visible one appeared.
 *
 * Returns a cancel function.
 */
export function focusNextPageHeading({ timeoutMs = 3000 }: { timeoutMs?: number } = {}): () => void {
  if (typeof document === "undefined") return () => {};
  const before = new Set<Element>(document.querySelectorAll("h1"));
  const deadline = Date.now() + timeoutMs;
  let frame = 0;
  let cancelled = false;

  const lost = () => {
    const active = document.activeElement;
    return !active || active === document.body || !active.isConnected;
  };

  const pick = (): HTMLElement | null => {
    const fresh = [...document.querySelectorAll<HTMLElement>("h1")].filter((h) => !before.has(h));
    return fresh.find((h) => !h.classList.contains("sr-only")) ?? fresh[0] ?? null;
  };

  const tick = () => {
    if (cancelled) return;
    const heading = pick();
    if (heading) {
      if (lost()) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
      return;
    }
    if (Date.now() < deadline) frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);

  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
  };
}
