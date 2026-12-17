import { useQuery } from "@tanstack/react-query";

import { isVirtualBoard } from "@/components/settings/output-boards";
import { useBoardCurrentMessage, useStatus } from "@/hooks/use-board";
import { VIEWER_SESSIONS_QUERY_KEY } from "@/hooks/use-displays-needing-a-look";
import { PANELS_QUERY_KEY } from "@/hooks/use-panel-targets";
import { api, type BoardInstance, sessionsApi } from "@/lib/api";
import { displayConnection, type DisplayConnectionKind, isBoardOutOfSync } from "@/lib/display-connection";
import { panelViewer } from "@/lib/status-banners";

/**
 * One display's status by the Displays list's rule ({@link displayConnection}).
 * Reads the shared status poll, the board's current-message query and — only
 * for a FiestaPanel — the panels list and viewer sessions, all under the keys
 * the list and the header already use, so it adds no request of its own.
 */
export function useDisplayConnection(
  board: Pick<BoardInstance, "id" | "paused" | "output" | "api_mode">,
): DisplayConnectionKind {
  // A failed refresh leaves the last answer cached; it is not evidence now
  // (independent review 2026-12-16), so the status reads as unknown until it recovers.
  const { data: status, isError: statusFailed } = useStatus();
  const { data: state } = useBoardCurrentMessage(board.id, { poll: !board.paused });
  const virtual = isVirtualBoard(board);
  const { data: panels } = useQuery({
    queryKey: PANELS_QUERY_KEY,
    queryFn: () => api.listPanels(),
    staleTime: 60_000,
    enabled: virtual,
  });
  const { data: sessions } = useQuery({
    queryKey: VIEWER_SESSIONS_QUERY_KEY,
    queryFn: () => sessionsApi.listSessions(),
    enabled: virtual,
    // Sign-in off answers 401: viewers are unknown, so nothing is claimed.
    retry: false,
    refetchInterval: 60_000,
  });
  const panel = panels?.panels.find((item) => item.board_id === board.id);
  const viewer =
    panel && !panel.is_display && sessions ? panelViewer(panel.id, sessions.sessions, Date.now()) : undefined;
  return displayConnection({
    status: statusFailed ? undefined : status?.boards?.[board.id],
    paused: board.paused === true,
    outOfSync: isBoardOutOfSync(state),
    viewer,
    virtual,
  });
}
