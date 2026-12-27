/**
 * The name the rail's account trigger showed last, kept in this browser so
 * the next page load can draw it before `/auth/status` answers (A22). Without
 * it the trigger read "More" (the no-account word) for that moment and then
 * turned into the username: a flicker on every load.
 *
 * Holds only the username, which the signed-in user already sees on screen;
 * sign out forgets it (lib/pwa/sign-out.ts).
 */
const KEY = "fiestaboard:last-account-name";

/** The last name shown, or `null`: nobody, auth off, or never stored. */
export function readLastAccountName(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Remember *name* for the next load; `null` forgets it. */
export function writeLastAccountName(name: string | null): void {
  try {
    if (name) window.localStorage.setItem(KEY, name);
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage off (private mode, quota): the flicker comes back, nothing breaks.
  }
}
