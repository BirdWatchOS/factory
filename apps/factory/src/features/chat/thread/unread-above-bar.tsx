// "N unread replies above" over the top of a long thread, while the replies loaded start after
// your first unread one. Its button reopens the thread at the "New" line. It overlays the list,
// so showing it never moves the replies, and hands a mouse wheel on to the list. The thread view
// announces it.
// After t3code@cba2f06 apps/web/src/components/chat/TimelineOverlays.tsx (ScrollToEndButton).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { ChevronUpIcon } from "lucide-react";
import type { WheelEvent } from "react";

/** The bar's text: "1 unread reply above", "1,204 unread replies above". */
export function unreadAboveLabel(count: number): string {
  return `${count.toLocaleString("en-US")} unread ${count === 1 ? "reply" : "replies"} above`;
}

export function UnreadAboveBar({
  count,
  top,
  onJump,
  onWheel,
}: {
  count: number;
  /** Pixels from the panel's top: under the context strip. */
  top: number;
  onJump: () => void;
  /** A wheel over the bar's button: the list under it scrolls (lib/wheel.ts passWheel). */
  onWheel?: (event: WheelEvent<HTMLElement>) => void;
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
        onWheel={onWheel}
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
