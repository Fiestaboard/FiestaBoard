// One rule for what a display's status is, so the Displays list, a display's
// Overview and Home's "Other displays" never disagree (a FiestaPanel TV once
// read "Online" in the list and "Status unavailable" in its own Overview).

import type { BoardCurrentMessageResponse, BoardStatus } from "@/lib/api";

/** Keys under `displays.fleet` in the messages files. */
export type DisplayConnectionKind =
  | "notConfigured"
  | "unreachable"
  | "outOfSync"
  | "noViewer"
  | "paused"
  | "online"
  | "unknown";

export interface DisplayConnectionInput {
  /** The board's entry in the hub's status poll. */
  status?: BoardStatus | null;
  /** The board's own paused flag (the status poll's is also read). */
  paused?: boolean;
  /** What the board shows differs from what the hub sent. */
  outOfSync?: boolean;
  /** For a FiestaPanel: whether a signed-in TV is showing it (unknown when sign-in is off). */
  viewer?: { showing: boolean } | null;
  /**
   * A board with no reachability probe (a FiestaPanel, drawn in memory). Only
   * then does a configured ("connected") output count as Online: for a
   * physical board "connected" comes from its settings, and it is not Online
   * until the hub has reached it.
   */
  virtual?: boolean;
}

/** The kinds that put a display under "Needs a look". */
export const ATTENTION_KINDS: ReadonlyArray<DisplayConnectionKind> = [
  "notConfigured",
  "unreachable",
  "outOfSync",
  "noViewer",
];

/**
 * The display's status, most urgent first. An absent health report never
 * means Online: Online needs the hub to have reached the board, a signed-in
 * TV showing it, or — for a board with no probe — its output to report
 * connected.
 */
export function displayConnection({
  status,
  paused,
  outOfSync,
  viewer,
  virtual = false,
}: DisplayConnectionInput): DisplayConnectionKind {
  const health = status?.health;
  if (status?.error || status?.configured === false) return "notConfigured";
  if (health && (health.reachable === false || health.breaker_open === true)) return "unreachable";
  if (outOfSync) return "outOfSync";
  if (viewer?.showing === false) return "noViewer";
  if (paused || status?.paused) return "paused";
  if (
    health?.reachable === true ||
    (virtual && status?.output_status?.state === "connected") ||
    viewer?.showing === true
  ) {
    return "online";
  }
  return "unknown";
}

export function displayConnectionTone(kind: DisplayConnectionKind): "success" | "danger" | "warning" | "neutral" {
  switch (kind) {
    case "online":
      return "success";
    case "notConfigured":
    case "unreachable":
    case "outOfSync":
      return "danger";
    case "noViewer":
      return "warning";
    default:
      return "neutral";
  }
}

/** Overwritten on the device, or the frame read back differs from the one sent. */
export function isBoardOutOfSync(
  state?: Partial<Pick<BoardCurrentMessageResponse, "characters" | "expected_characters" | "overwritten_at">> | null,
): boolean {
  if (!state) return false;
  if (state.overwritten_at) return true;
  return (
    state.characters != null &&
    state.expected_characters != null &&
    JSON.stringify(state.characters) !== JSON.stringify(state.expected_characters)
  );
}
