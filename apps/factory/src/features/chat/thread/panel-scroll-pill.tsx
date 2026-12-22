// After t3code@cba2f06 apps/web/src/components/chat/ReadOnlyThreadTimeline.tsx.
import {
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { ScrollToEndButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineOverlays";

/**
 * The stock "Scroll to end" pill. While the newest replies are not loaded (`atLiveEnd` false) it
 * shows even at the bottom of the loaded ones, and jumps to the latest replies with `onJump`.
 */
export function PanelScrollPill({
  newCount,
  atLiveEnd = true,
  onJump,
}: {
  newCount: number;
  atLiveEnd?: boolean;
  onJump?: () => void;
}) {
  const { end } = useMessageScrollerScrollable();
  const { scrollToEnd } = useMessageScroller();
  if (!end && atLiveEnd) return null;
  // The stock wrapper's 6px bottom padding plus the 8px composer gap leaves about 14px.
  return (
    <ScrollToEndButton
      bottom={0}
      summary={newCount > 0 ? `${newCount} new ${newCount === 1 ? "reply" : "replies"}` : null}
      onScrollToEnd={() => (atLiveEnd || !onJump ? scrollToEnd({ behavior: "smooth" }) : onJump())}
    />
  );
}
