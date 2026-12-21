// keepRowFocus on a small stand-in page: rows with links, a focused element and the document's
// pointerdown listeners. Timers are Vitest's, so each watch's checks run in a known order.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keepRowFocus } from "./task-keys";

class FakeElement {
  constructor(
    readonly name: string,
    private readonly inMenu = false,
  ) {}
  closest(selector: string): FakeElement | null {
    return this.inMenu && selector.includes("combobox-popup") ? this : null;
  }
  focus() {
    page.active = this;
  }
  scrollIntoView() {}
}

interface Row {
  target: string;
  link: FakeElement;
}

interface Listener {
  type: string;
  fn: (event: { target: unknown }) => void;
  signal: AbortSignal;
}

const page = {
  rows: [] as Row[],
  active: null as FakeElement | null,
  body: new FakeElement("body"),
  listeners: [] as Listener[],
};

const fakeDocument = {
  get activeElement() {
    return page.active ?? page.body;
  },
  get body() {
    return page.body;
  },
  querySelector(selector: string) {
    const target = /data-task-target="([^"]*)"/.exec(selector)?.[1];
    const row = page.rows.find((r) => r.target === target);
    return row
      ? { contains: (el: unknown) => el === row.link, querySelector: () => row.link }
      : null;
  },
  querySelectorAll() {
    return page.rows.map((r) => r.link);
  },
  addEventListener(type: string, fn: Listener["fn"], options: { signal: AbortSignal }) {
    page.listeners.push({ type, fn, signal: options.signal });
  },
};

function row(n: number): Row {
  return { target: `row:main:${n}`, link: new FakeElement(`#${n}`) };
}

/** A press on `target`, as the browser sends it to the document's listeners. */
function press(target: FakeElement) {
  for (const listener of page.listeners) {
    if (listener.type === "pointerdown" && !listener.signal.aborted) listener.fn({ target });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("Element", FakeElement);
  page.listeners = [];
  page.active = null;
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("keepRowFocus", () => {
  it("follows only the latest pick when two come quickly", () => {
    // Todo holds #1 to #20; #57 is the 13th row.
    const todo = Array.from({ length: 20 }, (_, i) => row(i + 1));
    page.rows = [...todo.slice(0, 12), row(57), ...todo.slice(12)];
    page.active = page.rows[12]!.link;
    // S then 3: #57 moves to the top of In Progress (its row is drawn again; focus drops).
    keepRowFocus("row:main:57");
    const moved = row(57);
    page.rows = [moved, ...todo];
    page.active = null;
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(moved.link);
    // S then 5 soon after: Done is outside the Active view, so #57 leaves it.
    keepRowFocus("row:main:57");
    vi.advanceTimersByTime(10);
    page.rows = [...todo];
    page.active = null;
    vi.advanceTimersByTime(5000);
    // The row now where #57 was (first), not the 13th row the first pick saw.
    expect(page.active).toBe(todo[0]!.link);
  });

  it("stops when the person presses outside a menu", () => {
    const rows = [row(1), row(2), row(57), row(3)];
    page.rows = rows;
    page.active = rows[2]!.link;
    keepRowFocus("row:main:57");
    vi.advanceTimersByTime(50);
    // A press inside the menu is part of the pick: the watch goes on.
    press(new FakeElement("item", true));
    expect(page.listeners.every((l) => !l.signal.aborted)).toBe(true);
    // A click on an empty part of the page: focus goes to the page, and stays there.
    press(page.body);
    page.active = null;
    page.rows = [rows[0]!, rows[1]!, rows[3]!];
    vi.advanceTimersByTime(5000);
    expect(page.active).toBeNull();
  });
});
