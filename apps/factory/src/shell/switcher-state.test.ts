import { describe, expect, it } from "vitest";

import {
  CLOSED_SWITCHER,
  closedSwitcher,
  openedSwitcher,
  remembersFocusBefore,
  SWITCHER_ATTRIBUTE,
  toggledSwitcher,
} from "./switcher-state";

describe("the quick switcher's open state", () => {
  it("makes every opening a new one, so the box starts empty", () => {
    const first = toggledSwitcher(CLOSED_SWITCHER);
    expect(first).toEqual({ open: true, query: "", opening: 1 });
    // Escape, then Mod+K again before the closing animation ends: a new opening, never the old one.
    const closing = closedSwitcher(first);
    expect(closing).toEqual({ open: false, query: "", opening: 1 });
    const again = toggledSwitcher(closing);
    expect(again.open).toBe(true);
    expect(again.opening).toBe(2);
    expect(again.query).toBe("");
  });

  it("keeps the content while it closes", () => {
    const open = openedSwitcher(CLOSED_SWITCHER, "deploy");
    const closing = toggledSwitcher(open);
    expect(closing).toEqual({ open: false, query: "deploy", opening: 1 });
    expect(closedSwitcher(closing)).toBe(closing);
  });

  it("opens with a query as a new opening, even while open", () => {
    const open = toggledSwitcher(CLOSED_SWITCHER);
    expect(openedSwitcher(open, "bug")).toEqual({ open: true, query: "bug", opening: 2 });
  });

  it("never remembers its own box as the place focus goes back to", () => {
    const composer = { closest: () => null };
    const box = {
      closest: (selector: string) => (selector === `[${SWITCHER_ATTRIBUTE}]` ? {} : null),
    };
    expect(remembersFocusBefore(CLOSED_SWITCHER, composer)).toBe(true);
    expect(remembersFocusBefore(CLOSED_SWITCHER, null)).toBe(true);
    // Open: what it remembered when it opened stays.
    expect(remembersFocusBefore(toggledSwitcher(CLOSED_SWITCHER), composer)).toBe(false);
    // Closing, with focus still in its box: Mod+K keeps what it remembered before.
    const closing = closedSwitcher(toggledSwitcher(CLOSED_SWITCHER));
    expect(remembersFocusBefore(closing, box)).toBe(false);
  });
});
