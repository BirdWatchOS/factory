import { describe, expect, it } from "vitest";

import { collapseScrollTop } from "./collapse-scroll";

describe("collapseScrollTop", () => {
  it("keeps an expanded parent where it was", () => {
    expect(
      collapseScrollTop({
        scrollTop: 240,
        itemTop: 80,
        previousTop: 40,
        paddingTop: 12,
        collapsing: false,
      }),
    ).toBe(280);
  });

  it("returns a collapsed parent that was scrolled past its top to the list's start", () => {
    expect(
      collapseScrollTop({
        scrollTop: 800,
        itemTop: -788,
        previousTop: -788,
        paddingTop: 12,
        collapsing: true,
      }),
    ).toBe(0);
  });

  it("uses the geometry after the toggle when the browser already moved the scroll", () => {
    expect(
      collapseScrollTop({
        scrollTop: 100,
        itemTop: 412,
        previousTop: -788,
        paddingTop: 12,
        collapsing: true,
      }),
    ).toBe(500);
  });

  it("keeps a collapsed parent in place when its top was in view", () => {
    expect(
      collapseScrollTop({
        scrollTop: 600,
        itemTop: 120,
        previousTop: 120,
        paddingTop: 12,
        collapsing: true,
      }),
    ).toBe(600);
  });

  it("never scrolls to a negative target", () => {
    expect(
      collapseScrollTop({
        scrollTop: 0,
        itemTop: -8,
        previousTop: 40,
        paddingTop: 12,
        collapsing: false,
      }),
    ).toBe(0);
    expect(
      collapseScrollTop({
        scrollTop: 0,
        itemTop: 12,
        previousTop: 40,
        paddingTop: 12,
        collapsing: true,
      }),
    ).toBe(0);
  });
});
