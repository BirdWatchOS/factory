// An error inside a page or panel: what went wrong, Try again and Close when the caller offers
// them, and the details (raw message and request reference) folded away for support. ErrorLine is
// its one-line form, for a small section of a panel or the end of a list.
// After t3code@cba2f06 apps/web/src/routes/__root.tsx (RootRouteErrorView), as route-error.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { errorDetails, errorReference, errorText } from "~/lib/board";

/** The folded "Error details" block: the raw message (or `report`) and the request reference. */
export function ErrorDetails({ error, report }: { error: unknown; report?: string }) {
  const reference = errorReference(error);
  return (
    <details className="w-full text-start">
      <summary className="cursor-pointer text-muted-foreground text-xs">Error details</summary>
      <pre
        suppressHydrationWarning
        className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-xs"
      >
        {report ?? errorDetails(error)}
      </pre>
      {reference ? (
        <p className="mt-2 text-muted-foreground text-xs">
          Reference: <span className="select-all font-mono">{reference}</span>
        </p>
      ) : null}
    </details>
  );
}

export function ErrorState({
  title,
  error,
  onRetry,
  onClose,
  className,
}: {
  title: ReactNode;
  error: unknown;
  /** Shows "Try again". */
  onRetry?: () => void;
  /** Shows "Close", for panels and popups. */
  onClose?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn("flex h-full w-full flex-1 items-center justify-center", className)}
    >
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <TriangleAlertIcon />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{errorText(error)}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {onRetry || onClose ? (
            <div className="flex flex-wrap justify-center gap-2">
              {onRetry ? (
                <Button size="sm" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
              {onClose ? (
                <Button size="sm" variant="outline" onClick={onClose}>
                  Close
                </Button>
              ) : null}
            </div>
          ) : null}
          <ErrorDetails error={error} />
        </EmptyContent>
      </Empty>
    </div>
  );
}

/** One line in place of a section that failed to load: what failed, and Try again. */
export function ErrorLine({
  title,
  onRetry,
  className,
}: {
  title: ReactNode;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cn("flex min-w-0 items-center gap-2 text-sm", className)}>
      <span className="min-w-0 truncate text-muted-foreground">{title}</span>
      <Button className="shrink-0" onClick={onRetry} size="xs" variant="outline">
        Try again
      </Button>
    </div>
  );
}
