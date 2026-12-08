// "Scroll to end" over the timeline while you are scrolled up, with "3 new threads" in a channel
// (or "3 new replies" in a thread) when some arrived below. The caller sets its bottom clearance.
// After t3code@cba2f06 apps/web/src/components/chat/TimelineOverlays.tsx (ScrollToEndButton, copied).
import {
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { ScrollToEndButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineOverlays";

/** The room under the last row (the pill and its 12px gap); within it the list counts as at the end. */
export const SCROLL_EDGE_PX = 40;

export function JumpToLatest({
  bottom,
  newCount,
  unit = "message",
}: {
  bottom: number;
  newCount: number;
  /** What the count counts: channel threads (topic cards), messages or thread replies. */
  unit?: "message" | "reply" | "thread";
}) {
  const { end } = useMessageScrollerScrollable();
  const { scrollToEnd } = useMessageScroller();
  if (!end) return null;
  const noun = newCount === 1 ? unit : unit === "reply" ? "replies" : `${unit}s`;
  return (
    <ScrollToEndButton
      bottom={bottom}
      summary={newCount > 0 ? `${newCount} new ${noun}` : null}
      onScrollToEnd={() => scrollToEnd({ behavior: "smooth" })}
    />
  );
}
