"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

import { CurrentBoardProvider } from "@/components/current-board-context";
import { SidebarProvider } from "@/components/sidebar-context";
import { UpdateProvider } from "@/components/update-context";
import { ConfigOverridesProvider } from "@/hooks/use-config-overrides";
import { FormatPreferencesProvider } from "@/hooks/use-format-preferences";
import { ThemeProvider } from "@/hooks/use-theme";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 1000 * 60, // 1 minute
            refetchOnWindowFocus: false,
            refetchOnMount: true, // Refetch on mount to ensure invalidated queries update (critical for cache busting)
            gcTime: 1000 * 60 * 5, // Keep unused data in cache for 5 minutes
            retry: 2, // Retry failed requests twice
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000), // Exponential backoff: 1s, 2s, max 30s
            networkMode: "online", // Only retry when online
          },
          mutations: {
            // Never retry a write: most are not idempotent, and a retried
            // backup import (or create) ran twice per click. A mutation that
            // is safe to repeat can opt in with its own `retry`.
            retry: 0,
            networkMode: "online",
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <SidebarProvider>
          <CurrentBoardProvider>
            <ConfigOverridesProvider>
              <FormatPreferencesProvider>
                <UpdateProvider>{children}</UpdateProvider>
              </FormatPreferencesProvider>
            </ConfigOverridesProvider>
          </CurrentBoardProvider>
        </SidebarProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
