// The error screen for a route that failed to load or render.
// After t3code@cba2f06 apps/web/src/routes/__root.tsx (RootRouteErrorView: Try again, reload
// for stale code files, an error report with no query string).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { type ErrorComponentProps, Link, useLocation, useRouter } from "@tanstack/react-router";
import { LockIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { NotFound } from "~/components/not-found";
import { authClient } from "~/lib/auth-client";
import { errorCode, errorText } from "~/lib/board";
import { isChunkLoadError } from "~/lib/chunk-reload";

const NOT_FOUND_CODES = new Set(["board_not_found", "not_found", "message_not_found"]);

// Only the path: a query string can hold tokens, and this text is meant to be pasted.
function errorReport(error: unknown, pathname: string): string {
  const details =
    error instanceof Error ? (error.stack ?? error.message) : String(error ?? "No details.");
  return [`Path: ${pathname}`, "", details].join("\n");
}

async function signOutAndBack(pathname: string) {
  await authClient.signOut();
  window.location.assign(`/sign-in?redirect=${encodeURIComponent(pathname)}`);
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex h-full min-h-80 w-full flex-1 items-center justify-center">
      <Empty>{children}</Empty>
    </div>
  );
}

export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const code = errorCode(error);

  if (code && NOT_FOUND_CODES.has(code)) return <NotFound />;

  if (code === "unauthorized") {
    return (
      <Frame>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LockIcon />
          </EmptyMedia>
          <EmptyTitle>You can't open this</EmptyTitle>
          <EmptyDescription>
            {errorText(error)} Sign in again, or ask a board owner for access.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => void signOutAndBack(pathname)}>Sign in again</Button>
        </EmptyContent>
      </Frame>
    );
  }

  if (isChunkLoadError(error)) {
    return (
      <Frame>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <RefreshCwIcon />
          </EmptyMedia>
          <EmptyTitle>Factory was updated</EmptyTitle>
          <EmptyDescription>Reload the page to get the new version.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => window.location.reload()}>Reload</Button>
        </EmptyContent>
      </Frame>
    );
  }

  const tryAgain = () => {
    reset?.();
    void router.invalidate();
  };

  return (
    <Frame>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlertIcon />
        </EmptyMedia>
        <EmptyTitle>Something went wrong</EmptyTitle>
        <EmptyDescription>{errorText(error) || "This page could not load."}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={tryAgain}>Try again</Button>
          <Button variant="outline" render={<Link to="/board" />}>
            Go to the main board
          </Button>
        </div>
        <details className="w-full text-start">
          <summary className="cursor-pointer text-muted-foreground text-xs">Error details</summary>
          <pre
            suppressHydrationWarning
            className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs"
          >
            {errorReport(error, pathname)}
          </pre>
        </details>
      </EmptyContent>
    </Frame>
  );
}
