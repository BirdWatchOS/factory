// "N unread replies above" over the top of a long thread, while the replies loaded start after
// your first unread one. Its button reopens the thread at the "New" line. It sits at the top
// inside the list, sticky with the context strip (thread-view.tsx), so showing it never moves the
// replies, and a wheel or a swipe over it scrolls the list. The thread view announces it.
// After t3code@cba2f06 apps/web/src/components/chat/TimelineOverlays.tsx (ScrollToEndButton).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { ChevronUpIcon } from "lucide-react";

/** The bar's text: "1 unread reply above", "1,204 unread replies above". */
export function unreadAboveLabel(count: number): string {
  return `${count.toLocaleString("en-US")} unread ${count === 1 ? "reply" : "replies"} above`;
}

export function UnreadAboveBar({
  count,
  top,
  onJump,
}: {
  count: number;
  /** Pixels from the panel's top: under the context strip. */
  top: number;
  onJump: () => void;
}) {
  if (count <= 0) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center py-1.5"
      data-unread-above=""
      style={{ top }}
    >
      <Button
        className="pointer-events-auto"
        onClick={onJump}
        size="xs"
        type="button"
        variant="glass"
      >
        <ChevronUpIcon aria-hidden="true" />
        {unreadAboveLabel(count)}
        <span className="text-muted-foreground">
          <span aria-hidden="true">· </span>
          Jump
        </span>
      </Button>
    </div>
  );
}
