import type { KeyboardEvent } from "react";

/**
 * F6-8 (FABLE-WALK-6): a segmented control (`Rich | Plain`, `Names | Values`)
 * is one Tab stop, as the toolbar is: the pressed segment takes Tab, the
 * arrows move between segments, and Enter or Space presses the one focused.
 * Two radio-like groups were four of the 27 Tab stops before the template.
 *
 * Put {@link onRovingKeyDown} on the group and {@link rovingTabIndex} on each
 * segment button.
 */
export function rovingTabIndex(pressed: boolean): 0 | -1 {
  return pressed ? 0 : -1;
}

const KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Moves focus between the group's enabled buttons; wraps at the ends. */
export function onRovingKeyDown(event: KeyboardEvent<HTMLElement>): void {
  if (!KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")].filter(
    (button) => !button.disabled,
  );
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at === -1 || buttons.length < 2) return;
  event.preventDefault();
  const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
  const step = event.key === "ArrowUp" || event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 1;
  const next =
    event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (at + step + buttons.length) % buttons.length;
  buttons[next].focus();
}
