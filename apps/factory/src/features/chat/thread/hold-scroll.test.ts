import { describe, expect, it } from "vitest";

import { TAB_MS, markTab, restoreAfterTab } from "./hold-scroll";

const list = (top: number) => ({ scrollTop: top }) as HTMLElement;

describe("keeping the thread's list still when Tab lands on the Opening post strip", () => {
  it("notes the list's place only for Tab", () => {
    expect(markTab("Tab", list(300), 10)).toEqual({ top: 300, at: 10 });
    expect(markTab("ArrowDown", list(300), 10)).toBeNull();
    expect(markTab("Tab", null, 10)).toBeNull();
  });

  it("puts the list back when the browser scrolled it in that key press", () => {
    const scroller = list(300);
    const mark = markTab("Tab", scroller, 10);
    scroller.scrollTop = 31;
    expect(restoreAfterTab(mark, scroller, 12)).toBe(true);
    expect(scroller.scrollTop).toBe(300);
  });

  it("leaves the list alone when it did not move, or the Tab was long ago", () => {
    const still = list(300);
    expect(restoreAfterTab(markTab("Tab", still, 10), still, 12)).toBe(false);
    const late = list(300);
    const mark = markTab("Tab", late, 10);
    late.scrollTop = 31;
    expect(restoreAfterTab(mark, late, 10 + TAB_MS + 1)).toBe(false);
    expect(late.scrollTop).toBe(31);
    expect(restoreAfterTab(null, late, 12)).toBe(false);
  });
});
