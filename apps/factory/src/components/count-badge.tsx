// The one "needs you" count: unread mentions and requests, in the sidebar, the switcher and the
// Inbox tabs. Plain totals use the secondary (muted) text level.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";

export function CountBadge({
  count,
  label,
  className,
}: {
  count: number;
  /** Spoken in place of the bare number, e.g. "2 unread mentions". */
  label?: string | undefined;
  className?: string | undefined;
}) {
  if (count <= 0) return null;
  return (
    <Badge aria-label={label} className={className} size="default" variant="default">
      <span className="tabular-nums">{count > 99 ? "99+" : count}</span>
    </Badge>
  );
}

/** A plain total (Tasks 4) in secondary (muted) text. */
export function CountTotal({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={cn("font-normal text-muted-foreground text-xs tabular-nums", className)}>
      {count}
    </span>
  );
}
