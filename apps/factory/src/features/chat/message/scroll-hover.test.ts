import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  enteredByScroll,
  noteListScroll,
  SCROLL_HOVER_MS,
  whenScrollSettles,
} from "./scroll-hover";

describe("a row the list scrolls under a resting pointer", () => {
  const still = { movementX: 0, movementY: 0 };

  it("counts as the list moving right after a scroll, when the pointer did not move", () => {
    noteListScroll(1000);
    expect(enteredByScroll(still, 1000 + SCROLL_HOVER_MS - 1)).toBe(true);
  });

  it("counts as the pointer once it moves, or once the scroll is over", () => {
    noteListScroll(1000);
    expect(enteredByScroll({ movementX: 3, movementY: 0 }, 1010)).toBe(false);
    expect(enteredByScroll({ movementX: 0, movementY: -2 }, 1010)).toBe(false);
    expect(enteredByScroll(still, 1000 + SCROLL_HOVER_MS)).toBe(false);
  });
});

describe("once the scroll settles", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
      setTimeout(() => frame(performance.now()), 16);
      return 1;
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("gives the row still under the pointer its toolbar, in a frame after the last scroll", () => {
    const run = vi.fn();
    noteListScroll();
    whenScrollSettles(run);
    vi.advanceTimersByTime(SCROLL_HOVER_MS - 50);
    // Another scroll step moves the wait on.
    noteListScroll();
    vi.advanceTimersByTime(SCROLL_HOVER_MS - 1);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("serves only the latest row, and none the pointer left", () => {
    const first = vi.fn();
    const second = vi.fn();
    noteListScroll();
    whenScrollSettles(first);
    const cancel = whenScrollSettles(second);
    vi.advanceTimersByTime(SCROLL_HOVER_MS + 20);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    const left = vi.fn();
    noteListScroll();
    const leave = whenScrollSettles(left);
    leave();
    vi.advanceTimersByTime(SCROLL_HOVER_MS + 20);
    expect(left).not.toHaveBeenCalled();
    cancel();
  });
});

describe("what counts as the list scrolling", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("a wheel turn counts before the list's scroll event, and so does any scroll in the page", async () => {
    const listeners = new Map<string, (event: Pick<Event, "isTrusted">) => void>();
    const target = {
      addEventListener: (type: string, listener: (event: Pick<Event, "isTrusted">) => void) =>
        listeners.set(type, listener),
    };
    vi.stubGlobal("window", target);
    vi.stubGlobal("document", target);
    vi.resetModules();
    const hover = await import("./scroll-hover");
    const still = { movementX: 0, movementY: 0 };
    expect(hover.enteredByScroll(still)).toBe(false);
    // The browser sends the wheel event, then tells the new row the pointer entered it, and only
    // then fires the list's scroll event.
    listeners.get("wheel")?.({ isTrusted: true });
    expect(hover.enteredByScroll(still)).toBe(true);
    vi.resetModules();
    const fresh = await import("./scroll-hover");
    listeners.get("scroll")?.({ isTrusted: true });
    expect(fresh.enteredByScroll(still)).toBe(true);
  });

  it("the thread's own catch-up scroll event does not move the wait on", async () => {
    vi.resetModules();
    const hover = await import("./scroll-hover");
    const still = { movementX: 0, movementY: 0 };
    // The last real scroll step, then the scroll gate's catch-up event 120 ms later: the wait
    // still ends SCROLL_HOVER_MS after the real one.
    hover.noteScrollEvent({ isTrusted: true }, 1000);
    hover.noteScrollEvent({ isTrusted: false }, 1120);
    expect(hover.enteredByScroll(still, 1000 + SCROLL_HOVER_MS - 1)).toBe(true);
    expect(hover.enteredByScroll(still, 1000 + SCROLL_HOVER_MS)).toBe(false);
  });
});
