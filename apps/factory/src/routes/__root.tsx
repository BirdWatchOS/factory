/// <reference types="vite/client" />
import { AnchoredToastProvider, ToastProvider } from "@birdwatch/factory-ui/src/components/toast";
import { SharedTooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { TooltipProvider } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";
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

import { loadSession, rememberSession } from "~/lib/session";
import { serverThemeClass, THEME_SCRIPT } from "~/lib/theme";
import { TimeZoneProvider } from "~/lib/time";
import appCss from "~/styles/app.css?url";
// Inter's Latin file, preloaded so Windows and Linux render text in Inter from the first paint
// instead of swapping fonts after the stylesheet asks for it. The stylesheet's @font-face
// (@fontsource-variable/inter) points at the same hashed file.
import interLatin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";

/**
 * What every route's context holds: the query client from createRouter, then what root
 * beforeLoad adds (isAuthenticated, realtimeNamespace, ui).
 */
export interface RouterContext {
  queryClient: QueryClient;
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
  beforeLoad: async () => {
    const session = await loadSession();
    return {
      isAuthenticated: session.signedIn,
      realtimeNamespace: session.realtimeNamespace,
      ui: session.ui,
    };
  },
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootComponent() {
  const { isAuthenticated, realtimeNamespace, ui } = Route.useRouteContext();
  // Seeds the browser's session memory with what the server rendered, so later navigations
  // and hover preloads need no server round trip.
  useEffect(() => {
    rememberSession({ signedIn: isAuthenticated, realtimeNamespace, ui });
  }, [isAuthenticated, realtimeNamespace, ui]);
  return (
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
