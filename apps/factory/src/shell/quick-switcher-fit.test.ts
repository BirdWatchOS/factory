// @vitest-environment jsdom
// Mod+K's list ends on a whole row from the rows' real heights (fitSwitcherList in
// quick-switcher.tsx): a person's row that wraps to two lines at phone width moves the end with it.
import { afterEach, expect, it, vi } from "vitest";

import { fitSwitcherList } from "./quick-switcher";

const observers: Array<() => void> = [];
const observed = new Set<Element>();
vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(private readonly callback: () => void) {
      observers.push(() => this.callback());
    }
    observe(element: Element) {
      observed.add(element);
    }
    disconnect() {}
  },
);

afterEach(() => {
  observers.length = 0;
  observed.clear();
  document.body.replaceChildren();
});

/** The switcher's list markup, each row as tall as given (jsdom lays nothing out). */
function list(
  groups: number[][],
  label = 36,
): { wrapper: HTMLDivElement; rows: HTMLElement[]; model: Array<{ items: number[] }> } {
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
    const heading = document.createElement("div");
    heading.dataset.switcherLabel = "";
    tall(heading, label);
    group.append(heading);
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
  return { wrapper, rows, model: groups.map((items) => ({ items })) };
}

it("ends on a whole row when a person's row wraps to two lines", () => {
  // "e2e" at 375 by 812: 440px of room under the count line.
  const { wrapper, model } = list([[32, 32], [32, 32, 44], Array.from({ length: 14 }, () => 32)]);
  const stop = fitSwitcherList(wrapper, 440, model);
  // The fixed 32px rows would have ended at 428px, 12px into the fourth thread row.
  expect(wrapper.style.maxHeight).toBe("440px");
  stop?.();
});

it("moves the end when the rows change size", () => {
  const { wrapper, rows, model } = list([
    [32, 32],
    [32, 32, 32],
    Array.from({ length: 14 }, () => 32),
  ]);
  fitSwitcherList(wrapper, 409, model);
  expect(wrapper.style.maxHeight).toBe("396px");
  // The window narrows and the third person's row wraps: the observer fits the list again.
  Object.defineProperty(rows[4]!, "offsetHeight", { configurable: true, get: () => 44 });
  for (const observe of observers) observe();
  expect(wrapper.style.maxHeight).toBe("408px");
});

it("watches every row, so one row wrapping refits the list even when the list keeps its size", () => {
  const { wrapper, rows, model } = list([
    [32, 32],
    [32, 32, 32],
    Array.from({ length: 14 }, () => 32),
  ]);
  fitSwitcherList(wrapper, 409, model);
  for (const row of rows) expect(observed.has(row)).toBe(true);
});

it("counts a row that is not shown as 0px, not as a whole row", () => {
  // The first person's row is hidden (display: none lays it out 0px tall).
  const { wrapper, model } = list([[32, 32], [0, 32, 32], Array.from({ length: 14 }, () => 32)]);
  fitSwitcherList(wrapper, 300, model);
  // It ends after the people. Counted as 32px, the hidden row would have ended the list at 256px,
  // inside the threads' heading.
  expect(wrapper.style.maxHeight).toBe("224px");
});

it("uses the model's heights only when nothing is laid out", () => {
  const { wrapper, model } = list([[0, 0], [0, 0, 0], Array.from({ length: 14 }, () => 0)], 0);
  fitSwitcherList(wrapper, 409, model);
  expect(wrapper.style.maxHeight).toBe("396px");
});
