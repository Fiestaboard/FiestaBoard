/**
 * React NodeView for Color Tile nodes
 * Displays {{red}}, {{blue}}, etc. as solid colored tiles
 * Can be dragged and dropped, deleted with backspace, and copied/pasted
 */
import { Box, Text, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@fiestaboard/ui";
import type { ReactNodeViewProps } from "@tiptap/react";
import { NodeViewWrapper } from "@tiptap/react";
import React from "react";

import { useTranslations } from "@/i18n/translations";
import { shownColorName, tileColor } from "@/lib/board-colors";
import { cn } from "@/lib/utils";

import { useEditorTileColors } from "../tile-colors-context";

/** Attributes ColorTileNode declares (see extensions/color-tile-node.ts). */
interface ColorTileAttrs {
  color: string;
  code: number;
}

export function ColorTileNodeView({ node }: ReactNodeViewProps) {
  const t = useTranslations("templateEditor");
  const { color, code } = node.attrs as ColorTileAttrs;
  // Drawn and named as the target display shows it, from its device model's
  // palette; the token itself is unchanged. `filled` (code 71) resolves to its
  // closest flap (black) rather than a red fallback (issue #2359), as does
  // anything unrecognized.
  const palette = useEditorTileColors();
  const token = color.toLowerCase();
  const bgColor = tileColor(token, palette);
  const shown = shownColorName(token, palette);

  // Match board display styling with 3D effect
  const boxShadow = `
    0 2px 4px rgba(0,0,0,0.3),
    inset 0 1px 1px rgba(255,255,255,0.15),
    inset 0 -1px 1px rgba(0,0,0,0.25),
    inset 1px 0 1px rgba(255,255,255,0.1),
    inset -1px 0 1px rgba(0,0,0,0.2)
  `;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <NodeViewWrapper
            as="span"
            className={cn(
              "relative rounded-[3px] cursor-grab",
              "transition-all duration-150",
              "hover:scale-105",
              "active:cursor-grabbing active:scale-100",
            )}
            data-drag-handle
            style={{
              backgroundColor: bgColor,
              // A board wider than 22 columns sizes tiles to its cell (Y-4): pitch − 2.
              width: "var(--template-tile, 1.5ch)",
              height: "var(--template-tile-h, 1rem)",
              maxHeight: "var(--template-tile-h, 1rem)",
              minHeight: "var(--template-tile-h, 1rem)",
              boxShadow,
              display: "inline-block",
              verticalAlign: "middle",
              marginLeft: "1px",
              marginRight: "1px",
              whiteSpace: "nowrap",
            }}
          >
            {/* Subtle split flip effect - horizontal line in middle */}
            <Box className="absolute top-1/2 left-0 right-0 h-[1px] bg-black/10" />

            {/* Subtle gradient for curvature */}
            <Box
              className="absolute inset-0 pointer-events-none rounded-[3px]"
              style={{
                background: "linear-gradient(180deg, rgba(255,255,255,0.15) 0%, transparent 50%, rgba(0,0,0,0.2) 100%)",
              }}
            />

            {/* Block character gives the browser selectable text so the native
          selection highlight (blue overlay) is visible on the tile.
          Transparent color keeps it invisible until selected.
          Kept as a raw <span>: this is a selection-anchor inside TipTap's
          contentEditable and all styling is inline; wrapping it in <Text>
          would inject text-foreground/text-sm classes that could disturb the
          transparent-until-selected geometry. Correctness over coverage. */}
            {/* eslint-disable-next-line react/forbid-elements -- selection-anchor span in TipTap contentEditable with all-inline styling; Text would inject classes that disturb the transparent-until-selected geometry */}
            <span
              aria-label={`${shown} color tile`}
              style={{
                position: "absolute",
                inset: 0,
                color: "transparent",
                overflow: "hidden",
                lineHeight: "1rem",
                fontSize: "1rem",
                pointerEvents: "none",
              }}
            >
              {"\u2588"}
            </span>
          </NodeViewWrapper>
        </TooltipTrigger>
        <TooltipContent>
          <Text>{t("colorTileTooltip", { color: shown, code })}</Text>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
