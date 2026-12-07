// "Today", "Yesterday" or the date, where the calendar day changes in the timeline.
import { TimelineSystemDivider } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineSystemDivider";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";

import { formatDay, useTimeZone } from "~/lib/time";

export function DayDivider({ at }: { at: number }) {
  const zone = useTimeZone();
  // Re-renders each minute, so "Today" turns into "Yesterday" after midnight.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return <TimelineSystemDivider label={formatDay(at, zone, now)} />;
}
