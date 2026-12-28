import { type TilePalette } from "@fiestaboard/ui";
import { createContext, type ReactNode, useContext } from "react";

/**
 * How the display the template is written for draws its colour codes, from
 * its device model (`boardTileColors`). A context rather than a prop because
 * the colour-tile node views are created by ProseMirror and take no props.
 * `undefined`: no display known, every code drawn as named.
 */
const EditorTileColorsContext = createContext<TilePalette | undefined>(undefined);

export function EditorTileColors({ value, children }: { value: TilePalette | undefined; children: ReactNode }) {
  return <EditorTileColorsContext.Provider value={value}>{children}</EditorTileColorsContext.Provider>;
}

export function useEditorTileColors(): TilePalette | undefined {
  return useContext(EditorTileColorsContext);
}
