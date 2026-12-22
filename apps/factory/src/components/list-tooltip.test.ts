import type { SharedTooltipTriggerProps } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import type { PointerEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteListScroll, SCROLL_HOVER_MS } from "~/features/chat/message/scroll-hover";

import { scrollGate } from "./list-tooltip";

function pointer(movementX = 0, pointerType = "mouse") {
  return { pointerType, movementX, movementY: 0 } as PointerEvent<HTMLElement>;
}

function tooltip() {
  return {
    onPointerEnter: vi.fn(),
    onPointerLeave: vi.fn(),
    onFocus: vi.fn(),
    onBlur: vi.fn(),
    onPointerDown: vi.fn(),
  } satisfies SharedTooltipTriggerProps;
}

describe("a tooltip in a scrolling list", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens nothing when the list scrolls it under a resting pointer, and opens on a move", () => {
    const shared = tooltip();
    const handlers = scrollGate()(shared);
    noteListScroll();
    handlers.onPointerEnter(pointer());
    expect(shared.onPointerEnter).not.toHaveBeenCalled();
    // The list keeps scrolling under the still pointer.
    handlers.onPointerMove(pointer());
    expect(shared.onPointerEnter).not.toHaveBeenCalled();
    handlers.onPointerMove(pointer(2));
    expect(shared.onPointerEnter).toHaveBeenCalledTimes(1);
    handlers.onPointerMove(pointer(3));
    expect(shared.onPointerEnter).toHaveBeenCalledTimes(1);
  });

  it("opens as usual when the pointer moves onto it, or once nothing has scrolled for a while", () => {
    const shared = tooltip();
    const handlers = scrollGate()(shared);
    noteListScroll();
    handlers.onPointerEnter(pointer(4));
    expect(shared.onPointerEnter).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SCROLL_HOVER_MS);
    handlers.onPointerEnter(pointer());
    expect(shared.onPointerEnter).toHaveBeenCalledTimes(2);
  });

  it("forgets the wait when the pointer leaves first", () => {
    const shared = tooltip();
    const handlers = scrollGate()(shared);
    noteListScroll();
    handlers.onPointerEnter(pointer());
    handlers.onPointerLeave(pointer());
    expect(shared.onPointerLeave).toHaveBeenCalledTimes(1);
    handlers.onPointerMove(pointer(2));
    expect(shared.onPointerEnter).not.toHaveBeenCalled();
  });
});
