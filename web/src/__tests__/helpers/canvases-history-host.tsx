// A test host for the canvas editors (canvas stage R1): it holds the page's
// canvases and the one canvases history the way PageBuilder does, so a pad,
// panel or bar under test records into it and its Undo / Redo step it.
import { type ReactNode, useRef, useState } from "react";

import type { CanvasChangeOptions } from "@/components/canvas-editor/canvases-panel";
import { useCanvasesHistory } from "@/hooks/use-canvases-history";
import type { Canvas } from "@/lib/api";

export interface HostedCanvases {
  canvases: Canvas[];
  onChange: (next: Canvas[], options?: CanvasChangeOptions) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

export function CanvasesHistoryHost({
  initial,
  spy,
  children,
}: {
  initial: Canvas[];
  /** Every canvases list the host takes (changes, undos and redos). */
  spy?: (canvases: Canvas[]) => void;
  children: (hosted: HostedCanvases) => ReactNode;
}) {
  const [canvases, setCanvases] = useState(initial);
  const ref = useRef(canvases);
  ref.current = canvases;
  const history = useCanvasesHistory();
  const take = (next: Canvas[]) => {
    ref.current = next;
    spy?.(next);
    setCanvases(next);
  };
  const selection = { activeId: null, selected: false };
  return (
    <>
      {children({
        canvases,
        onChange: (next, options) => {
          history.record({ before: ref.current, selection, after: next, key: options?.key, burstMs: options?.burstMs });
          take(next);
        },
        onUndo: () => {
          const restore = history.undo(ref.current, selection);
          if (restore) take(restore.canvases);
        },
        onRedo: () => {
          const restore = history.redo(ref.current, selection);
          if (restore) take(restore.canvases);
        },
        canUndo: history.canUndo,
        canRedo: history.canRedo,
      })}
    </>
  );
}
