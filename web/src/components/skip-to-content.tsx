"use client";

import { SkipToContent as UISkipToContent } from "@fiestaboard/ui";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useTranslations } from "@/i18n/translations";

/**
 * "Skip to content", kept the first thing in <body> (WCAG 2.4.1, 2.4.3).
 *
 * Rendered in place it sat behind the kit Sidebar's phone tab bar, which the
 * Sidebar portals into <body> and which landed ahead of it: on a phone the
 * first five Tabs went through Home, Pages, Schedule, Displays and More, and
 * axe saw the link outside every landmark because real links preceded it. It
 * now renders into a container of its own at the very start of <body>.
 * TODO(FiestaUI): drop this once the Sidebar stops portalling ahead of it.
 */
export function SkipToContent() {
  const t = useTranslations("navigation");
  const [host] = useState(() => {
    if (typeof document === "undefined") return null;
    const element = document.createElement("div");
    element.setAttribute("data-slot", "skip-to-content-host");
    return element;
  });
  useLayoutEffect(() => {
    if (!host) return;
    document.body.prepend(host);
    return () => host.remove();
  }, [host]);
  return host ? createPortal(<UISkipToContent label={t("skipToMainContent")} />, host) : null;
}
