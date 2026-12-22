import { describe, expect, it } from "vitest";

import { navigationStep } from "./router";

describe("navigationStep", () => {
  it("skips a navigation to where the window already is, with nothing on its way", () => {
    expect(navigationStep("/t?q=bug", "/t?q=bug", null)).toEqual({
      navigate: false,
      pending: null,
    });
  });

  it("navigates to a new address and marks it pending", () => {
    expect(navigationStep("/t?q=bugs", "/t?q=bug", null)).toEqual({
      navigate: true,
      pending: "/t?q=bugs",
    });
  });

  it("skips a navigation to where one already on its way goes", () => {
    expect(navigationStep("/t?q=bugs", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: false,
      pending: "/t?q=bugs",
    });
  });

  it("goes back to the window's address while another navigation is on its way, leaving none pending", () => {
    // Typing "bugs" then deleting back to "bug" before the address caught up.
    expect(navigationStep("/t?q=bug", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: true,
      pending: null,
    });
  });

  it("replaces a navigation on its way with a newer one", () => {
    expect(navigationStep("/t?q=bugx", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: true,
      pending: "/t?q=bugx",
    });
  });
});
