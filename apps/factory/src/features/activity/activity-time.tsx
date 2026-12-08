import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";

import { TZDate } from "@date-fns/tz";
import { subDays } from "date-fns";
import { dayKey, formatDay, formatAgo, formatAgoLong, formatFull, useTimeZone } from "~/lib/time";

export function ActivityTime({ at, className }: { at: number; className?: string }) {
  const zone = useTimeZone();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const label = formatAgo(at, now, zone);
  return (
    <SharedTooltipTrigger
      label={formatFull(at, zone)}
      render={
        <time
          // After t3code@cba2f06 apps/web/src/components/workflows/WorkflowRunFeed.tsx.
          className={cn(
            "relative min-w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums font-normal whitespace-nowrap",
            className,
          )}
          dateTime={new Date(at).toISOString()}
        />
      }
    >
      <span aria-hidden="true" suppressHydrationWarning>
        {label}
      </span>
      <span className="sr-only" suppressHydrationWarning>
        {formatAgoLong(at, now)}
      </span>
    </SharedTooltipTrigger>
  );
}

/** Reader-local calendar days, with a shorter bucket for fresh activity. */
export function activityTimeBucket(at: number, now: number, zone: string): string {
  if (now - at < 15 * 60 * 1000) return "Just now";
  if (dayKey(at, zone) === dayKey(now, zone)) return "Earlier today";
  if (dayKey(at, zone) === dayKey(subDays(new TZDate(now, zone), 1).getTime(), zone))
    return "Yesterday";
  return formatDay(at, zone, now);
}
