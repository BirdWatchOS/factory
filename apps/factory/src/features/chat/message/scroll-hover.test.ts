import { describe, expect, it } from "vitest";

import { enteredByScroll, noteListScroll, SCROLL_HOVER_MS } from "./scroll-hover";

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
