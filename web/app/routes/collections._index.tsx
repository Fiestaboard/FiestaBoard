import {
  Badge,
  Box,
  Button,
  Card,
  EmptyState,
  Flex,
  Grid,
  PageSection,
  PageToolbar,
  Skeleton,
  Text,
} from "@fiestaboard/ui";
import { GalleryHorizontalEnd, Plus } from "lucide-react";
import { useState } from "react";

import { CollectionPageStack } from "@/components/collection-page-stack";
import { collectionScheduleSummary, formatDurationLabel, useAllSchedules } from "@/components/collection-schedule";
import { LibraryViewToggle } from "@/components/library-view-toggle";
import Link from "@/components/smart-link";
import { useCollections, usePages } from "@/hooks/use-board";
import { useLocale, useTranslations } from "@/i18n/translations";
import { anchorProps } from "@/lib/ai-choreography/anchors";

const VIEW_KEY = "fiestaboard_collections_view_mode";
export default function CollectionsIndex() {
  const t = useTranslations("collections");
  const tc = useTranslations("common");
  const tIde = useTranslations("creatorIde");
  const locale = useLocale();
  const { data: schedulesData } = useAllSchedules();
  const { data, isLoading, isError, refetch } = useCollections();
  const { data: pagesData } = usePages();
  const [viewMode, setViewMode] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const changeView = (mode: "grid" | "list") => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_KEY, mode);
    } catch {}
  };
  const collections = data?.collections ?? [];
  const pages = pagesData?.pages ?? [];
  return (
    <>
      <PageToolbar
        left={
          <Flex align="center" gap="3">
            <LibraryViewToggle value={viewMode} onValueChange={changeView} />
            <Text size="xs" tone="muted">
              {t("libraryCount", { count: collections.length })}
            </Text>
          </Flex>
        }
        right={
          // A link, not a button that pushes: it opens in a new tab and reads
          // as navigation (2.1.1, 4.1.2).
          <Button variant="brand" size="sm" asChild {...anchorProps("collections.new")}>
            <Link href="/collections/new">
              <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
              {t("newCollection")}
            </Link>
          </Button>
        }
      />
      <PageSection {...anchorProps("collections.root")}>
        {isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : isError ? (
          <EmptyState
            icon={GalleryHorizontalEnd}
            title={t("loadFailed")}
            action={
              <Button variant="outline" onClick={() => void refetch()}>
                {t("retryButton")}
              </Button>
            }
          />
        ) : collections.length === 0 ? (
          <Box className="py-8">
            <EmptyState
              icon={GalleryHorizontalEnd}
              title={t("noCollectionsTitle")}
              description={t("noCollectionsDescription")}
              action={
                <Button variant="brand" asChild>
                  <Link href="/collections/new">
                    <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                    {t("createFirstCollection")}
                  </Link>
                </Button>
              }
            />
          </Box>
        ) : (
          <Grid
            cols="1"
            gap={viewMode === "grid" ? "4" : "2"}
            className={viewMode === "grid" ? "sm:grid-cols-2 xl:grid-cols-3" : ""}
          >
            {collections.map((collection) => {
              const modeLabel = t(
                collection.selection_mode === "time"
                  ? "modeTimeLabel"
                  : collection.selection_mode === "random"
                    ? "modeRandomLabel"
                    : "modeVariableLabel",
              );
              // Figma 342:187593 meta. No display name leads it: a Collection is not
              // bound to a board (DD-W82).
              const pageCount = tc("pageCount", { count: collection.page_ids.length });
              const meta =
                collection.selection_mode === "variable"
                  ? t("ruleCount", { count: collection.variable?.rules.length ?? 0 })
                  : collection.selection_mode === "random"
                    ? `${pageCount} · ${t("everyDuration", {
                        duration: formatDurationLabel(collection.random?.interval_seconds ?? 30, locale),
                      })}`
                    : `${pageCount} · ${t("rotationTotal", {
                        duration: formatDurationLabel(
                          collection.time.interval_seconds * collection.page_ids.length,
                          locale,
                        ),
                      })}`;
              const schedule = collectionScheduleSummary(collection.id, schedulesData?.schedules, t, tIde, locale);
              return (
                <Card
                  key={collection.id}
                  {...anchorProps(`collection.${collection.id}`)}
                  className="relative min-w-0 gap-0 overflow-hidden p-0 hover:border-brand/50 hover:bg-accent focus-within:ring-2 focus-within:ring-ring"
                >
                  {viewMode === "grid" && <CollectionPageStack collection={collection} pages={pages} />}
                  <Link
                    href={`/collections/${encodeURIComponent(collection.id)}`}
                    data-section-item={collection.id}
                    className="block min-w-0 px-3.5 py-3 text-left outline-none after:absolute after:inset-0 after:rounded-xl"
                  >
                    <Flex align="center" gap="2" className="min-w-0">
                      <Text as="span" size="sm" weight="semibold" className="truncate">
                        {collection.name}
                      </Text>
                      <Badge variant="outline">{modeLabel}</Badge>
                    </Flex>
                    {/* 14px, not 12px: the facts that tell Collections apart. The
                        schedule line is full-strength when it runs, muted when not. */}
                    <Text size="sm" tone="muted" className="mt-1 leading-5" data-testid="collection-card-meta">
                      {meta}
                    </Text>
                    <Text
                      size="sm"
                      tone={schedule ? "default" : "muted"}
                      className="leading-5"
                      data-testid="collection-card-schedule"
                    >
                      {schedule ? t("cardSchedule", { schedule }) : t("notScheduled")}
                    </Text>
                  </Link>
                </Card>
              );
            })}
          </Grid>
        )}
      </PageSection>
    </>
  );
}
