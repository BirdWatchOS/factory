// The error screen for a page that failed to load or render (each segment's error.tsx in app/).
// After t3code@cba2f06 apps/web/src/routes/__root.tsx (RootRouteErrorView: Try again, reload
// for stale code files, an error report with no query string).
// A tab left open across a release (a code file that failed to load, or a call the server refused
// as stale_client) shows the new version screen instead, and is marked out of date, so it reloads
// on its own once that loses nothing (lib/new-version.ts).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { LockIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";

import { ErrorDetails } from "~/components/error-state";
import { NotFound } from "~/components/not-found";
import { authClient } from "~/lib/auth-client";
import { errorCode, errorText } from "~/lib/board";
import { isStaleClientError } from "~/lib/build";
import { isChunkLoadError } from "~/lib/chunk-reload";
import { newVersion } from "~/lib/new-version";
import { Link } from "~/lib/router";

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

/** Whether an error means the tab runs an older build than the server. */
function isNewVersionError(error: unknown): boolean {
  return isChunkLoadError(error) || isStaleClientError(error);
}

export function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const { reset: resetQueries } = useQueryErrorResetBoundary();
  const pathname = usePathname();
  const code = errorCode(error);
  const outOfDate = isNewVersionError(error);

  useEffect(() => {
    if (outOfDate) newVersion.note();
  }, [outOfDate]);

  if (outOfDate) {
    return (
      <Frame>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <RefreshCwIcon />
          </EmptyMedia>
          <EmptyTitle>A new version of Factory is ready</EmptyTitle>
          <EmptyDescription>Reload the page to get it.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" onClick={() => newVersion.reloadNow()}>
            Reload
          </Button>
        </EmptyContent>
      </Frame>
    );
  }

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
          <Button size="sm" onClick={() => void signOutAndBack(pathname)}>
            Sign in again
          </Button>
        </EmptyContent>
      </Frame>
    );
  }

  // Failed queries load again when the page renders again.
  const tryAgain = () => {
    resetQueries();
    retry();
  };

  return (
    <Frame>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlertIcon />
        </EmptyMedia>
        <EmptyTitle>Something went wrong</EmptyTitle>
        <EmptyDescription>
          {errorText(error, "This page could not load. Try again.")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" onClick={tryAgain}>
            Try again
          </Button>
          <Button size="sm" variant="outline" render={<Link to="/board" />}>
            Go to the main board
          </Button>
        </div>
        <ErrorDetails error={error} report={errorReport(error, pathname)} />
      </EmptyContent>
    </Frame>
  );
}
