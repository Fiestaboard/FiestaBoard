import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";

/**
 * Whether sign-in is on (`/auth/status`), on the cache key the account menu
 * already reads. Signed-in TVs (`GET /auth/sessions`) exist only then: with
 * sign-in off the hub answers 401, so a caller polling the TV list waits on
 * this instead of logging a console error every minute (B20).
 */
export function useSignInEnabled(): boolean {
  const { data } = useQuery({
    queryKey: ["auth-status"],
    queryFn: api.getAuthStatus,
    staleTime: 30_000,
    retry: false,
  });
  return data?.enabled === true;
}
