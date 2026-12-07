// "Scroll to end" over the timeline while you are scrolled up, with "3 new messages" (or "3 new
// replies" in a thread) when some arrived below. It sits just above the composer.
import { ScrollToEndButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineOverlays";
import {
  useMessageScroller,
  useMessageScrollerScrollable,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";

export function JumpToLatest({
  bottom,
  newCount,
  unit = "message",
}: {
  bottom: number;
  newCount: number;
  /** What the count counts: channel messages or thread replies. */
  unit?: "message" | "reply";
}) {
  const { end } = useMessageScrollerScrollable();
  const { scrollToEnd } = useMessageScroller();
  if (!end) return null;
  const noun = newCount === 1 ? unit : unit === "reply" ? "replies" : "messages";
  return (
    <ScrollToEndButton
      bottom={bottom}
      onScrollToEnd={() => scrollToEnd({ behavior: "smooth" })}
      summary={newCount > 0 ? `${newCount} new ${noun}` : null}
    />
  );
}
