"use client";

import {
  Badge,
  type BoardCellGrid,
  Box,
  Button,
  Card,
  CardContent,
  type DeviceModel,
  EmptyState,
  Flex,
  Grid,
  Skeleton,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";
import { Clock, FilePlus, GalleryHorizontalEnd, LayoutTemplate } from "lucide-react";
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { BoardSizeIndicator } from "@/components/board-size-indicator";
import { useCurrentBoard } from "@/components/current-board-context";
import { DevicePreview } from "@/components/device-preview";
import { LibraryCardStatus } from "@/components/pages/library-card-status";
import { PanelFitNote } from "@/components/panel-fit-note";
import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import Link from "@/components/smart-link";
import { StaticBoardDisplay } from "@/components/static-board-display";
import { getEffectiveBoardColor, useBoardSettings, useCollections, usePages } from "@/hooks/use-board";
import { useLocale, useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";
import type {
  BoardInstance,
  BoardLedLayout,
  Collection,
  DeviceType,
  Page,
  PagePreviewBatchEntry,
  PagePreviewResponse,
} from "@/lib/api";
import { api, isCollectionId } from "@/lib/api";
import { dimensionsOf, pagesCompatibleWithBoard } from "@/lib/board-dimensions";
import { boardForShape, isLedModel, resolveBoardModel } from "@/lib/device-preview";
import { type LibraryPageState, useLibraryPageStates } from "@/lib/library-page-state";
import { type PageLibraryQuery, selectLibraryPages } from "@/lib/page-library-query";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

// Cache key for batch previews in localStorage
const BATCH_CACHE_KEY = "fiestaboard_previews_batch";

// Type for cached preview data
interface CachedPreviewData {
  preview: PagePreviewResponse;
  pageUpdatedAt: string;
  cachedAt: string;
}

// Get all cached previews from localStorage
function getCachedPreviews(): Record<string, CachedPreviewData> {
  if (typeof window === "undefined") return {};

  try {
    const cached = localStorage.getItem(BATCH_CACHE_KEY);
    if (!cached) return {};
    return JSON.parse(cached);
  } catch (error) {
    console.error("Error reading preview cache:", error);
    return {};
  }
}

// Save all previews to localStorage
function setCachedPreviews(previews: Record<string, CachedPreviewData>): void {
  if (typeof window === "undefined") return;

  try {
    localStorage.setItem(BATCH_CACHE_KEY, JSON.stringify(previews));
  } catch (error) {
    console.error("Error writing preview cache:", error);
  }
}

// Get a single cached preview for a page
function _getCachedPreview(pageId: string, pageUpdatedAt: string): PagePreviewResponse | null {
  const allPreviews = getCachedPreviews();
  const cached = allPreviews[pageId];

  if (!cached || cached.pageUpdatedAt !== pageUpdatedAt) {
    return null;
  }

  return cached.preview;
}

// Save a single preview to localStorage
function _setCachedPreview(pageId: string, pageUpdatedAt: string, preview: PagePreviewResponse): void {
  const allPreviews = getCachedPreviews();
  allPreviews[pageId] = {
    preview,
    pageUpdatedAt,
    cachedAt: new Date().toISOString(),
  };
  setCachedPreviews(allPreviews);
}

/** A page's slot in the preview cache: its id, or `<board>::<id>` for a render asked for an LED board. */
function previewCacheKey(pageId: string, boardId: string | null): string {
  return boardId ? `${boardId}::${pageId}` : pageId;
}

// Check if a cached preview is still valid for a page
function isCacheValid(cached: CachedPreviewData | undefined, pageUpdatedAt: string): boolean {
  if (!cached) return false;
  return cached.pageUpdatedAt === pageUpdatedAt;
}

// Mini preview component for each page button - uses StaticBoardDisplay
// (zero hooks per tile) and defers rendering until the card enters the viewport.
const PageButtonPreview = memo(
  function PageButtonPreview({
    preview,
    isLoading,
    boardType = "black",
    deviceType = "flagship",
    notesWide,
    notesTall,
    gridRows,
    gridCols,
    model = null,
    ledLayout = null,
    size = "sm",
    inset,
  }: {
    preview: PagePreviewResponse | null;
    isLoading: boolean;
    /** Tile scale before the fit: a library card draws `md` so the board fills its thumbnail (BB-FP-2). */
    size?: "sm" | "md";
    /**
     * Draw the board whole, bezel and all, with at least this many pixels
     * between it and every edge of the parent slot (Z-3: one thumbnail
     * treatment, nothing runs edge to edge). The kit fits a thumbnail to its
     * width only, so a tall panel overflowed the card's 155 px thumbnail.
     */
    inset?: number;
    boardType?: "black" | "white" | null;
    deviceType?: DeviceType;
    /** The page's grid: notes for a note array, characters for a panel. */
    notesWide?: number;
    notesTall?: number;
    gridRows?: number;
    gridCols?: number;
    /** The current board's device model, when the page fits that board: an LED board's pages preview as LED. */
    model?: DeviceModel | null;
    /** The board's LED layout choices (`led_layout`), drawn with the model. */
    ledLayout?: BoardLedLayout | null;
  }) {
    const t = useTranslations("pageGridSelector");
    const ref = useRef<HTMLDivElement>(null);
    // Environments without IntersectionObserver (jsdom, very old browsers)
    // render everything eagerly. Decided in the initializer rather than a
    // mount effect, which cost a whole extra render pass per tile there
    // (react-hooks/set-state-in-effect, issue #1568).
    const [isVisible, setIsVisible] = useState(() => typeof IntersectionObserver === "undefined");
    // The width that makes the bezel fit the slot both ways. The board scales
    // linearly with this width, so one measurement gives the exact answer.
    const [fitWidth, setFitWidth] = useState<number | null>(null);
    // The kit pads the board more below than above (its shadow): this moves
    // the board down by half the difference so it sits centred in the slot.
    const [shift, setShift] = useState(0);
    const loadingSkeleton = isLoading && !preview;
    useLayoutEffect(() => {
      const el = ref.current;
      const slot = el?.parentElement;
      if (inset === undefined || !isVisible || !el || !slot || typeof ResizeObserver === "undefined") return;
      const measure = () => {
        const bezel = el.querySelector<HTMLElement>('[data-slot="board-display"]');
        if (!bezel) return;
        const box = bezel.getBoundingClientRect();
        const { width, height } = box;
        if (!width || !height) return;
        const frame = slot.getBoundingClientRect();
        // Gaps as laid out before the shift the DOM carries now (read from the
        // element, not from state, so a pending update cannot make it flip-flop).
        const applied = Number(/translateY\((-?[\d.]+)px\)/.exec(el.style.transform)?.[1] ?? 0);
        const above = box.top - applied - frame.top;
        const below = frame.bottom - (box.bottom - applied);
        const nextShift = Math.round((below - above) / 2);
        setShift((previous) => (previous === nextShift ? previous : nextShift));
        // One pixel of slack each way absorbs sub-pixel scaling and the rounded shift.
        const room = Math.min((slot.clientWidth - 2 * inset - 2) / width, (slot.clientHeight - 2 * inset - 2) / height);
        // Scale from the width the kit last fitted the board to (its clip's
        // width), not this box's: the two differ until the kit re-measures.
        const clip = el.querySelector<HTMLElement>('[data-slot="scaled-board-clip"]');
        const fitted = parseFloat(clip?.style.width ?? "") || el.offsetWidth;
        const next = Math.floor(Math.min(slot.clientWidth, fitted * room));
        setFitWidth((previous) => (previous !== null && Math.abs(previous - next) <= 1 ? previous : next));
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      observer.observe(slot);
      const clip = el.querySelector('[data-slot="scaled-board-clip"]');
      if (clip) observer.observe(clip);
      return () => observer.disconnect();
      // The skeleton swaps for the board's own element once the preview loads.
    }, [inset, isVisible, loadingSkeleton, deviceType, notesWide, notesTall, gridRows, gridCols, model]);

    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      if (typeof IntersectionObserver === "undefined") {
        return;
      }
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) {
            setIsVisible(true);
            observer.disconnect();
          }
        },
        { rootMargin: "200px" },
      );
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    if (loadingSkeleton) {
      return (
        <Box ref={ref} className="w-full py-4" role="status" aria-label={t("loadingPreviewAriaLabel")}>
          <Skeleton className="h-20 w-full rounded-md" />
        </Box>
      );
    }

    return (
      // `overflow-hidden` stays: it is what the thumbnail (the kit's
      // ScaledBoardDisplay, pinned to Fit) walks up to find when it measures
      // the slot the board has to fit into. The card's board is a picture, not
      // a BoardViewport: everywhere else boards scroll instead of shrinking
      // (slice 2.4), but a scroll region cannot live inside this <button>.
      // The right-fade mask and the `-mr-3` bleed that used to sit here are
      // gone — they disguised a board that never fitted this card.
      <Box
        ref={ref}
        className="w-full hover-stable overflow-hidden"
        style={
          inset !== undefined && fitWidth !== null
            ? { maxWidth: fitWidth, transform: shift ? `translateY(${shift}px)` : undefined }
            : undefined
        }
      >
        {isVisible ? (
          // ScaledBoardDisplay, not StaticBoardDisplay: a 22-column flagship
          // board is ~349px at the `sm` tile scale and this card is ~315px on a
          // 390px phone, so without a scale transform the grid overflows and
          // the first character of every row is cut off (#1597 review). Tiles
          // are fixed-pixel and `shrink-0`, so nothing else can make it fit.
          // `isStatic` keeps the cheap zero-hooks-per-tile render path that
          // made this a StaticBoardDisplay in the first place.
          <DevicePreview
            model={model}
            ledLayout={ledLayout}
            message={preview?.message || null}
            cells={model ? (preview?.cells as BoardCellGrid | undefined) : undefined}
            layers={model ? preview?.layers : undefined}
            size={size}
          >
            <ScaledBoardDisplay
              // A thumbnail, not a viewport: this board sits inside the page
              // card's <button>, where a scroll region or a Fit / Actual toggle
              // would be a nested interactive control (WEB-07, slice 2.4).
              thumbnail
              isStatic
              message={preview?.message || null}
              size={size}
              boardType={boardType ?? "black"}
              deviceType={deviceType}
              notesWide={notesWide}
              notesTall={notesTall}
              gridRows={gridRows}
              gridCols={gridCols}
            />
          </DevicePreview>
        ) : (
          <Box className="w-full" style={{ height: deviceType === "note" ? 90 : 168 }} />
        )}
      </Box>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.preview === nextProps.preview &&
      prevProps.isLoading === nextProps.isLoading &&
      prevProps.boardType === nextProps.boardType &&
      prevProps.deviceType === nextProps.deviceType &&
      prevProps.notesWide === nextProps.notesWide &&
      prevProps.notesTall === nextProps.notesTall &&
      prevProps.gridRows === nextProps.gridRows &&
      prevProps.gridCols === nextProps.gridCols &&
      prevProps.model === nextProps.model &&
      prevProps.ledLayout === nextProps.ledLayout &&
      prevProps.size === nextProps.size &&
      prevProps.inset === nextProps.inset
    );
  },
);

/** The library card's meta lines (Figma 297:1824 PageCard › Meta, 466:76032). */
export interface PageCardMeta {
  /** The display the page is drawn for, when one is known. */
  displayName: string | null;
  /** The editor's state for the page (Z-3); null until the hub has answered. */
  state: LibraryPageState | null;
}

/** A stable comparison key for a card's state, so the memoized card redraws only when it changes. */
const stateKey = (state: LibraryPageState | null | undefined) =>
  state
    ? [
        state.display,
        state.liveBoard,
        state.liveUntil,
        state.pinned,
        state.window?.id,
        state.windowAt?.getTime(),
        state.windowToday,
        state.hasDraft,
        state.showing.map((now) => `${now.boardId}:${now.held}:${now.pinned}:${now.until}`).join(","),
      ].join("|")
    : "";

// Memoized page button component to prevent unnecessary re-renders
const PageButton = memo(
  function PageButton({
    page,
    preview,
    isLoadingPreview,
    isActive,
    isPending,
    onSelect,
    showActiveIndicator = true,
    boardType = "black",
    model = null,
    ledLayout = null,
    hasActions = false,
    meta = null,
  }: {
    page: Page;
    preview: PagePreviewResponse | null;
    isLoadingPreview: boolean;
    isActive: boolean;
    isPending: boolean;
    onSelect: (pageId: string) => void;
    showActiveIndicator?: boolean;
    boardType?: "black" | "white" | null;
    model?: DeviceModel | null;
    /** The board's LED layout choices (`led_layout`), drawn with the model. */
    ledLayout?: BoardLedLayout | null;
    /** A card menu sits over the meta block's right edge: keep the text clear of it. */
    hasActions?: boolean;
    meta?: PageCardMeta | null;
  }) {
    const t = useTranslations("pages");
    const locale = useLocale();

    // Figma 297:1824 PageCard: the board full-bleed on top, then the meta
    // block (14/10) — no padding around the card, no title row above the board.
    const buttonClassName = cn(
      "group relative h-full min-w-0 flex flex-col overflow-hidden rounded-xl border text-left page-button-container focus-ring disabled:opacity-50 disabled:cursor-not-allowed",
      isActive ? "border-brand bg-brand/10 shadow-sm" : "border-border bg-card hover:border-brand/50",
    );

    const handleClick = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        if (!isPending) {
          onSelect(page.id);
        }
      },
      [page.id, isPending, onSelect],
    );

    const deviceType = page.device_type || "flagship";
    // The hub sets updated_at only on an update: a page never edited since it
    // was made dates from its creation (FABLE-2608 M1).
    const editedAt = page.updated_at ?? page.created_at;
    const edited = editedAt ? t("cardEdited", { when: formatRelativeTime(editedAt, locale) }) : null;
    const size = dimensionsOf(page);

    return (
      <button
        key={page.id}
        onClick={handleClick}
        disabled={isPending}
        className={buttonClassName}
        type="button"
        aria-pressed={isActive}
        data-section-item={page.id}
        {...anchorProps(`page.${page.id}`)}
      >
        {/* The board is a picture of the page inside the card's button:
            decorative, so the card is named by its page and size alone
            whether or not the preview has rendered (BB-B-28). Figma's
            Thumbnail is 155 px tall; the kit has no token for it (DD-W151). */}
        <Box
          // overflow-anchor: the thumbnail resizes its board as it fits it; the
          // browser must not anchor the page's scroll to a tile inside it.
          className="hover-stable flex h-[155px] w-full items-center justify-center overflow-hidden bg-muted [overflow-anchor:none]"
          aria-hidden="true"
          data-card-preview=""
        >
          <PageButtonPreview
            preview={preview}
            isLoading={isLoadingPreview}
            boardType={boardType}
            deviceType={deviceType}
            notesWide={page.notes_wide}
            notesTall={page.notes_tall}
            gridRows={page.grid_rows ?? undefined}
            gridCols={page.grid_cols ?? undefined}
            model={model}
            ledLayout={ledLayout}
            size="md"
            inset={12}
          />
        </Box>

        <Stack gap="0.5" className={cn("min-w-0 px-3.5 py-2.5", hasActions && "pr-12")} data-card-meta="">
          <Text as="span" size="sm" weight="semibold" className="truncate text-foreground">
            {page.name}
          </Text>
          {/* Z-3 line 1: the display and the size, nothing else ("Den TV · 34 × 14"). */}
          <Text as="span" size="xs" tone="muted" className="truncate" data-card-line-one="">
            {meta?.displayName ? `${meta.displayName} · ` : ""}
            {size.cols} × {size.rows}
          </Text>
          {/* Z-3 line 2: the editor's state chip and detail, and Draft. */}
          {meta?.state ? (
            <LibraryCardStatus state={meta.state} edited={edited} />
          ) : (
            edited && (
              <Text as="span" size="xs" tone="muted" className="truncate">
                {edited}
              </Text>
            )
          )}
        </Stack>

        {showActiveIndicator && isActive && (
          <Box className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-12 h-0.5 bg-brand rounded-full" />
        )}
      </button>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.page.id === nextProps.page.id &&
      prevProps.page.name === nextProps.page.name &&
      prevProps.preview === nextProps.preview &&
      prevProps.isLoadingPreview === nextProps.isLoadingPreview &&
      prevProps.isActive === nextProps.isActive &&
      prevProps.isPending === nextProps.isPending &&
      prevProps.page.updated_at === nextProps.page.updated_at &&
      prevProps.page.created_at === nextProps.page.created_at &&
      prevProps.showActiveIndicator === nextProps.showActiveIndicator &&
      prevProps.boardType === nextProps.boardType &&
      prevProps.model === nextProps.model &&
      prevProps.ledLayout === nextProps.ledLayout &&
      prevProps.hasActions === nextProps.hasActions &&
      prevProps.meta?.displayName === nextProps.meta?.displayName &&
      stateKey(prevProps.meta?.state) === stateKey(nextProps.meta?.state)
    );
  },
);

// Lightweight list item for list view mode - no preview
const PageListItem = memo(
  function PageListItem({
    page,
    isActive,
    isPending,
    onSelect,
    hasActions = false,
    meta = null,
  }: {
    page: Page;
    isActive: boolean;
    isPending: boolean;
    onSelect: (pageId: string) => void;
    hasActions?: boolean;
    /** The library's card state (#2686 follow-up S3): the row carries the grid's chips. */
    meta?: PageCardMeta | null;
  }) {
    const handleClick = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        if (!isPending) {
          onSelect(page.id);
        }
      },
      [page.id, isPending, onSelect],
    );

    const formattedDate = useMemo(() => {
      if (!page.updated_at) return null;
      try {
        return new Date(page.updated_at).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        });
      } catch {
        return null;
      }
    }, [page.updated_at]);

    const buttonClassName = isActive
      ? "group flex items-center gap-3 w-full px-4 py-3.5 rounded-xl border border-brand bg-brand/10 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed text-left focus-ring"
      : "group flex items-center gap-3 w-full px-4 py-3.5 rounded-xl border border-border hover:border-brand/50 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed text-left focus-ring";

    const iconClassName = isActive
      ? "h-4 w-4 shrink-0 text-brand"
      : "h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground";

    // The name keeps its room (up to 60%) before the fit note truncates (BB-B-28).
    const nameClassName = isActive
      ? "shrink-0 max-w-[60%] text-sm font-medium truncate text-foreground"
      : "shrink-0 max-w-[60%] text-sm font-medium truncate text-muted-foreground group-hover:text-foreground";

    return (
      <button
        onClick={handleClick}
        disabled={isPending}
        className={cn(buttonClassName, hasActions && "pr-14")}
        type="button"
        aria-pressed={isActive}
        data-section-item={page.id}
        {...anchorProps(`page.${page.id}`)}
      >
        <LayoutTemplate className={iconClassName} aria-hidden="true" />
        {meta?.state ? (
          // The library's row says what its grid card says (#2686 follow-up
          // S3, 466:76032): the name, then the state chip, its detail and
          // Draft. The row's date is the card's Edited detail. On a phone the
          // size joins the name, as on the card's line 1, so the chips keep
          // the row's width.
          <Stack gap="0.5" className="min-w-0 flex-1" data-row-meta="">
            <Text as="span" className="flex min-w-0 items-baseline gap-1.5">
              <Text as="span" className={cn(nameClassName, "min-w-0 max-w-full shrink")}>
                {page.name}
              </Text>
              <Text as="span" size="xs" tone="muted" className="shrink-0 sm:hidden">
                {`${dimensionsOf(page).cols} × ${dimensionsOf(page).rows}`}
              </Text>
            </Text>
            <LibraryCardStatus state={meta.state} edited={null} />
          </Stack>
        ) : (
          <>
            <Text as="span" className={nameClassName}>
              {page.name}
            </Text>
            <PanelFitNote
              deviceType={page.device_type || "flagship"}
              notesWide={page.notes_wide}
              notesTall={page.notes_tall}
              gridRows={page.grid_rows}
              gridCols={page.grid_cols}
              className="min-w-0 truncate"
            />
          </>
        )}
        <BoardSizeIndicator
          deviceType={page.device_type || "flagship"}
          notesWide={page.notes_wide}
          notesTall={page.notes_tall}
          gridRows={page.grid_rows}
          gridCols={page.grid_cols}
          className={cn("ml-auto shrink-0", meta?.state && "max-sm:hidden")}
        />
        {formattedDate && (
          <Text
            as="span"
            size="xs"
            tone="muted"
            className={cn("ml-auto flex items-center gap-1 shrink-0", meta?.state && "max-sm:hidden")}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            {formattedDate}
          </Text>
        )}
      </button>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.page.id === nextProps.page.id &&
      prevProps.isActive === nextProps.isActive &&
      prevProps.isPending === nextProps.isPending &&
      prevProps.page.updated_at === nextProps.page.updated_at &&
      prevProps.hasActions === nextProps.hasActions &&
      stateKey(prevProps.meta?.state) === stateKey(nextProps.meta?.state)
    );
  },
);

const MAX_STACK_CARDS = 5;
const STACK_OFFSET_X = 18;
const STACK_OFFSET_Y = 10;

// Collection button component with cascading stack of board previews
const CollectionButton = memo(
  function CollectionButton({
    collection,
    pages,
    previews,
    loadingPreviews,
    isActive,
    isPending,
    onSelect,
    showActiveIndicator = true,
    boardType = "black",
  }: {
    collection: Collection;
    pages: Page[];
    previews: Record<string, PagePreviewResponse>;
    loadingPreviews: boolean;
    isActive: boolean;
    isPending: boolean;
    onSelect: (collectionId: string) => void;
    showActiveIndicator?: boolean;
    boardType?: "black" | "white" | null;
  }) {
    const t = useTranslations("pageGridSelector");
    const tCommon = useTranslations("common");
    const handleClick = useCallback(
      (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        if (!isPending) onSelect(collection.id);
      },
      [collection.id, isPending, onSelect],
    );

    const buttonClassName = isActive
      ? "group relative flex flex-col gap-3 p-4 rounded-xl border border-brand bg-brand/10 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed text-left page-button-container focus-ring"
      : "group relative flex flex-col gap-3 p-4 rounded-xl border border-border hover:border-brand/50 hover:bg-accent disabled:opacity-50 disabled:cursor-not-allowed text-left page-button-container focus-ring";

    const iconClassName = isActive
      ? "h-4 w-4 shrink-0 text-brand"
      : "h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground";

    const nameClassName = isActive
      ? "text-sm font-medium truncate text-foreground"
      : "text-sm font-medium truncate text-muted-foreground group-hover:text-foreground";

    const stackPages = collection.page_ids.slice(0, MAX_STACK_CARDS).map((pid) => {
      const page = pages.find((p) => p.id === pid);
      return { pageId: pid, page, preview: previews[pid] || null };
    });
    const count = stackPages.length;

    return (
      <button
        onClick={handleClick}
        disabled={isPending}
        className={buttonClassName}
        type="button"
        aria-pressed={isActive}
      >
        <Flex align="center" gap="2.5" className="min-w-0">
          <GalleryHorizontalEnd className={iconClassName} aria-hidden="true" />
          <Text as="span" className={nameClassName}>
            {collection.name}
          </Text>
          <Badge variant="secondary" className="text-[10px] ml-auto flex-shrink-0">
            {tCommon("pageCount", { count: collection.page_ids.length })}
          </Badge>
        </Flex>

        {/* Cascading stack of board previews */}
        <Box className="relative h-[160px] w-full overflow-hidden hover-stable">
          {loadingPreviews && stackPages.every((sp) => !sp.preview) ? (
            <Flex gap="2" align="end" className="h-full p-2" role="status" aria-label={t("loadingPreviewsAriaLabel")}>
              <Skeleton className="h-24 flex-1 max-w-[80px] rounded-md" />
              <Skeleton className="h-28 flex-1 max-w-[80px] rounded-md" />
              <Skeleton className="h-24 flex-1 max-w-[80px] rounded-md" />
            </Flex>
          ) : (
            <Box className="absolute inset-0">
              {stackPages.map(({ pageId, page, preview }, idx) => {
                const deviceType = (page?.device_type as DeviceType) || "flagship";
                return (
                  <Box
                    key={pageId}
                    className="absolute"
                    style={{
                      transform: `translate(${idx * STACK_OFFSET_X}px, ${idx * STACK_OFFSET_Y}px)`,
                      transformOrigin: "top left",
                      zIndex: count - idx,
                      opacity: Math.max(0.4, 1 - idx * 0.15),
                      // box-shadow is much cheaper than filter: drop-shadow()
                      // which scans alpha pixels of the entire subtree.
                      boxShadow: "0 2px 6px rgba(0,0,0,0.35)",
                    }}
                  >
                    {/* Still StaticBoardDisplay, unlike PageButtonPreview above.
                        These cards are absolutely positioned and deliberately
                        bleed off the right of the 160px frame — that overlap IS
                        the cascade. Each card starts flush with the frame's left
                        edge, so nothing is cut off at the start of a row, which
                        is the defect scaling exists to prevent. Wrapping these
                        in ScaledBoardDisplay would also measure a slot that has
                        no definite width (they are `position: absolute`) and
                        would add its Fit / Actual toggle to a thumbnail for any
                        note-array page. */}
                    <StaticBoardDisplay
                      message={preview?.message || null}
                      size="sm"
                      boardType={boardType ?? "black"}
                      deviceType={deviceType}
                      notesWide={page?.notes_wide}
                      notesTall={page?.notes_tall}
                      gridRows={page?.grid_rows ?? undefined}
                      gridCols={page?.grid_cols ?? undefined}
                    />
                  </Box>
                );
              })}
            </Box>
          )}
        </Box>

        {showActiveIndicator && isActive && (
          <Box className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 w-12 h-0.5 bg-brand rounded-full" />
        )}
      </button>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.collection.id === nextProps.collection.id &&
      prevProps.isActive === nextProps.isActive &&
      prevProps.isPending === nextProps.isPending &&
      prevProps.showActiveIndicator === nextProps.showActiveIndicator &&
      prevProps.boardType === nextProps.boardType &&
      prevProps.previews === nextProps.previews &&
      prevProps.loadingPreviews === nextProps.loadingPreviews &&
      prevProps.collection.updated_at === nextProps.collection.updated_at
    );
  },
);

export type ViewMode = "grid" | "list";

export interface PageGridSelectorProps {
  /** The currently active/selected page ID (for highlighting) */
  activePageId?: string | null;
  /** Callback when a page is selected */
  onSelectPage: (pageId: string) => void;
  /** Whether a selection is pending (for loading states) */
  isPending?: boolean;
  /** Whether to show the active indicator line */
  showActiveIndicator?: boolean;
  /** Label text above the grid; null suppresses it (undefined falls back to "SELECT PAGE") */
  label?: string | null;
  /** Filter pages by device type */
  deviceTypeFilter?: DeviceType;
  /** View mode: "grid" shows previews, "list" shows compact list */
  viewMode?: ViewMode;
  /** Whether to include collections in the grid */
  showCollections?: boolean;
  /**
   * Show only pages whose size matches the current board (issue #1249).
   * Used by pickers that ASSIGN a page to a board (e.g. Change Page); the
   * global Pages library keeps showing everything.
   */
  filterByCurrentBoardSize?: boolean;
  /** Library filter: compatibility with a specific configured display. */
  compatibleBoard?: BoardInstance;
  /** Opt-in saved-content search/sort for the library; assignment pickers keep their defaults. */
  libraryQuery?: PageLibraryQuery;
  /**
   * The library's per-card menu (BB-B-8): given the card, returns it wrapped
   * with its menu (a ··· button, right-click and long-press), and the card's
   * state, which the menu's Stop and Delete read (F6-4). Pickers leave it out.
   */
  renderPageActions?: (page: Page, card: ReactNode, state: LibraryPageState | null) => ReactNode;
}

/** A card, wrapped with the library's menu when there is one. */
function WithPageActions({
  page,
  render,
  state = null,
  children,
}: {
  page: Page;
  render?: PageGridSelectorProps["renderPageActions"];
  state?: LibraryPageState | null;
  children: ReactNode;
}) {
  return <>{render ? render(page, children, state) : children}</>;
}

export function PageGridSelector({
  activePageId = null,
  onSelectPage,
  isPending = false,
  showActiveIndicator = true,
  label,
  deviceTypeFilter,
  viewMode = "grid",
  showCollections = true,
  filterByCurrentBoardSize = false,
  compatibleBoard,
  libraryQuery,
  renderPageActions,
}: PageGridSelectorProps) {
  const t = useTranslations("pageGridSelector");
  const tPages = useTranslations("pages");
  const locale = useLocale();
  const effectiveLabel = label === undefined ? t("selectPageLabel") : label;
  // Fetch all pages
  const {
    data: pagesData,
    dataUpdatedAt: pagesUpdatedAt,
    isLoading: isLoadingPages,
    isError: pagesError,
    isFetching: fetchingPages,
    refetch: retryPages,
  } = usePages();

  // Fetch collections
  const { data: collectionsData } = useCollections();
  const collections = useMemo(() => collectionsData?.collections || [], [collectionsData]);

  // Fetch board settings for display type
  const { data: boardSettings } = useBoardSettings();

  // Current board for size-compatibility filtering (issue #1249). Single-board
  // installs see no change: their pages match the only board by construction.
  const { currentBoard } = useCurrentBoard();
  // The current board's device model: a page that fits it previews as it.
  const currentBoardModel = useMemo(() => resolveBoardModel(currentBoard), [currentBoard]);
  const boards = boardSettings?.boards;

  // Memoize pages array to prevent unnecessary re-renders, with optional device type filter
  const allPages = useMemo(() => pagesData?.pages || [], [pagesData]);
  const previewEpoch = useMemo(() => ({ pages: allPages, updatedAt: pagesUpdatedAt }), [allPages, pagesUpdatedAt]);
  const latestPreviewEpoch = useRef(previewEpoch);
  useEffect(() => {
    latestPreviewEpoch.current = previewEpoch;
  }, [previewEpoch]);
  const scopedPages = useMemo(() => {
    let result = allPages;
    if (deviceTypeFilter) {
      result = result.filter((p) => (p.device_type || "flagship") === deviceTypeFilter);
    }
    if (filterByCurrentBoardSize && currentBoard) {
      result = result.filter((p) => pagesCompatibleWithBoard(p, currentBoard));
    }
    if (compatibleBoard) result = result.filter((page) => pagesCompatibleWithBoard(page, compatibleBoard));
    return result;
  }, [allPages, deviceTypeFilter, filterByCurrentBoardSize, currentBoard, compatibleBoard]);
  const pages = useMemo(
    () => (libraryQuery ? selectLibraryPages(scopedPages, libraryQuery, locale) : scopedPages),
    [scopedPages, libraryQuery, locale],
  );

  // The board each page previews as: the current board when the page fits it,
  // else the first board it fits. An LED board's model draws the thumbnail,
  // and its previews are asked for that board (spans and icons render, with
  // cells) and cached apart from the split-flap renders — so a page for an
  // LED display (an output plugin's, such as a Pixoo) shows as LED in the
  // library even while another board is selected.
  const previewTargets = useMemo(() => {
    const out: Record<
      string,
      {
        model: DeviceModel | null;
        richBoardId: string | null;
        ledLayout: BoardLedLayout | null;
        board: BoardInstance | null;
      }
    > = {};
    for (const page of pages) {
      const board =
        compatibleBoard ??
        (currentBoard && pagesCompatibleWithBoard(page, currentBoard) ? currentBoard : boardForShape(boards, [], page));
      const model = board === currentBoard ? currentBoardModel : resolveBoardModel(board);
      out[page.id] = {
        model,
        richBoardId: board && isLedModel(model) ? board.id : null,
        ledLayout: board?.led_layout ?? null,
        board: board ?? null,
      };
    }
    return out;
  }, [pages, currentBoard, currentBoardModel, boards, compatibleBoard]);

  // The library card's meta lines (BB-FP-2, Figma 297:1824; Z-3, 466:76032):
  // the display a page is drawn for, and the editor's state for it, derived
  // from one read of schedules, collections and drafts and one H8 answer per
  // board (never a request per card).
  const libraryCards = !!renderPageActions;
  const pageStates = useLibraryPageStates(libraryCards);
  const cardMeta = useMemo(() => {
    const out: Record<string, PageCardMeta> = {};
    if (!libraryCards) return out;
    for (const page of pages) {
      out[page.id] = {
        displayName: previewTargets[page.id]?.board?.name ?? null,
        state: pageStates[page.id] ?? null,
      };
    }
    return out;
  }, [libraryCards, pages, previewTargets, pageStates]);

  // State for batch preview data — only what the network produced. Both
  // outcomes are kept: a failed entry is still an answer for that page, and
  // `previewsPending` below asks "did every requested id come back?".
  const [fetchedPreviews, setFetchedPreviews] = useState<Record<string, PagePreviewBatchEntry>>({});
  // Search/sort may change while a batch is in flight. Reuse its answer for
  // the same page revision and target rather than rerendering it per keystroke.
  type PreviewRequest = { result: Promise<PagePreviewBatchEntry>; failedAt?: typeof previewEpoch };
  const previewRequests = useRef(new Map<string, PreviewRequest>());
  const requestKeys = useMemo(
    () =>
      Object.fromEntries(
        pages.map((page) => [
          page.id,
          JSON.stringify([page.id, previewTargets[page.id]?.richBoardId ?? null, page.updated_at ?? ""]),
        ]),
      ),
    [pages, previewTargets],
  );

  // Splitting the cache lookup out of the effect is what removes the
  // set-state-in-effect warnings here (issue #1568): reading localStorage is
  // synchronous, so the cached previews and the "which ones must we fetch"
  // list are plain derived values. Only the network result — which arrives in
  // an async callback, where setState is fine — still needs state.
  const { initialPreviews, pagesToFetch } = useMemo(() => {
    if (viewMode === "list" || pages.length === 0) {
      return { initialPreviews: {}, pagesToFetch: [] as string[] };
    }
    const cached = getCachedPreviews();
    const initial: Record<string, PagePreviewResponse> = {};
    const toFetch: string[] = [];
    for (const page of pages) {
      const entry = cached[previewCacheKey(page.id, previewTargets[page.id]?.richBoardId ?? null)];
      if (isCacheValid(entry, page.updated_at || "")) {
        initial[page.id] = entry.preview;
      } else {
        toFetch.push(page.id);
      }
    }
    return { initialPreviews: initial, pagesToFetch: toFetch };
  }, [pages, viewMode, previewTargets]);

  // Cache hits render instantly; anything fetched since layers on top. Entries
  // that failed to render carry only `{ error, available: false }` — they stay
  // out of the render map instead of being spread in as message-less previews.
  const previews = useMemo(() => {
    const merged: Record<string, PagePreviewResponse> = { ...initialPreviews };
    for (const page of pages) {
      const preview = fetchedPreviews[requestKeys[page.id]];
      if (preview?.available) merged[page.id] = preview;
    }
    return merged;
  }, [initialPreviews, fetchedPreviews, pages, requestKeys]);

  // Still waiting only while a page we need has neither a cache hit nor a
  // fetched result, and the fetch hasn't given up.
  const previewsPending = pagesToFetch.some((id) => !(requestKeys[id] in fetchedPreviews));

  // Fetch missing previews in batch
  useEffect(() => {
    if (pagesToFetch.length === 0) {
      return;
    }

    let mounted = true;

    const fetchBatchPreviews = async () => {
      // Register every newly needed identity before awaiting any batch, so a
      // subsequent effect can share pending and unavailable answers as well.
      const groups = new Map<string | null, string[]>();
      for (const id of pagesToFetch) {
        const previous = previewRequests.current.get(requestKeys[id]);
        if (previous && (!previous.failedAt || previous.failedAt === previewEpoch)) continue;
        const boardId = previewTargets[id]?.richBoardId ?? null;
        groups.set(boardId, [...(groups.get(boardId) ?? []), id]);
      }
      for (const [boardId, ids] of groups) {
        const batch = (boardId ? api.previewPagesBatch(ids, boardId) : api.previewPagesBatch(ids))
          .then((result) => result.previews ?? {})
          .catch((error) => {
            console.error("Failed to fetch batch previews:", error);
            return {} as Record<string, PagePreviewBatchEntry>;
          });
        for (const id of ids) {
          const key = requestKeys[id];
          const request: PreviewRequest = {
            result: batch.then<PagePreviewBatchEntry>((entries) => {
              const preview: PagePreviewBatchEntry = entries[id] ?? { available: false, error: "Preview unavailable" };
              // Revalidate unavailable results after page data refreshes,
              // while typing/sorting continue sharing the same attempt.
              if (!preview.available) request.failedAt = latestPreviewEpoch.current;
              return preview;
            }),
          };
          previewRequests.current.set(key, request);
        }
      }
      const results = await Promise.all(
        pagesToFetch.map(async (id) => ({
          id,
          preview: await previewRequests.current.get(requestKeys[id])!.result,
        })),
      );
      if (!mounted) return;

      // Merge current storage, not the snapshot from before another batch may
      // have finished. Only the current query/target's answers enter the view.
      const cached = getCachedPreviews();
      const fetched: Record<string, PagePreviewBatchEntry> = {};
      for (const { id, preview } of results) {
        fetched[requestKeys[id]] = preview;
        if (preview.available) {
          const page = pages.find((candidate) => candidate.id === id)!;
          cached[previewCacheKey(id, previewTargets[id]?.richBoardId ?? null)] = {
            preview,
            pageUpdatedAt: page.updated_at || "",
            cachedAt: new Date().toISOString(),
          };
        }
      }
      setCachedPreviews(cached);
      setFetchedPreviews((previous) => ({ ...previous, ...fetched }));
    };

    void fetchBatchPreviews();
    return () => {
      mounted = false;
    };
  }, [pagesToFetch, pages, previewTargets, requestKeys, previewEpoch]);

  // A failed first load is not an empty library, in the Pages library and in
  // the Home picker alike: offer a retry instead of "No pages created yet".
  if (pagesError && !pagesData) {
    return (
      <Stack gap="3" role="alert">
        {/* "Your search is kept" only when there is one (B21). */}
        <Text>{tPages(libraryQuery?.text.trim() ? "loadError" : "loadErrorNoSearch")}</Text>
        <Button variant="outline" onClick={() => void retryPages()} disabled={fetchingPages}>
          {tPages("retryLoading")}
        </Button>
      </Stack>
    );
  }

  if (isLoadingPages) {
    return (
      <Box aria-busy="true">
        {effectiveLabel && (
          <Text as="span" size="xs" weight="medium" tone="muted" className="mb-3 block">
            {effectiveLabel}
          </Text>
        )}
        {viewMode === "list" ? (
          <Stack gap="3">
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
          </Stack>
        ) : (
          <Grid cols="1" gap="4" className="sm:grid-cols-2">
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
            <Skeleton className="h-40 w-full rounded-lg" />
          </Grid>
        )}
      </Box>
    );
  }

  // All pages exist but none match the current board's size: explain the
  // filter instead of claiming no pages were created (issue #1249).
  if (
    scopedPages.length === 0 &&
    allPages.length > 0 &&
    ((filterByCurrentBoardSize && currentBoard) || compatibleBoard)
  ) {
    return (
      <Card>
        <CardContent className="py-6">
          <EmptyState
            icon={FilePlus}
            title={t("noCompatiblePagesTitle")}
            description={t("noCompatiblePagesDescription")}
            action={
              <Button asChild variant="brand" size="sm" className="btn-lift">
                <Link
                  href={compatibleBoard ? `/pages/new?board=${encodeURIComponent(compatibleBoard.id)}` : "/pages/new"}
                >
                  {t("createFirstPage")}
                </Link>
              </Button>
            }
          />
        </CardContent>
      </Card>
    );
  }

  if (libraryQuery && scopedPages.length > 0 && pages.length === 0) {
    return (
      <Stack gap="2" role="status">
        <Text weight="medium">{tPages("noMatches")}</Text>
        <Text size="sm" tone="muted">
          {tPages("searchHint")}
        </Text>
      </Stack>
    );
  }

  if (pages.length === 0) {
    const noPagesIllustration = (
      <svg viewBox="0 0 64 48" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-auto">
        <path
          d="M12 4h24l12 12v28H12V4z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          className="opacity-60"
        />
        <path d="M36 4v12h12" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="opacity-60" />
        <path
          d="M32 26v12M26 32h12"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          className="opacity-80"
        />
      </svg>
    );
    return (
      <Card>
        <CardContent className="py-6">
          <EmptyState
            icon={FilePlus}
            title={t("noPagesTitle")}
            description={t("noPagesDescription")}
            illustration={noPagesIllustration}
            action={
              <Button asChild variant="brand" size="sm" className="btn-lift">
                <Link href={`/pages/new${deviceTypeFilter ? `?device=${deviceTypeFilter}` : ""}`}>
                  {t("createFirstPage")}
                </Link>
              </Button>
            }
          />
        </CardContent>
      </Card>
    );
  }

  const showCollectionItems = showCollections && collections.length > 0;
  const defaultTab = activePageId && isCollectionId(activePageId) ? "collections" : "pages";

  const pagesContent =
    viewMode === "list" ? (
      <Stack gap="3" role="group" aria-label={t("pagesAriaLabel")}>
        {pages.map((page) => (
          <WithPageActions key={page.id} page={page} render={renderPageActions} state={cardMeta[page.id]?.state}>
            <PageListItem
              meta={cardMeta[page.id] ?? null}
              page={page}
              isActive={page.id === activePageId}
              isPending={isPending}
              onSelect={onSelectPage}
              hasActions={!!renderPageActions}
            />
          </WithPageActions>
        ))}
      </Stack>
    ) : (
      <Grid
        cols="1"
        gap={libraryCards ? "3" : "4"}
        className={cn("sm:grid-cols-2", libraryCards && "xl:grid-cols-3")}
        role="group"
        aria-label={t("pagesAriaLabel")}
      >
        {pages.map((page) => (
          <WithPageActions key={page.id} page={page} render={renderPageActions} state={cardMeta[page.id]?.state}>
            <PageButton
              meta={cardMeta[page.id] ?? null}
              hasActions={!!renderPageActions}
              page={page}
              preview={previews[page.id] || null}
              isLoadingPreview={previewsPending}
              isActive={page.id === activePageId}
              isPending={isPending}
              onSelect={onSelectPage}
              showActiveIndicator={showActiveIndicator}
              boardType={getEffectiveBoardColor(boardSettings)}
              model={previewTargets[page.id]?.model ?? null}
              ledLayout={previewTargets[page.id]?.ledLayout ?? null}
            />
          </WithPageActions>
        ))}
      </Grid>
    );

  const collectionsGrid = (
    <Grid cols="1" gap="4" className="sm:grid-cols-2" role="group" aria-label={t("collectionsAriaLabel")}>
      {collections.map((collection) => (
        <CollectionButton
          key={collection.id}
          collection={collection}
          pages={allPages}
          previews={previews}
          loadingPreviews={previewsPending}
          isActive={collection.id === activePageId}
          isPending={isPending}
          onSelect={onSelectPage}
          showActiveIndicator={showActiveIndicator}
          boardType={getEffectiveBoardColor(boardSettings)}
        />
      ))}
    </Grid>
  );

  if (!showCollectionItems) {
    return (
      <Box>
        {/* The count reports a search; with no search it would only repeat the toolbar's (BB-FP-7). */}
        {libraryQuery?.text.trim() && (
          <Text size="xs" tone="muted" className="mb-3 block" role="status">
            {tPages("searchCount", { count: pages.length, total: scopedPages.length })}
          </Text>
        )}
        {effectiveLabel && (
          <Text size="xs" weight="medium" tone="muted" className="mb-3">
            {effectiveLabel}
          </Text>
        )}
        {pagesContent}
      </Box>
    );
  }

  return (
    <Box>
      <Tabs defaultValue={defaultTab}>
        <TabsList className="w-full">
          <TabsTrigger value="pages" className="flex-1 gap-1.5">
            <LayoutTemplate className="h-4 w-4" aria-hidden="true" />
            {t("pagesTab", { count: pages.length })}
          </TabsTrigger>
          <TabsTrigger value="collections" className="flex-1 gap-1.5">
            <GalleryHorizontalEnd className="h-4 w-4" aria-hidden="true" />
            {t("collectionsTab", { count: collections.length })}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="pages">{pagesContent}</TabsContent>
        <TabsContent value="collections">{collectionsGrid}</TabsContent>
      </Tabs>
    </Box>
  );
}
