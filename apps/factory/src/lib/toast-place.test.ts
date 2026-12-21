import { describe, expect, it } from "vitest";

import { toastClearTop, toastPlace } from "./toast-place";

describe("toastClearTop", () => {
  it("puts top toasts a little below the marked toolbar's bottom edge", () => {
    expect(toastClearTop(164.4)).toBe("173px");
    expect(toastClearTop(0)).toBe("8px");
  });
});

describe("toastPlace", () => {
  it("puts toasts in the top bar beside the page's buttons when the gap fits one", () => {
    // 1280 px, no panel: "main / Tasks" ends at 445, New task starts at 1096.
    expect(
      toastPlace({ crumbsEnd: 445, actionsStart: 1096, windowWidth: 1280, toolbarBottom: 164 }),
    ).toEqual({ "--toast-top": "4px", "--toast-right": "192px", "--toast-clear-top": null });
  });

  it("keeps them below the toolbar when the top bar has no room", () => {
    // A wide panel beside the page, or a phone: the gap is narrower than a toast.
    expect(
      toastPlace({ crumbsEnd: 445, actionsStart: 760, windowWidth: 1280, toolbarBottom: 164 }),
    ).toEqual({ "--toast-top": null, "--toast-right": null, "--toast-clear-top": "172px" });
  });
});
