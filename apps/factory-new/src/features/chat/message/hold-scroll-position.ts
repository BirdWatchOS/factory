// Holds a message in place while its content expands or collapses.
import { useMessageScroller } from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import type { RefObject } from "react";

import { collapseScrollTop } from "./collapse-scroll";

export function useHoldScrollPosition(
  ref: RefObject<HTMLElement | null>,
): (collapsing: boolean) => void {
  const { scrollToMessage } = useMessageScroller();
  return (collapsing: boolean) => {
    const item = ref.current?.closest<HTMLElement>("[data-message-id]");
    const list = item?.parentElement;
    const port = item?.closest<HTMLElement>('[data-slot="message-scroller-viewport"]');
    const key = item?.dataset.messageId;
    if (!item || !list || !port || !key) return;
    const top = item.getBoundingClientRect().top - port.getBoundingClientRect().top;
    const padding = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
    const hold = { align: "start", scrollMargin: top - padding } as const;
    // Stop following the end before the resize; after it, settle from the new geometry.
    scrollToMessage(key, hold);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!item.isConnected || !port.isConnected) return;
        const itemTop = item.getBoundingClientRect().top - port.getBoundingClientRect().top;
        const paddingTop = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
        const target = collapseScrollTop({
          scrollTop: port.scrollTop,
          itemTop,
          previousTop: top,
          paddingTop,
          collapsing,
        });
        scrollToMessage(key, {
          align: "start",
          scrollMargin: port.scrollTop + itemTop - paddingTop - target,
        });
      }),
    );
  };
}
