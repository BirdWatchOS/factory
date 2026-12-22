// keepRowFocus on a small stand-in page: rows with links, a focused element and the document's
// pointerdown listeners. Timers are Vitest's, so each watch's checks run in a known order.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  currentTaskTarget,
  holdKeysForMenu,
  keepRowFocus,
  lastFocusOutsideToasts,
  registerTaskKeyTarget,
  replayHeldKeys,
  restoreFocusAfterUndo,
  stopRowFocus,
  taskKeyTarget,
  trackFocusOutsideToasts,
} from "./task-keys";

class FakeElement {
  constructor(
    readonly name: string,
    private readonly inMenu = false,
    private readonly inToast = false,
  ) {}
  closest(selector: string): FakeElement | null {
    if (this.inMenu && selector.includes("combobox-popup")) return this;
    if (this.inToast && selector.includes("toast-viewport")) return this;
    return null;
  }
  focus(options?: FocusOptions) {
    page.active = this;
    page.focusOptions = options;
  }
  isConnected = true;
  /** False: in a page Next.js keeps hidden (display: none). */
  shown = true;
  checkVisibility() {
    return this.shown;
  }
  hasAttribute(_name: string) {
    return false;
  }
  scrollIntoView() {}
  /** The keys pressed on this element (sendKeysAfterMenu). */
  sent: string[] = [];
  dispatchEvent(event: { type: string; key?: string }) {
    if (event.type === "keydown") this.sent.push(event.key ?? "");
    return true;
  }
}

interface Row {
  target: string;
  link: FakeElement;
}

/** The empty list's message: it takes focus only while keepRowFocus gives it a tabindex. */
class FakeFallback extends FakeElement {
  attributes = new Set(["data-row-focus-fallback"]);
  blur: (() => void) | null = null;
  set tabIndex(_value: number) {
    this.attributes.add("tabindex");
  }
  override hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  addEventListener(type: string, fn: () => void) {
    if (type === "blur") this.blur = fn;
  }
}

/** A menu's filter box: a number key picks (the menu takes it), anything else types. */
class FakeInput extends FakeElement {
  text = "";
  picked: string[] = [];
  get value() {
    return this.text;
  }
  set value(next: string) {
    this.text = next;
  }
  override dispatchEvent(event: { type: string; key?: string }) {
    if (event.type === "keydown" && /^\d$/.test(event.key ?? "")) {
      this.picked.push(event.key!);
      return false;
    }
    return true;
  }
}

class FakeKeyboardEvent {
  constructor(
    readonly type: string,
    readonly init: { key: string; code?: string },
  ) {}
  get key() {
    return this.init.key;
  }
}

interface FakeEvent {
  target?: unknown;
  key?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  preventDefault?: () => void;
  stopImmediatePropagation?: () => void;
}

interface Listener {
  type: string;
  fn: (event: FakeEvent) => void;
  signal: AbortSignal | undefined;
}

const page = {
  rows: [] as Row[],
  active: null as FakeElement | null,
  /** A menu is open or closing: the keyboard is the menu's (taskKeysBusy). */
  menuOpen: false,
  body: new FakeElement("body"),
  listeners: [] as Listener[],
  fallbacks: [] as FakeFallback[],
  /** How the last focus was asked for. */
  focusOptions: undefined as (FocusOptions & { focusVisible?: boolean }) | undefined,
};

const fakeDocument = {
  get activeElement() {
    return page.active ?? page.body;
  },
  get body() {
    return page.body;
  },
  querySelector(selector: string) {
    if (!selector.includes('data-task-target="')) return null;
    return fakeDocument.querySelectorAll(selector)[0] ?? null;
  },
  querySelectorAll(selector: string): unknown[] {
    if (selector.includes("data-open")) return page.menuOpen ? [{ matches: () => false }] : [];
    if (selector.includes("data-row-focus-fallback")) return page.fallbacks;
    const target = /data-task-target="([^"]*)"/.exec(selector)?.[1];
    if (target !== undefined) {
      return page.rows
        .filter((r) => r.target === target)
        .map((r) => ({
          checkVisibility: () => r.link.shown,
          contains: (el: unknown) => el === r.link,
          querySelector: () => r.link,
        }));
    }
    return page.rows.map((r) => r.link);
  },
  addEventListener(type: string, fn: Listener["fn"], options: boolean | { signal: AbortSignal }) {
    page.listeners.push({
      type,
      fn,
      signal: typeof options === "object" ? options.signal : undefined,
    });
  },
};

function row(n: number): Row {
  return { target: `row:main:${n}`, link: new FakeElement(`#${n}`) };
}

/** A press on `target`, as the browser sends it to the document's listeners. */
function press(target: FakeElement) {
  send("pointerdown", { target });
}

/** Sends an event to the document's listeners of that type that are still on. */
function send(type: string, event: FakeEvent) {
  for (const listener of page.listeners) {
    if (listener.type === type && !listener.signal?.aborted) listener.fn(event);
  }
}

/** A key press as the document's capture listeners see it; true when one held it. */
function key(name: string): boolean {
  let held = false;
  send("keydown", {
    key: name,
    target: page.active ?? page.body,
    preventDefault: () => {
      held = true;
    },
    stopImmediatePropagation: () => {},
  });
  return held;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLInputElement", FakeInput);
  vi.stubGlobal("KeyboardEvent", FakeKeyboardEvent);
  page.listeners = [];
  page.active = null;
  page.menuOpen = false;
  page.fallbacks = [];
});

afterEach(() => {
  stopRowFocus();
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
    expect(page.listeners.every((l) => !l.signal?.aborted)).toBe(true);
    // A click on an empty part of the page: focus goes to the page, and stays there.
    press(page.body);
    page.active = null;
    page.rows = [rows[0]!, rows[1]!, rows[3]!];
    vi.advanceTimersByTime(5000);
    expect(page.active).toBeNull();
  });
});

/** A button on the bar for changing many tasks (data-row-focus-hold). */
class FakeBarButton extends FakeElement {
  override closest(selector: string): FakeElement | null {
    return selector.includes("data-row-focus-hold") ? this : null;
  }
}

describe("keepRowFocus after a change from the bar for changing many tasks", () => {
  it("waits while the bar's button has focus, then takes the row's place when the bar goes", () => {
    // On a touch screen the tapped button keeps focus while the menu is open and after the pick.
    const rows = [row(1), row(2), row(57), row(58), row(3)];
    page.rows = rows;
    const status = new FakeBarButton("status");
    page.active = status;
    keepRowFocus("row:main:57");
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(status);
    // #57 and #58 leave the view, and the bar goes with its button: focus falls to the page.
    page.rows = [rows[0]!, rows[1]!, rows[4]!];
    page.active = null;
    vi.advanceTimersByTime(100);
    // The row now where #57 was takes focus, never the page.
    expect(page.active).toBe(rows[4]!.link);
  });

  it("leaves focus on the bar's button while the bar stays", () => {
    const rows = [row(1), row(57), row(2)];
    page.rows = rows;
    const priority = new FakeBarButton("priority");
    page.active = priority;
    keepRowFocus("row:main:57");
    vi.advanceTimersByTime(5000);
    expect(page.active).toBe(priority);
  });
});

describe("keepRowFocus with a page left earlier, kept hidden", () => {
  it("moves focus only within the page that shows, and to its empty list last", () => {
    // The Inbox, left earlier and hidden, lists the same task's row first.
    const hidden = [row(57), row(9)];
    for (const each of hidden) each.link.shown = false;
    const shown = row(57);
    page.rows = [...hidden, shown];
    page.active = shown.link;
    keepRowFocus("row:main:57");
    // The change moves #57 out of the view: no row shows any more.
    page.rows = [...hidden];
    page.active = null;
    const hiddenEmpty = new FakeFallback("hidden empty");
    hiddenEmpty.shown = false;
    const empty = new FakeFallback("empty");
    page.fallbacks = [hiddenEmpty, empty];
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(empty);
    // With a ring, also after a mouse press: the keyboard goes on from there.
    expect(page.focusOptions?.focusVisible).toBe(true);
    expect(empty.hasAttribute("tabindex")).toBe(true);
    // Once focus leaves it, a click on it no longer takes focus.
    empty.blur?.();
    expect(empty.hasAttribute("tabindex")).toBe(false);
  });
});

describe("fast picks on a row", () => {
  it("sends a task key typed while the row is drawn again to the row being watched", () => {
    const rows = [row(56), row(57)];
    page.rows = rows;
    const opened: string[] = [];
    const unregister = registerTaskKeyTarget("row:main:57", {
      openMenu: (menu) => opened.push(menu),
      assignToMe: () => {},
    });
    try {
      // S then 2: #57 moves to Todo; for a moment focus is on the page, then on the new row.
      keepRowFocus("row:main:57");
      page.active = null;
      // The second S arrives then: it reaches #57, and focus goes back to its row.
      currentTaskTarget("status")?.openMenu("status");
      expect(opened).toEqual(["status"]);
      expect(page.active).toBe(rows[1]!.link);
      // Without a watch, a key with focus on the page reaches no row (no panel is open).
      stopRowFocus();
      page.active = null;
      expect(currentTaskTarget("status")).toBeNull();
    } finally {
      unregister();
    }
  });

  it("chooses the watched row only while focus is on the page", () => {
    expect(taskKeyTarget(null, null, "status", "row:main:57")).toBe("row:main:57");
    expect(taskKeyTarget("row:main:3", null, "status", "row:main:57")).toBe("row:main:3");
    expect(taskKeyTarget(null, "panel:main:9", "status", null)).toBe("panel:main:9");
    // L on the watched row still reaches only a panel that shows that task.
    expect(taskKeyTarget(null, "panel:main:57", "labels", "row:main:57")).toBe("panel:main:57");
    expect(taskKeyTarget(null, "panel:main:9", "labels", "row:main:57")).toBeNull();
  });

  it("holds a digit typed before the menu's filter box has focus, then picks with it", async () => {
    page.active = row(57).link;
    holdKeysForMenu();
    // 1 comes 29 ms after S: the menu is still opening.
    expect(key("1")).toBe(true);
    const input = new FakeInput("filter", true);
    page.active = input;
    send("focusin", { target: input });
    await Promise.resolve();
    expect(input.picked).toEqual(["1"]);
    // Once the box has focus, keys go to it as usual.
    expect(key("2")).toBe(false);
  });

  it("types held letters into the box, and lets other keys end the hold", async () => {
    page.active = row(57).link;
    holdKeysForMenu();
    expect(key("i")).toBe(true);
    expect(key("a")).toBe(true);
    const input = new FakeInput("filter", true);
    send("focusin", { target: input });
    await Promise.resolve();
    expect(input.value).toBe("ia");
    holdKeysForMenu();
    expect(key("Escape")).toBe(false);
    expect(key("1")).toBe(false);
  });

  it("keeps the keys after the one that picked for the task keys", () => {
    const typed: string[] = [];
    const held = ["a", "3", "s", "1"].map((k) => ({ key: k, code: "" }));
    const rest = replayHeldKeys(
      held,
      (k) => k.key === "3",
      (k) => typed.push(k.key),
    );
    expect(typed).toEqual(["a"]);
    expect(rest.map((k) => k.key)).toEqual(["s", "1"]);
  });

  it("sends the keys after a held pick to the row once the menu has closed", async () => {
    const own = row(57);
    page.rows = [own];
    page.active = own.link;
    holdKeysForMenu();
    // S 2 S 1 typed before the first menu's filter box has focus.
    expect([key("2"), key("s"), key("1")]).toEqual([true, true, true]);
    const input = new FakeInput("filter", true);
    page.active = input;
    page.menuOpen = true;
    send("focusin", { target: input });
    await Promise.resolve();
    expect(input.picked).toEqual(["2"]);
    // The menu is still closing: the rest wait, and a key typed now waits behind them.
    vi.advanceTimersByTime(50);
    expect(own.link.sent).toEqual([]);
    expect(key("j")).toBe(true);
    // Focus is back on the row: S opens the status menu again, and 1 is held for it.
    page.active = own.link;
    page.menuOpen = false;
    vi.advanceTimersByTime(20);
    expect(own.link.sent).toEqual(["s", "1", "j"]);
  });

  it("drops the keys after a held pick when the menu does not close", async () => {
    const own = row(57);
    page.active = own.link;
    holdKeysForMenu();
    key("2");
    key("s");
    const input = new FakeInput("filter", true);
    page.active = input;
    page.menuOpen = true;
    send("focusin", { target: input });
    await Promise.resolve();
    vi.advanceTimersByTime(600);
    page.active = own.link;
    page.menuOpen = false;
    vi.advanceTimersByTime(100);
    expect(own.link.sent).toEqual([]);
    expect(key("1")).toBe(false);
  });

  it("ends the hold after half a second without the menu", () => {
    page.active = row(57).link;
    holdKeysForMenu();
    vi.advanceTimersByTime(600);
    expect(key("1")).toBe(false);
  });
});

describe("Undo focus", () => {
  it("gives focus to the task's row when Undo brings it back into the empty list", () => {
    const empty = new FakeFallback("empty");
    page.fallbacks = [empty];
    page.rows = [];
    page.active = empty;
    restoreFocusAfterUndo(empty as unknown as Element, "main", "57");
    // The rows are not back yet: the empty list keeps focus.
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(empty);
    // They come back: the empty list goes, and the task's row takes focus, never the page.
    const back = [row(56), row(57)];
    page.rows = back;
    page.fallbacks = [];
    page.active = null;
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(back[1]!.link);
  });

  it("moves focus from the empty list to the task's row once it shows", () => {
    const empty = new FakeFallback("empty");
    page.fallbacks = [empty];
    page.active = empty;
    restoreFocusAfterUndo(empty as unknown as Element, "main", "57");
    // The row shows while the empty list is still there.
    const back = row(57);
    page.rows = [back];
    vi.advanceTimersByTime(100);
    expect(page.active).toBe(back.link);
  });

  it("keeps the last control outside the toasts, for Undo after F6", () => {
    const priority = new FakeElement("priority");
    page.active = priority;
    trackFocusOutsideToasts();
    expect(lastFocusOutsideToasts()).toBe(priority);
    const assignee = new FakeElement("assignee");
    send("focusin", { target: assignee });
    expect(lastFocusOutsideToasts()).toBe(assignee);
    // F6 then Tab: the toast and its Undo button take focus; the assignee stays the last control.
    send("focusin", { target: new FakeElement("toast", false, true) });
    send("focusin", { target: new FakeElement("undo", false, true) });
    expect(lastFocusOutsideToasts()).toBe(assignee);
  });
});
