import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOLD_MS, holdScrollOnce, keyboardFocus } from "./hold-scroll";

/** A list that records its scroll listeners, as a browser element would. */
function list(top: number) {
  const listeners = new Set<() => void>();
  const element = {
    scrollTop: top,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  /** The browser scrolls the list to `to` and fires a scroll event. */
  const scroll = (to: number) => {
    element.scrollTop = to;
    for (const listener of listeners) listener();
  };
  return { element: element as unknown as HTMLElement, scroll, listeners };
}

describe("holding the thread's list through the browser's focus scroll", () => {
  let frames: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("puts the list back when the browser scrolls it in the same frame", () => {
    const { element, scroll, listeners } = list(300);
    holdScrollOnce(element);
    scroll(31);
    expect(element.scrollTop).toBe(300);
    expect(listeners.size).toBe(0);
  });

  it("leaves a later scroll alone, once the frame has passed", () => {
    const { element, scroll, listeners } = list(300);
    holdScrollOnce(element);
    for (const frame of frames) frame();
    expect(listeners.size).toBe(0);
    scroll(0);
    expect(element.scrollTop).toBe(0);
  });

  it("lets go after a short wait when no frame comes", () => {
    const { element, listeners } = list(300);
    holdScrollOnce(element);
    vi.advanceTimersByTime(HOLD_MS);
    expect(listeners.size).toBe(0);
  });

  it("tells keyboard focus by its focus ring", () => {
    const at = (ring: boolean) =>
      ({
        matches: (selector: string) => ring && selector === ":focus-visible",
      }) as unknown as Element;
    expect(keyboardFocus(at(true))).toBe(true);
    expect(keyboardFocus(at(false))).toBe(false);
    expect(keyboardFocus(null)).toBe(false);
  });
});
