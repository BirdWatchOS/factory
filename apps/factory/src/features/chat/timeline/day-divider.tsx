// "Today", "Yesterday" or the date, where the calendar day changes in the timeline.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { TimelineSystemDivider } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineSystemDivider";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";

import { formatDay, useTimeZone } from "~/lib/time";

export function DayDivider({ at, className }: { at: number; className?: string }) {
  const zone = useTimeZone();
  // Re-renders each minute, so "Today" turns into "Yesterday" after midnight.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return <TimelineDivider label={formatDay(at, zone, now)} className={className} />;
}

// After t3code@cba2f06 apps/web/src/components/chat/TimelineSystemDivider.tsx.
export function TimelineDivider({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("my-1", className)}>
      <TimelineSystemDivider label={label} />
    </div>
  );
}
