"use client";
// What every page shares: the query client (TanStack Query, with the app's data layer in
// src/data/), tooltips, toasts and the pending navigation (lib/router.tsx).
import { AnchoredToastProvider, ToastProvider } from "@birdwatch/factory-ui/src/components/toast";
import { SharedTooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { TooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, Suspense, useEffect, useState } from "react";

import { retryDelay, shouldRetry } from "~/data/retry";
import { handleChunkLoadErrors } from "~/lib/chunk-reload";
import { NavigationEvents } from "~/lib/router";
import { toastPosition, useToastPlace } from "~/lib/toast-place";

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

/** The toasts, placed so they never cover the top bar or a page's toolbar (lib/toast-place.ts). */
function AppToasts({ children }: { children: ReactNode }) {
  const panelOpen = useToastPlace((state) => state.panelOpen);
  return <ToastProvider position={toastPosition(panelOpen)}>{children}</ToastProvider>;
}

export function Providers({ children }: { children: ReactNode }) {
  // One query client for the life of the tab.
  const [queryClient] = useState(newQueryClient);
  useEffect(() => {
    handleChunkLoadErrors();
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <SharedTooltipProvider>
          <AppToasts>
            <AnchoredToastProvider>{children}</AnchoredToastProvider>
          </AppToasts>
        </SharedTooltipProvider>
      </TooltipProvider>
      <Suspense fallback={null}>
        <NavigationEvents />
      </Suspense>
    </QueryClientProvider>
  );
}
