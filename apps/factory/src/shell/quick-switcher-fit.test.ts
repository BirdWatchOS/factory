// @vitest-environment jsdom
// Mod+K's list ends on a whole row from the rows' real heights (fitSwitcherList in
// quick-switcher.tsx): a person's row that wraps to two lines at phone width moves the end with it.
import { afterEach, expect, it, vi } from "vitest";

import { fitSwitcherList } from "./quick-switcher";

const observers: Array<() => void> = [];
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private readonly callback: () => void) {
      observers.push(() => this.callback());
    }
    observe() {}
    disconnect() {}
  },
);

afterEach(() => {
  observers.length = 0;
  document.body.replaceChildren();
});

/** The switcher's list markup, each row as tall as given (jsdom lays nothing out). */
function list(groups: number[][]): { wrapper: HTMLDivElement; rows: HTMLElement[] } {
  const wrapper = document.createElement("div");
  const content = document.createElement("div");
  content.dataset.slot = "command-list";
  wrapper.append(content);
  const rows: HTMLElement[] = [];
  const tall = (element: HTMLElement, height: number) =>
    Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => height });
  for (const heights of groups) {
    const group = document.createElement("div");
    group.dataset.switcherGroup = "";
    const label = document.createElement("div");
    label.dataset.switcherLabel = "";
    tall(label, 36);
    group.append(label);
    for (const height of heights) {
      const row = document.createElement("div");
      row.dataset.switcherRow = "";
      tall(row, height);
      rows.push(row);
      group.append(row);
    }
    content.append(group);
  }
  document.body.append(wrapper);
  return { wrapper, rows };
}

it("ends on a whole row when a person's row wraps to two lines", () => {
  // "e2e" at 375 by 812: 440px of room under the count line.
  const { wrapper } = list([[32, 32], [32, 32, 44], Array.from({ length: 14 }, () => 32)]);
  const stop = fitSwitcherList(wrapper, 440);
  // The fixed 32px rows would have ended at 428px, 12px into the fourth thread row.
  expect(wrapper.style.maxHeight).toBe("440px");
  stop?.();
});

it("moves the end when the rows change size", () => {
  const { wrapper, rows } = list([[32, 32], [32, 32, 32], Array.from({ length: 14 }, () => 32)]);
  fitSwitcherList(wrapper, 409);
  expect(wrapper.style.maxHeight).toBe("396px");
  // The window narrows and the third person's row wraps: the observer fits the list again.
  Object.defineProperty(rows[4]!, "offsetHeight", { configurable: true, get: () => 44 });
  for (const observe of observers) observe();
  expect(wrapper.style.maxHeight).toBe("408px");
});
