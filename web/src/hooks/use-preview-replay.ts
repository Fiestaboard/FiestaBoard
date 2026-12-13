"use client";

import { useCallback, useEffect, useState } from "react";

type Phase = "idle" | "queued" | "blank" | "armed" | "playing";

export interface PreviewReplay<L = unknown> {
  /** What the board shows: the message, or a blank board while a replay starts. */
  message: string | null;
  /**
   * An LED board's canvas layers: the ones given, or none while a replay
   * starts, so the whole picture — text and pixels — plays from blank.
   */
  layers: L | undefined;
  /** Pass to the board's `animate`: on only while a replay plays. */
  animate: boolean;
  /** True from Replay until the next change to the message or the layers. */
  replaying: boolean;
  /** Play the board's animation from a blank board to the current picture. */
  replay: () => void;
}

/**
 * The editor's preview never animates while you edit (owner decision D7,
 * BB-E-9): every change snaps. Replay plays the board's real animation on
 * demand — the split-flap cascade, or an LED display's transition.
 *
 * A board animates a change only while animations are on, so a replay runs
 * over three frames: blank the board with animations off (it snaps to
 * blank), switch animations on, then bring the picture back so it plays from
 * blank. On a split-flap board every tile flaps from blank to its character;
 * on an LED board the picture is the message AND its canvas `layers`, so the
 * blank frames drop the layers too (a canvas-only page would otherwise have
 * nothing to play, FABLE-2704).
 *
 * The next change to the message or to the layers ends the replay, so it
 * snaps again. That matters on an LED board: its transitions (slide, wipe,
 * fade, dissolve) play any pixel change, so a replay left on would animate
 * every later canvas edit. Layers are compared by identity: a new render is a
 * new array, and ending a replay on an unchanged picture shows nothing.
 *
 * Replay pressed while the preview's render is still on its way (`loading`,
 * BB-E-33) waits for it and plays that picture, instead of starting on
 * nothing and being snapped off. A blank page has nothing loading, so Replay
 * there plays the blank board and leaves nothing queued for the next edit.
 */
export function usePreviewReplay<L = unknown>(
  message: string | null,
  { loading = false, layers }: { loading?: boolean; layers?: L } = {},
): PreviewReplay<L> {
  const [state, setState] = useState<{ phase: Phase; of: string | null; layers: L | undefined }>({
    phase: "idle",
    of: message,
    layers,
  });
  const changed = state.of !== message || state.layers !== layers;

  // A picture change during render (a state adjustment, not an effect): the
  // first real render starts a queued replay; any other edit ends a replay
  // for good, even if a later edit brings the same picture back.
  if (state.phase === "queued") {
    if (!loading) setState({ phase: "blank", of: message, layers });
    else if (changed) setState({ phase: "queued", of: message, layers });
  } else if (state.phase !== "idle" && changed) {
    setState({ phase: "idle", of: message, layers });
  }

  // Blank → armed → playing, one frame apart.
  const phase = state.phase;
  useEffect(() => {
    const next: Partial<Record<Phase, Phase>> = { blank: "armed", armed: "playing" };
    const to = next[phase];
    if (!to) return;
    const frame = requestAnimationFrame(() =>
      setState((current) => (current.phase === phase ? { ...current, phase: to } : current)),
    );
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  const replay = useCallback(() => {
    setState({ phase: loading ? "queued" : "blank", of: message, layers });
  }, [message, layers, loading]);

  const replaying = state.phase !== "idle" && state.phase !== "queued" && !changed;
  if (!replaying) return { message, layers, animate: false, replaying: false, replay };
  if (state.phase === "blank") return { message: "", layers: undefined, animate: false, replaying, replay };
  if (state.phase === "armed") return { message: "", layers: undefined, animate: true, replaying, replay };
  return { message, layers, animate: true, replaying, replay };
}
