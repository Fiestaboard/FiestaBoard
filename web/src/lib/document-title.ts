import { useEffect } from "react";

/**
 * The tab title (WCAG 2.4.2; X-15). The root sets the app's localized default
 * on boot and on every language change; a route that knows where the reader is
 * ("Pages · FiestaBoard") sets its own, which wins until that route unmounts.
 * Kept here rather than in either effect so the order the effects run in (the
 * root's runs after its children's) cannot decide which title shows.
 */
let appTitle = "FiestaBoard";
let routeTitle: string | null = null;

function apply() {
  if (typeof document !== "undefined") document.title = routeTitle ?? appTitle;
}

/** The app's default title (the root's localized `metadata.appTitle`). */
export function setAppTitle(title: string): void {
  appTitle = title;
  apply();
}

/** This route's title while it is mounted; null leaves the app's default. */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    routeTitle = title;
    apply();
    return () => {
      routeTitle = null;
      apply();
    };
  }, [title]);
}
