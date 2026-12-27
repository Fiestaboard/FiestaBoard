import { PageLayout } from "@fiestaboard/ui";
import { GalleryHorizontalEnd } from "lucide-react";
import { Outlet } from "react-router";

import { SectionShell } from "@/components/section-shell";
import { useCollections } from "@/hooks/use-board";
import { useParams, usePathname } from "@/hooks/use-router";
import { useTranslations } from "@/i18n/translations";
import { useDocumentTitle } from "@/lib/document-title";

// Keep the existing public utility/form imports stable.
export type { IntervalUnit } from "@/components/collection-form";
export { CollectionForm, formatInterval, parseCustomInterval, splitInterval } from "@/components/collection-form";

export default function CollectionsLayout() {
  const t = useTranslations("collections");
  const tc = useTranslations("common");
  const pathname = usePathname();
  const { collectionId } = useParams<{ collectionId?: string }>();
  const { data, isLoading } = useCollections();
  const isNew = pathname === "/collections/new";
  const collection = data?.collections.find((item) => item.id === collectionId);
  const tMeta = useTranslations("metadata");
  // The tab names the library, a new Collection, or the open one by name
  // once it has loaded (2.4.2).
  useDocumentTitle(
    tMeta("titleFormat", {
      name: isNew ? t("newCollection") : (collection?.name ?? (collectionId ? t("editCollection") : t("title"))),
    }),
  );
  const detail = isNew
    ? { id: "new", title: t("newCollection"), description: t("createDescription") }
    : collectionId
      ? {
          id: collectionId,
          title: collection?.name ?? (isLoading ? tc("loading") : t("editCollection")),
          description: t("editDescription"),
        }
      : null;
  if (detail)
    return (
      <PageLayout railBreakpoint="md">
        <Outlet />
      </PageLayout>
    );
  return (
    <SectionShell
      icon={GalleryHorizontalEnd}
      title={t("title")}
      description={t("description")}
      href="/collections"
      detail={detail}
    >
      <Outlet />
    </SectionShell>
  );
}
