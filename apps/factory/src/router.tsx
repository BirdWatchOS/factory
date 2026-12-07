import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { RouteNotFound } from "~/components/not-found";
import { RouteError } from "~/components/route-error";
import { handleChunkLoadErrors } from "~/lib/chunk-reload";

import { routeTree } from "./routeTree.gen";

// Called once in the browser and once per request on the server, so the query cache and the
// server's Convex HTTP client (and the session token it carries) belong to one request.
export function getRouter() {
  const url = import.meta.env.VITE_CONVEX_URL as string | undefined;
  if (!url) throw new Error("VITE_CONVEX_URL is not set");
  // expectAuth: queries wait until the session token is known, so the first render is the
  // signed-in one.
  const convexQueryClient = new ConvexQueryClient(url, { expectAuth: true });
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        queryKeyHashFn: convexQueryClient.hashFn(),
        queryFn: convexQueryClient.queryFn(),
        // Keep a left page's subscription for 2 minutes, so going back shows live data at once.
        gcTime: 120_000,
        // "online" would pause queries and writes while the browser reports offline; Convex
        // queues writes itself and applies their optimistic changes at once.
        networkMode: "always",
      },
      mutations: { networkMode: "always" },
    },
  });
  convexQueryClient.connect(queryClient);

  const router = createRouter({
    routeTree,
    context: { queryClient, convexQueryClient },
    defaultPreload: "intent",
    // Convex keeps loaded data live, so the router never needs to treat it as stale.
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    defaultErrorComponent: RouteError,
    defaultNotFoundComponent: RouteNotFound,
  });
  setupRouterSsrQueryIntegration({ router, queryClient });
  if (typeof window !== "undefined") handleChunkLoadErrors();
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
