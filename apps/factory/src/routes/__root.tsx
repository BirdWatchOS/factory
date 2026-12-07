/// <reference types="vite/client" />
import { AnchoredToastProvider, ToastProvider } from "@birdwatch/factory-ui/src/components/toast";
import { SharedTooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { TooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";
import type { ConvexQueryClient } from "@convex-dev/react-query";
import { ConvexBetterAuthProvider } from "@convex-dev/better-auth/react";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  rootRouteId,
  Scripts,
  useRouteContext,
} from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

import { authClient } from "~/lib/auth-client";
import { loadSession, rememberSession } from "~/lib/session";
import { serverThemeClass, THEME_SCRIPT } from "~/lib/theme";
import { TimeZoneProvider } from "~/lib/time";
import appCss from "~/styles/app.css?url";
// Inter's Latin file, preloaded so Windows and Linux render text in Inter from the first paint
// instead of swapping fonts after the stylesheet asks for it. The stylesheet's @font-face
// (@fontsource-variable/inter) points at the same hashed file.
import interLatin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";

/**
 * What every route's context holds: the two clients from createRouter, then what root
 * beforeLoad adds (isAuthenticated, token, ui).
 */
export interface RouterContext {
  queryClient: QueryClient;
  convexQueryClient: ConvexQueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Factory" },
      { name: "description", content: "Factory: people and coding agents working on one board." },
    ],
    links: [
      {
        rel: "preload",
        href: interLatin,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  beforeLoad: async ({ context }) => {
    const session = await loadSession();
    // Server only: authenticates the loaders' Convex queries for this one request.
    if (typeof window === "undefined" && session.token) {
      context.convexQueryClient.serverHttpClient?.setAuth(session.token);
    }
    return { isAuthenticated: session.token !== null, token: session.token, ui: session.ui };
  },
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootComponent() {
  const { convexQueryClient, token, ui } = Route.useRouteContext();
  // Seeds the browser's session memory with what the server rendered, so later navigations
  // and hover preloads need no server round trip.
  useEffect(() => {
    rememberSession({ token, ui });
  }, [token, ui]);
  // router.tsx creates the Convex client with expectAuth, which holds every query, mutation and
  // action until a token is set. Signed out, the auth provider never sets one, so the public
  // pages (the invite page) would wait forever. An empty token lets them run without a session;
  // signing in reloads the page, and the provider then sets the real token.
  const signedOut = token === null;
  useEffect(() => {
    if (signedOut) convexQueryClient.convexClient.setAuth(async () => null);
  }, [signedOut, convexQueryClient]);
  return (
    <ConvexBetterAuthProvider
      client={convexQueryClient.convexClient}
      authClient={authClient}
      initialToken={token}
    >
      <TimeZoneProvider value={ui.tz}>
        <TooltipProvider>
          <SharedTooltipProvider>
            <ToastProvider>
              <AnchoredToastProvider>
                <Outlet />
              </AnchoredToastProvider>
            </ToastProvider>
          </SharedTooltipProvider>
        </TooltipProvider>
      </TimeZoneProvider>
    </ConvexBetterAuthProvider>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  const theme = useRouteContext({
    from: rootRouteId,
    select: (context) => context.ui?.theme ?? "system",
  });
  // Fixed at first render: later theme changes go straight to the DOM (lib/theme.ts), so React
  // never puts back a class the theme script set.
  const [htmlClass] = useState(() => serverThemeClass(theme));
  return (
    <html lang="en" className={htmlClass} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[200] focus:rounded-md focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
