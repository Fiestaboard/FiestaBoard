import { createContext, useContext } from "react";

import type { BoardType } from "@/lib/board-colors";

/**
 * Colour of the board the template is written for, provided by the editor's
 * host. A context rather than a prop because the colour-tile node views, which
 * need it too, are instantiated by ProseMirror and take no props from us.
 */
export const BoardTypeContext = createContext<BoardType>("black");

export function useBoardType(): BoardType {
  return useContext(BoardTypeContext);
}
