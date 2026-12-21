"use client";
// What every page shares: the query client (TanStack Query, with the app's data layer in
// src/data/), tooltips, toasts (in the corner lib/toast-place.ts picks) and the pending
// navigation (lib/router.tsx).
import { AnchoredToastProvider, ToastProvider } from "@birdwatch/factory-ui/src/components/toast";
import { SharedTooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { TooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, Suspense, useEffect, useState } from "react";

import { retryDelay, shouldRetry } from "~/data/retry";
import { handleChunkLoadErrors } from "~/lib/chunk-reload";
import { NavigationEvents } from "~/lib/router";
import { useToastCorner } from "~/lib/toast-place";

function newQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Keep a left page's data for 2 minutes, so going back shows it at once.
        gcTime: 120_000,
        // "online" would pause queries and writes while the browser reports offline. Writes
        // apply their optimistic changes at once and fail (putting them back) when the network
        // is down, instead of waiting unseen.
        networkMode: "always",
        // A read refused by a rate limit waits the seconds the server asked for, and one refused
        // as from an older build is not tried again (data/retry.ts).
        retry: shouldRetry,
        retryDelay,
      },
      mutations: { networkMode: "always" },
    },
  });
}

export function Providers({ children }: { children: ReactNode }) {
  // One query client for the life of the tab.
  const [queryClient] = useState(newQueryClient);
  const toastCorner = useToastCorner();
  useEffect(() => {
    handleChunkLoadErrors();
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SharedTooltipProvider>
          <ToastProvider position={toastCorner}>
            <AnchoredToastProvider>{children}</AnchoredToastProvider>
          </ToastProvider>
        </SharedTooltipProvider>
      </TooltipProvider>
      <Suspense fallback={null}>
        <NavigationEvents />
      </Suspense>
    </QueryClientProvider>
  );
}
