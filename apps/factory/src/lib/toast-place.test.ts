import { describe, expect, it } from "vitest";

import { toastClearTop } from "./toast-place";

describe("toastClearTop", () => {
  it("puts top toasts a little below the marked toolbar's bottom edge", () => {
    expect(toastClearTop(164.4)).toBe("173px");
    expect(toastClearTop(0)).toBe("8px");
  });
});
