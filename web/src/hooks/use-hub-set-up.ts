import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";

/** The shared auth-status query key (also read by the sidebar's settings menu). */
export const AUTH_STATUS_QUERY_KEY = ["auth-status"] as const;

/**
 * False while the hub still needs its first admin account: before that every
 * settings read answers 409 "setup required", so the app-wide providers wait
 * rather than fill the console with refusals (A21). `/auth/status` needs no
 * session. If the status cannot be read the hub is treated as set up, so a
 * hiccup never leaves the app without its settings. Re-asked every few
 * seconds while setup is pending, and /login refreshes it once setup is done.
 */
export function useHubSetUp({ enabled = true }: { enabled?: boolean } = {}): boolean {
  const { data, isError } = useQuery({
    queryKey: AUTH_STATUS_QUERY_KEY,
    queryFn: api.getAuthStatus,
    staleTime: 30_000,
    retry: false,
    enabled,
    refetchInterval: (query) => (query.state.data?.setup_required ? 5_000 : false),
  });
  return isError || (data !== undefined && !data.setup_required);
}
