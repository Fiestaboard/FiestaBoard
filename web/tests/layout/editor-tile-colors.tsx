import "../../app/globals.css";

import { Stack, Text } from "@fiestaboard/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";

import { ScaledBoardDisplay } from "@/components/scaled-board-display";
import { TipTapTemplateEditor } from "@/components/tiptap-template-editor/TipTapTemplateEditor";
import { boardTileColors } from "@/lib/device-preview";

/**
 * The rich editor and the board preview, side by side, for a white and a black
 * Vestaboard: both draw colour tiles from the board's device model
 * (`boardTileColors`), so they agree with each other and with the hardware.
 */
const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
// The editor holds the template; the board draws its rendered markup.
const TEMPLATE = "{{white}}{{black}}{{red}} HI";
const RENDERED = "{white}{black}{red} HI";

function Board({ color }: { color: "white" | "black" }) {
  const board = { device_model: "vestaboard_note", board_color: color };
  const tileColors = boardTileColors(board);
  return (
    <section data-testid={`${color}-board`} className="min-w-0">
      <Stack gap="2">
        <Text size="xs" tone="muted">
          {color} Vestaboard Note
        </Text>
        <TipTapTemplateEditor value={TEMPLATE} onChange={() => {}} showToolbar={false} tileColors={tileColors} />
        <ScaledBoardDisplay isStatic message={RENDERED} deviceType="note" boardType={color} tileColors={tileColors} />
      </Stack>
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <Stack gap="6" className="p-6">
      <Board color="white" />
      <Board color="black" />
    </Stack>
  </QueryClientProvider>,
);
