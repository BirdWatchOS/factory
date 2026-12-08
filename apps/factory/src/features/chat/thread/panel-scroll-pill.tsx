// After t3code@cba2f06 apps/web/src/components/chat/ReadOnlyThreadTimeline.tsx.
import {
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { ScrollToEndButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineOverlays";

export function PanelScrollPill({ newCount }: { newCount: number }) {
  const { end } = useMessageScrollerScrollable();
  const { scrollToEnd } = useMessageScroller();
  if (!end) return null;
  // The stock wrapper's 6px bottom padding plus the 8px composer gap leaves about 14px.
  return (
    <ScrollToEndButton
      bottom={0}
      summary={newCount > 0 ? `${newCount} new ${newCount === 1 ? "reply" : "replies"}` : null}
      onScrollToEnd={() => scrollToEnd({ behavior: "smooth" })}
    />
  );
}
