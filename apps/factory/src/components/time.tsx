// Times on screen, always in the person's time zone (lib/time.ts). The server renders in the
// zone it knows and the browser may switch to its own right after, so the text is allowed to
// differ during hydration.
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { formatAgo, formatAgoLong, formatClock, formatFull, useTimeZone } from "~/lib/time";

/** The current minute as epoch milliseconds, re-rendering once a minute. */
function useNowMinuteMs(): number {
  return Date.parse(`${useNowMinute()}:00Z`);
}

/** "2:41 PM", with the full date in a tooltip. */
export function ClockTime({
  at,
  tooltip = true,
  className,
}: {
  at: number;
  tooltip?: boolean;
  className?: string;
}) {
  const zone = useTimeZone();
  const time = (
    <time
      className={cn("tabular-nums", className)}
      dateTime={new Date(at).toISOString()}
      suppressHydrationWarning
    >
      {formatClock(at, zone)}
    </time>
  );
  if (!tooltip) return time;
  return <SharedTooltipTrigger label={formatFull(at, zone)} render={time} />;
}

/** "now", "3m", "2h", "5d", then a date. Updates every minute; the full date is in a tooltip. */
export function RelativeTime({
  at,
  tooltip = true,
  className,
}: {
  at: number;
  tooltip?: boolean;
  className?: string;
}) {
  const zone = useTimeZone();
  const now = useNowMinuteMs();
  const time = (
    <time
      className={cn("tabular-nums", className)}
      dateTime={new Date(at).toISOString()}
    >
      <span aria-hidden="true" suppressHydrationWarning>
        {formatAgo(at, now, zone)}
      </span>
      <span className="sr-only" suppressHydrationWarning>
        {formatAgoLong(at, now)}
      </span>
    </time>
  );
  if (!tooltip) return time;
  return <SharedTooltipTrigger label={formatFull(at, zone)} render={time} />;
}
