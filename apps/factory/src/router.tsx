import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";

import { RouteNotFound } from "~/components/not-found";
import { RouteError } from "~/components/route-error";
import { handleChunkLoadErrors } from "~/lib/chunk-reload";

import { routeTree } from "./routeTree.gen";

// Called once in the browser and once per request on the server, so the query cache belongs to
// one request. On the server, backend queries run in process with that request's cookies
// (data/call.ts).
export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Keep a left page's data for 2 minutes, so going back shows it at once.
        gcTime: 120_000,
        // "online" would pause queries and writes while the browser reports offline. Writes
        // apply their optimistic changes at once and fail (putting them back) when the network
        // is down, instead of waiting unseen.
        networkMode: "always",
      },
      mutations: { networkMode: "always" },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    // Live updates keep loaded data fresh, so the router never needs to treat it as stale.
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
