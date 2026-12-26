"use client";

import {
  BoardSelector,
  type BoardSelectorHubStatus,
  Sidebar,
  type SidebarLinkProps,
  type SidebarNavItem,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useCurrentBoard } from "@/components/current-board-context";
import { useGlobalAiPanel } from "@/components/global-ai-panel-context";
import { boardGeometry, boardMeta } from "@/components/home/home-board";
import { MoreSheetExtras } from "@/components/more-sheet";
import { readStoredCollapsed, useSidebar } from "@/components/sidebar-context";
import { SidebarSettingsMenu } from "@/components/sidebar-settings-menu";
import { ViewTransitionLink } from "@/components/view-transition-link";
import { isUntouchedPlaceholder } from "@/components/wizard/default-board";
import { useAppBadge } from "@/hooks/use-app-badge";
import { useAvailableUpdate } from "@/hooks/use-available-update";
import { useBelowRail, useRailAutoCollapse, useRailBreakpoint } from "@/hooks/use-below-rail";
import { queryKeys, useBoardSettings, usePrefetchPagesData, useStatus } from "@/hooks/use-board";
import { useDisplaysNeedingALook } from "@/hooks/use-displays-needing-a-look";
import { useHubLine } from "@/hooks/use-hub-connection";
import { usePathname } from "@/hooks/use-router";
import { useTranslations } from "@/i18n/translations";
import { type AISettings, api } from "@/lib/api";
import { isChromelessPath, isPageEditorPath } from "@/lib/chromeless";
import { MAX_APP_WIDTH, SIDEBAR_INSET } from "@/lib/layout-constants";
import { integrationsNeedingAttention, isNavItemActive, type NavItemDef, navItemsFor } from "@/lib/nav-items";

type SwitcherWords = Record<BoardSelectorHubStatus, string>;

/**
 * The status the switcher's line draws, and the words for it. The kit's line
 * knows only hub states, so a selected display that needs a look borrows the
 * danger state with its own words ("Needs a look").
 */
export function switcherLine({
  hubStatus,
  selectedNeedsALook,
  words,
  needsALookWord,
}: {
  hubStatus: BoardSelectorHubStatus | undefined;
  selectedNeedsALook: boolean;
  words: SwitcherWords;
  needsALookWord: string;
}): { status: BoardSelectorHubStatus | undefined; words: SwitcherWords } {
  if (!selectedNeedsALook || hubStatus === "unreachable") return { status: hubStatus, words };
  return { status: "unreachable", words: { ...words, unreachable: needsALookWord } };
}

/**
 * App wiring around the design system's presentational <Sidebar> — routes,
 * i18n labels, board context, collapse persistence and the AI feature flag
 * all live here; every pixel lives in @fiestaboard/ui.
 */
export function NavigationSidebar() {
  const railBreakpoint = useRailBreakpoint();
  const pathname = usePathname();
  const prefetchPages = usePrefetchPagesData();
  const { collapsed, transitioning, toggle, setCollapsed, onTransitionEnd } = useSidebar();
  // The editor holds the icon rail for the visit (D1, BB-E-3); a toggle made
  // there persists, so it becomes the global choice.
  const inTabletBand = useRailAutoCollapse(setCollapsed, readStoredCollapsed, isPageEditorPath(pathname));
  // In the tablet band the collapse toggle is a session choice: it must not
  // overwrite the reader's wide-screen preference (DD-W46).
  const onToggleCollapsed = inTabletBand ? () => setCollapsed(!collapsed, { persist: false }) : toggle;
  const t = useTranslations("navigation");
  const tMenu = useTranslations("settingsMenu");
  const { isOpen: aiPanelOpen, open: openAiPanel } = useGlobalAiPanel();
  const { boards, currentBoardId, setCurrentBoardId } = useCurrentBoard();

  // The chromeless early-return below runs AFTER hooks, so these queries
  // must be gated too or the TV viewer fires them (authenticated, 401 +
  // retries on every wall-display load).
  const chromeless = isChromelessPath(pathname);

  const { data: aiSettings } = useQuery<AISettings>({
    queryKey: ["ai-settings"],
    queryFn: () => api.getAiSettings(),
    enabled: !chromeless,
  });
  const hasAiProviders = (aiSettings?.enabled ?? false) && (aiSettings?.providers?.length ?? 0) > 0;

  // Decided here, once, because `menuNotice` is one prop for both
  // breakpoints: the Sidebar hands it back to the rail's account trigger and
  // puts it on the mobile hamburger itself. The "Update to X.Y.Z" item was
  // always in the menu; nothing on the closed button said to open it.
  const updateAvailable = useAvailableUpdate({ enabled: !chromeless });

  // The Integrations badge (07a "ONE BADGE, ONE STORY"). Same cache key as
  // the Integrations page, so visiting it refreshes the badge for free.
  const { data: pluginList } = useQuery({
    queryKey: ["plugins"],
    queryFn: api.listPlugins,
    staleTime: 60_000,
    enabled: !chromeless,
  });
  const needsAttention = integrationsNeedingAttention(pluginList?.plugins);
  const attentionPlugins =
    pluginList?.plugins
      .filter((plugin) => (plugin.plugin_type ?? "data") === "data" && plugin.enabled && !plugin.configured)
      .map((plugin) => plugin.id)
      .sort()
      .join(",") ?? "";
  useAppBadge(
    chromeless || (!updateAvailable && !needsAttention) ? "" : `${updateAvailable ?? ""}:${attentionPlugins}`,
  );

  // Below 768px the tab bar is the nav (WEB-01/02). It and the rail are one
  // Sidebar, but they list different things: the bar has no row for nested
  // Collections, and its More drawer holds the Hub group instead of the
  // account menu (07a `308:36070`).
  const belowRail = useBelowRail();
  const chrome = belowRail ? "bottom-nav" : "rail";

  // The hub line under the switcher (WEB-09, slice 2.3): "host · Online /
  // Remote / Can't reach". The same source as the More drawer's foot line
  // (useHubLine). The switcher renders with two or more boards, or with no
  // display yet (below), so a single real display adds no status poll for it.
  const tHub = useTranslations("statusBanners");
  // 07e `343:65200` / `343:66216`: with no display yet (none, or only the
  // untouched placeholder) the switcher stays and reads "No displays yet"
  // over the hub line (BB-FH-10).
  const tNone = useTranslations("wizard.noDisplays");
  // Only from a loaded board list: one that failed or is loading is not "no
  // displays" (same query and cache key as the board context).
  const { data: boardSettings } = useBoardSettings({ enabled: !chromeless });
  const settledBoards = boardSettings?.boards;
  const noDisplays = !!settledBoards && settledBoards.length <= 1 && settledBoards.every(isUntouchedPlaceholder);
  const showSwitcher = boards.length > 1 || noDisplays;
  const { host: hubHost, status: hubStatus } = useHubLine({ enabled: !chromeless && showSwitcher });
  // The hub line says how the hub is reached; each display's own trouble is
  // its dot and words in the switcher, by the Displays list's rules (BB-A-10).
  const tFleet = useTranslations("displays.fleet");
  const needsALook = useDisplaysNeedingALook(boards, { enabled: !chromeless && boards.length > 1 });
  const flagged = [...needsALook].sort().join(",");
  // Each display's second line, "Flagship 22 × 6 · Pizza Special" (07a
  // `310:34278`, BB-A-11): its type and size, then the page the shared status
  // poll says it shows. The page names share the Pages cache.
  const switcher = !chromeless && boards.length > 1;
  const { data: status } = useStatus({ enabled: switcher });
  const { data: pages } = useQuery({ queryKey: queryKeys.pages, queryFn: api.getPages, enabled: switcher });
  const selectorBoards = useMemo(
    () =>
      boards.map((board) => {
        const page = pages?.pages.find((item) => item.id === status?.boards?.[board.id]?.active_page_id)?.name;
        const description = [boardMeta(board, boardGeometry(board)), page].filter(Boolean).join(" · ");
        return needsALook.has(board.id)
          ? { ...board, description, status: "error" as const }
          : { ...board, description };
      }),
    // `needsALook` is a fresh Set each render; `flagged` is its stable value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [boards, flagged, status, pages],
  );
  const noDisplaysId = boards[0]?.id ?? "no-displays";

  // Hide the sidebar on chrome-less screens: auth screens (the user isn't
  // navigating anywhere until they sign in) and the FiestaPanel TV viewer
  // (a wall display must never grow app chrome).
  if (chromeless) return null;
  // Below the rail the page editor's own header and toolbar replace the phone
  // header and tab bar (Figma 57:64661; BB-B-17).
  if (belowRail && isPageEditorPath(pathname)) return null;

  const toNavItem = (item: NavItemDef): SidebarNavItem => ({
    key: item.key,
    href: item.href,
    icon: item.icon,
    label: t(item.key),
    external: item.external,
    // Collections indented inside Pages and the primary/secondary hairline
    // (07a `302:20841`, BB-FS-2). The rail draws both; the tab bar lists
    // nested rows first in More (navItemsFor) and never draws a hairline.
    // In More it is a row like the others (no rail indent).
    nested: chrome === "rail" && Boolean(item.nestedUnder),
    separatorBefore: item.separatorBefore,
    active: isNavItemActive(item, pathname, chrome),
    onPrefetch: !item.external && item.href === "/pages" ? prefetchPages : undefined,
    badge:
      item.key === "integrations" && needsAttention > 0
        ? { count: needsAttention, label: t("needsAttention", { count: needsAttention }) }
        : undefined,
  });

  const renderLink = ({ children, ...props }: SidebarLinkProps) => (
    <ViewTransitionLink {...props}>{children}</ViewTransitionLink>
  );

  // The line under the switcher and the dot on its trigger read one source
  // (A22): while the selected display needs a look, the line says so with
  // the danger dot instead of a green "host · Online" under a red dot. A hub
  // that cannot be reached still says that first: it is the bigger trouble.
  const line = switcherLine({
    hubStatus,
    selectedNeedsALook: !noDisplays && needsALook.has(currentBoardId),
    words: { online: tHub("hubOnline"), remote: tHub("hubRemote"), unreachable: tHub("hubUnreachable") },
    needsALookWord: tFleet("attention"),
  });
  const boardSelectorLabels = {
    boardSelector: t("boardSelector"),
    selectBoard: t("selectBoard"),
    unnamedBoard: t("unnamedBoard"),
    boardError: tFleet("attention"),
    hubStatus: line.words,
  };

  return (
    <Sidebar
      labels={{
        mainNavigation: t("mainNavigation"),
        primaryNavigation: t("primaryNavigation"),
        navigationMenu: t("navigationMenu"),
        openMenu: t("openMenu"),
        closeMenu: t("closeMenu"),
        expandSidebar: t("expandSidebar"),
        collapseSidebar: t("collapseSidebar"),
        aiAssistant: t("aiAssistant"),
        more: t("more"),
      }}
      // Below 768px a tab bar (Home · Pages · Schedule · Displays · More);
      // from 768px the rail. MainContent takes the same breakpoint.
      variant="bottom-nav"
      railBreakpoint={railBreakpoint}
      items={navItemsFor(chrome).map(toNavItem)}
      renderLink={renderLink}
      collapsed={collapsed}
      transitioning={transitioning}
      onToggleCollapsed={onToggleCollapsed}
      onTransitionEnd={onTransitionEnd}
      ai={hasAiProviders ? { active: aiPanelOpen, onOpen: openAiPanel } : undefined}
      // The gear left of the assistant: a one-click shortcut. Settings has a
      // row in the list now (WEB-01), and the row is what says "you are
      // here" (07e `318:46000` draws the gear unlit on /settings), so the
      // gear never lights.
      settings={{ href: "/settings", label: t("settings") }}
      boardSelector={
        showSwitcher ? (
          <BoardSelector
            boards={noDisplays ? [{ id: noDisplaysId, name: tNone("switcher") }] : selectorBoards}
            value={noDisplays ? noDisplaysId : currentBoardId}
            onChange={setCurrentBoardId}
            labels={boardSelectorLabels}
            collapsed={collapsed}
            host={hubHost}
            status={line.status}
          />
        ) : undefined
      }
      mobileBoardSelector={
        showSwitcher ? (
          <BoardSelector
            boards={noDisplays ? [{ id: noDisplaysId, name: tNone("switcher") }] : selectorBoards}
            value={noDisplays ? noDisplaysId : currentBoardId}
            onChange={setCurrentBoardId}
            labels={boardSelectorLabels}
            variant="mobileHeader"
            host={hubHost}
            status={line.status}
          />
        ) : undefined
      }
      // The rail's footer is the account menu. On a phone the same slot is
      // the foot of the More drawer, which 07a fills with FiestaBot and the
      // Hub group; the account rows (sign out, theme, About) live in
      // Settings › Account and Appearance there.
      // `notice` is `menuNotice` coming back; forwarded, not recomputed.
      renderSettingsMenu={({ variant, collapsed: isCollapsed, notice, closeMenu }) =>
        variant === "mobile" ? (
          <MoreSheetExtras ai={hasAiProviders ? { onOpen: openAiPanel } : undefined} closeMenu={closeMenu} />
        ) : (
          <SidebarSettingsMenu variant={variant} collapsed={isCollapsed} notice={notice} onSelect={closeMenu} />
        )
      }
      menuNotice={updateAvailable ? tMenu("updateAvailable") : undefined}
      maxWidth={MAX_APP_WIDTH}
      sidebarInset={SIDEBAR_INSET}
    />
  );
}
