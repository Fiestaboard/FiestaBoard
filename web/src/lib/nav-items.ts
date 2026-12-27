import {
  Award,
  Bot,
  Calendar,
  CircleHelp,
  FileText,
  GalleryHorizontalEnd,
  Globe,
  Home,
  Monitor,
  Puzzle,
  Server,
  Settings,
  Wifi,
} from "lucide-react";

import type { PluginInfo } from "@/lib/api";

/**
 * The FiestaBoard information architecture (slice 2.1; WEB-01/02/14; Figma 07
 * `53:143037`, 07a `308:36070`). One list, read by the rail, the bottom tab
 * bar and its More drawer, so the three can never disagree on order.
 *
 *   Home · Pages (▸ Collections) · Schedule · Displays │ Integrations ·
 *   Staff Picks · Settings · Help & Docs
 *
 * The first four are the phone's tab bar; the rest are what More holds, in
 * CANON order (FLOW-DESIGNER-BRIEF "More group order").
 */

export type NavKey =
  "home" | "pages" | "collections" | "schedule" | "displays" | "integrations" | "picks" | "settings" | "helpDocs";

export interface NavItemDef {
  key: NavKey;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  external?: boolean;
  /**
   * A destination that lives inside another (Collections inside Pages). The
   * rail lists it under its parent; the tab bar has no tab for it, so there
   * it leads More (which lights for it).
   */
  nestedUnder?: NavKey;
  /**
   * The rail's one hairline sits above this row: the break between the
   * primary destinations and the rest (07a "Divider · primary / secondary",
   * BB-FS-2). The rail draws it; the tab bar has no use for it.
   */
  separatorBefore?: boolean;
}

export const HELP_DOCS_URL = "https://fiestaboard.app/docs/intro";

export const NAV_ITEMS: readonly NavItemDef[] = [
  { key: "home", href: "/", icon: Home },
  { key: "pages", href: "/pages", icon: FileText },
  { key: "collections", href: "/collections", icon: GalleryHorizontalEnd, nestedUnder: "pages" },
  { key: "schedule", href: "/schedule", icon: Calendar },
  { key: "displays", href: "/displays", icon: Monitor },
  { key: "integrations", href: "/integrations", icon: Puzzle, separatorBefore: true },
  { key: "picks", href: "/picks", icon: Award },
  { key: "settings", href: "/settings", icon: Settings },
  { key: "helpDocs", href: HELP_DOCS_URL, icon: CircleHelp, external: true },
];

/** Which chrome is drawing the list: the rail (≥768px) or the phone's tab bar. */
export type NavChrome = "rail" | "bottom-nav";

/** FiestaUI's tab bar shows the first four items as tabs and the rest in More. */
const BOTTOM_NAV_TABS = 4;

/**
 * The items a chrome shows, in order. The tab bar's first four are its tabs
 * and the rest are More; a nested destination has no tab, so it leads More
 * (review 2026-12: dropping it left Collections unreachable below 768px —
 * Pages shows no Collections entry). Its parent's tab still lights for it.
 */
export function navItemsFor(chrome: NavChrome): NavItemDef[] {
  if (chrome === "rail") return [...NAV_ITEMS];
  const top = NAV_ITEMS.filter((item) => !item.nestedUnder);
  const nested = NAV_ITEMS.filter((item) => item.nestedUnder);
  return [...top.slice(0, BOTTOM_NAV_TABS), ...nested, ...top.slice(BOTTOM_NAV_TABS)];
}

function ownsPath(href: string, pathname: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}

/**
 * Whether `item` is where the reader is. Each destination lights only itself:
 * a nested one is in More on the tab bar (navItemsFor), so lighting its parent
 * too showed two current places (review 2026-12).
 */
export function isNavItemActive(item: NavItemDef, pathname: string, _chrome: NavChrome): boolean {
  if (item.external) return false;
  return ownsPath(item.href, pathname);
}

/**
 * The Integrations badge (07a "ONE BADGE, ONE STORY"): installed data
 * integrations that are switched on but not set up. Outputs and transitions
 * have no setup of their own to finish, so they never count.
 */
export function integrationsNeedingAttention(plugins: readonly PluginInfo[] | undefined): number {
  if (!plugins) return 0;
  return plugins.filter((p) => (p.plugin_type ?? "data") === "data" && p.enabled && !p.configured).length;
}

/**
 * Settings › Hub group (07e §1; 07a More sheet). The settings that belong to
 * the hub rather than to you, in Figma order. `section` is the
 * `/settings/:section` slug.
 */
export interface HubSettingsLink {
  section: "network" | "ai-provider" | "system" | "language-time";
  icon: React.ComponentType<{ className?: string }>;
}

export const HUB_SETTINGS_LINKS: readonly HubSettingsLink[] = [
  { section: "network", icon: Wifi },
  { section: "ai-provider", icon: Bot },
  { section: "system", icon: Server },
  { section: "language-time", icon: Globe },
];
