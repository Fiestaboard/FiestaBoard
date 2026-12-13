import { useCallback, useState } from "react";

import type { DeviceType } from "@/lib/api";

/**
 * Owner decision D2 (BB-E-3): the Creator IDE Explorer is collapsible. It
 * opens by default where there are several boards to find your way around (a
 * Note array) and starts closed for a single Flagship or Note, which get the
 * width instead (Figma 53:137378 draws no Explorer; 184:159319 "Full IDE"
 * does). Z-7 (FABLE-WALK-5): a FiestaPanel starts closed too: its one big
 * board needs the width more than any list (Den TV's board went 541 → 445 px
 * at 1440 for an Explorer that on Frame Art held one sentence). A choice the
 * reader made for the kind still wins (readExplorerOpen).
 */
export function explorerOpenByDefault(kind: DeviceType): boolean {
  return kind === "note_array";
}

const storageKey = (kind: DeviceType) => `fiestaboard_ide_explorer:${kind}`;

/**
 * Whether an open Explorer gets a column of its own (>= 1280 px). Narrower it
 * is an overlay on the template (D8), so it never opens there on arrival, by
 * default or from a remembered choice, and a toggle made there is not
 * remembered for the wide editor (X-4 a: Den TV at 1024 lost 220 of its
 * template card's 332 px to it).
 */
export function explorerFitsBeside(): boolean {
  try {
    return window.matchMedia("(min-width: 1280px)").matches;
  } catch {
    return true;
  }
}

function readExplorerOpen(kind: DeviceType): boolean {
  if (!explorerFitsBeside()) return false;
  try {
    const stored = localStorage.getItem(storageKey(kind));
    if (stored === "open" || stored === "closed") return stored === "open";
  } catch {}
  return explorerOpenByDefault(kind);
}

/**
 * Whether the Explorer is open for pages of this board kind, and a setter
 * that remembers the reader's choice for that kind (not for every page).
 */
export function useExplorerOpen(kind: DeviceType): [boolean, (open: boolean) => void] {
  const [state, setState] = useState(() => ({ kind, open: readExplorerOpen(kind) }));
  // Another page of another kind: that kind's choice, read during render
  // (not in an effect) so the column never flashes the old one.
  if (state.kind !== kind) setState({ kind, open: readExplorerOpen(kind) });
  const setOpen = useCallback(
    (open: boolean) => {
      setState({ kind, open });
      if (!explorerFitsBeside()) return;
      try {
        localStorage.setItem(storageKey(kind), open ? "open" : "closed");
      } catch {}
    },
    [kind],
  );
  return [state.kind === kind ? state.open : readExplorerOpen(kind), setOpen];
}
