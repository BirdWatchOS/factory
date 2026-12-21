import { describe, expect, it } from "vitest";

import { type ToastRoom, toastPlace } from "./toast-place";

/** 1280 px with the sidebar open and no panel: "main / Tasks" ends at 445, New task starts at 1096. */
const WIDE: ToastRoom = {
  crumbsEnd: 445,
  actionsStart: 1096,
  pageLeft: 240,
  pageRight: 1280,
  sheetLeft: null,
  windowWidth: 1280,
};

describe("toastPlace", () => {
  it("puts toasts in the top bar beside the page's buttons when the gap fits one", () => {
    expect(toastPlace(WIDE)).toEqual({ corner: "top-right", top: "4px", right: "192px" });
  });

  it("puts them at the bottom right when a long breadcrumb leaves no room in the top bar", () => {
    // 1024 px with the sidebar open: the buttons start at 840, and "platform / Tasks" ends at 480.
    // The toasts keep their own inset from the window's right edge.
    expect(
      toastPlace({
        ...WIDE,
        crumbsEnd: 480,
        actionsStart: 840,
        pageRight: 1024,
        windowWidth: 1024,
      }),
    ).toEqual({ corner: "bottom-right", top: null, right: null });
  });

  it("keeps bottom toasts left of an inline panel when the top bar has no room", () => {
    // 1440 px with a 480 px panel beside the page: the page ends at 960, its buttons start at 776.
    expect(toastPlace({ ...WIDE, actionsStart: 776, pageRight: 960, windowWidth: 1440 })).toEqual({
      corner: "bottom-right",
      top: null,
      right: "496px",
    });
  });

  it("ends the top bar spot at the left edge of a sheet over the page", () => {
    // 1024 px with no sidebar and a 480 px sheet: the page's buttons are under the sheet.
    expect(
      toastPlace({
        crumbsEnd: 100,
        actionsStart: 840,
        pageLeft: 0,
        pageRight: 1024,
        sheetLeft: 544,
        windowWidth: 1024,
      }),
    ).toEqual({ corner: "top-right", top: "4px", right: "488px" });
  });

  it("puts toasts at the bottom, left of a sheet, when the top bar beside it has no room", () => {
    // 1024 px with the sidebar open and #57 open as a sheet from 544: the sidebar is dimmed too.
    expect(
      toastPlace({
        ...WIDE,
        actionsStart: 840,
        pageRight: 1024,
        sheetLeft: 544,
        windowWidth: 1024,
      }),
    ).toEqual({ corner: "bottom-right", top: null, right: "496px" });
  });

  it("uses the bottom of the window on a phone", () => {
    expect(
      toastPlace({
        crumbsEnd: 200,
        actionsStart: 300,
        pageLeft: 0,
        pageRight: 375,
        sheetLeft: null,
        windowWidth: 375,
      }),
    ).toEqual({ corner: "bottom-right", top: null, right: null });
    // A sheet that fills the phone's width leaves no free part either.
    expect(
      toastPlace({
        crumbsEnd: 200,
        actionsStart: 300,
        pageLeft: 0,
        pageRight: 375,
        sheetLeft: 0,
        windowWidth: 375,
      }),
    ).toEqual({ corner: "bottom-right", top: null, right: null });
  });

  it("skips the top bar spot when the top bar shows no breadcrumb or buttons", () => {
    expect(toastPlace({ ...WIDE, crumbsEnd: null })).toEqual({
      corner: "bottom-right",
      top: null,
      right: null,
    });
  });
});
