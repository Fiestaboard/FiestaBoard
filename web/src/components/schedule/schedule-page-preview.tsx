import { Box, Text } from "@fiestaboard/ui";
import { useQuery } from "@tanstack/react-query";

import { BoardViewport } from "@/components/board-viewport";
import { useCurrentBoard } from "@/components/current-board-context";
import { DevicePreview } from "@/components/device-preview";
import { api, isCollectionId, type Page } from "@/lib/api";
import { boardTileColors, resolveBoardModel } from "@/lib/device-preview";
/** Render only the identified page in this evidence context; null means no winner. */
export function SchedulePagePreview({
  pageId,
  pages,
  at,
  boardId,
  values,
  missing,
  label,
}: {
  pageId: string | null | undefined;
  pages: Page[];
  at: string;
  boardId?: string;
  values?: Record<string, unknown>;
  missing?: string[];
  label: string;
}) {
  const { boards, currentBoard } = useCurrentBoard();
  const target = boardId ? boards?.find((board) => board.id === boardId) : currentBoard;
  const model = resolveBoardModel(target);
  const collection = useQuery({
    queryKey: ["schedule-preview-collection", pageId, at, values, missing],
    queryFn: () => api.dryRunCollection(pageId!, { at, values, missing }),
    enabled: !!pageId && isCollectionId(pageId),
    retry: false,
  });
  const resolvedId = isCollectionId(pageId) ? collection.data?.page_id : pageId;
  const page = pages.find((entry) => entry.id === resolvedId);
  const detail = useQuery({
    queryKey: ["schedule-preview-page", resolvedId],
    queryFn: () => api.getPage(resolvedId!),
    enabled: !!resolvedId && !isCollectionId(resolvedId) && !page?.template,
    retry: false,
  });
  const resolved = page?.template ? page : detail.data;
  const preview = useQuery({
    queryKey: [
      "schedule-preview-at",
      boardId,
      at,
      resolvedId,
      values ?? null,
      missing ?? null,
      resolved?.revision,
      resolved?.template,
    ],
    queryFn: () => api.previewSchedulePage(resolved!, at, boardId, values, missing),
    enabled: !!resolvedId && !!resolved?.template,
    retry: false,
  });
  if (!pageId) return null;
  // A collection with no page at that instant shows nothing, as before.
  if (isCollectionId(pageId) && collection.isSuccess && !collection.data?.page_id) return null;
  const failure = collection.error ?? detail.error ?? preview.error;
  if (!preview.data || !resolved) {
    // Until the picture arrives (or if it cannot), an empty board of the same
    // shape holds its place, so what sits below it (the inspector's Edit,
    // Delete and Enabled) does not jump when it lands.
    return (
      <Box className="relative" aria-busy={failure ? undefined : true} data-slot="schedule-preview-pending">
        <DevicePreview model={model} message={null} ledLayout={target?.led_layout} size="sm" previewLabel={label}>
          <BoardViewport
            boardType={target?.board_color}
            tileColors={boardTileColors(target)}
            code62Glyph={target?.code62_glyph}
            message=""
            deviceType={resolved?.device_type ?? target?.device_type}
            notesWide={resolved?.notes_wide}
            notesTall={resolved?.notes_tall}
            gridRows={resolved?.grid_rows ?? target?.grid_rows ?? undefined}
            gridCols={resolved?.grid_cols ?? target?.grid_cols ?? undefined}
            layout="phone-hero"
            regionLabel={label}
          />
        </DevicePreview>
        {failure && (
          <Text
            role="alert"
            tone="destructive"
            className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-background/90 p-2 text-center"
          >
            {failure.message}
          </Text>
        )}
      </Box>
    );
  }
  const picture = preview.data;
  return (
    <DevicePreview
      model={model}
      layers={picture.layers}
      ledLayout={target?.led_layout}
      message={picture.lines.join("\n")}
      size="sm"
      previewLabel={label}
    >
      <BoardViewport
        boardType={target?.board_color}
        tileColors={boardTileColors(target)}
        code62Glyph={target?.code62_glyph}
        message={picture.lines.join("\n")}
        deviceType={resolved.device_type}
        notesWide={resolved.notes_wide}
        notesTall={resolved.notes_tall}
        gridRows={resolved.grid_rows ?? undefined}
        gridCols={resolved.grid_cols ?? undefined}
        layout="phone-hero"
        regionLabel={label}
      />
    </DevicePreview>
  );
}
