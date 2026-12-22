import { describe, expect, it, vi } from "vitest";

import { passWheel, wheelDelta } from "./wheel";

function list(clientHeight = 600) {
  const scrollBy = vi.fn();
  return { element: { clientHeight, scrollBy } as unknown as HTMLElement, scrollBy };
}

const step = { deltaY: -20, deltaMode: 0, ctrlKey: false, shiftKey: false };

describe("a wheel over a bar on top of a list", () => {
  it("counts pixels, lines and pages", () => {
    expect(wheelDelta({ deltaY: -20, deltaMode: 0 }, 600)).toBe(-20);
    expect(wheelDelta({ deltaY: 3, deltaMode: 1 }, 600)).toBe(48);
    expect(wheelDelta({ deltaY: 1, deltaMode: 2 }, 600)).toBe(600);
  });

  it("scrolls the list under the bar by the wheel's step", () => {
    const { element, scrollBy } = list();
    passWheel(step, element);
    expect(scrollBy).toHaveBeenCalledWith({ top: -20 });
  });

  it("leaves zoom (Ctrl), sideways scrolling (Shift) and a sideways-only step alone", () => {
    const { element, scrollBy } = list();
    passWheel({ ...step, ctrlKey: true }, element);
    passWheel({ ...step, shiftKey: true }, element);
    passWheel({ ...step, deltaY: 0 }, element);
    passWheel(step, null);
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
