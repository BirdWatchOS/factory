import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { THEME_SCRIPT } from "~/lib/theme-script";
import { FRAME_SCRIPT } from "~/shell/frame-skeleton";
import "~/styles/app.css";

import { Providers } from "./providers";

// Every page's server output is static: built ahead of time and never rendered per request. The
// pages load their data in the browser from the app's API (src/app/api/), and the build fails if
// one starts doing request-time work on the server.
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "Factory",
  description: "Factory: people and coding agents working on one board.",
  icons: { icon: { url: "/favicon.svg", type: "image/svg+xml" } },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // The theme script sets the html class before the first paint (lib/theme-script.ts), and the
  // frame script marks a board page's loading frame on it (shell/frame-skeleton.tsx), so React
  // leaves those attributes alone.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: FRAME_SCRIPT }} />
      </head>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[200] focus:rounded-md focus:bg-popover focus:px-3 focus:py-2 focus:text-sm focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
