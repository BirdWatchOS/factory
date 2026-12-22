import { describe, expect, it } from "vitest";

import {
  EDGE_MARGIN_PX,
  gateScrollerSync,
  PORTAL_ATTRIBUTE,
  SETTLE_MS,
  TOAST_POSITIONER,
} from "./scroll-gate";

/** A child element of the body, as the gate sees it. */
function element(
  tagName: string,
  attributes: Record<string, string> = {},
  options: { holds?: (node: unknown) => boolean; positioner?: () => object | null } = {},
) {
  return {
    tagName,
    contains: options.holds ?? (() => false),
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
    querySelector: (selector: string) =>
      selector === TOAST_POSITIONER ? (options.positioner?.() ?? null) : null,
  };
}

/** A list of `items` 100px rows in a 700px viewport, counting the layout reads made on it. */
function list(items: number) {
  const reads = { boxes: 0, numbers: 0 };
  const spacer = { hidden: true };
  // As in the app: the skip link, the two toast portals (always mounted, before the app), the app,
  // then Next.js's scripts and route announcer. The anchored toasts' portal holds a positioner
  // while one shows.
  const toasts = { positioner: null as object | null };
  const app = element(
    "DIV",
    { "data-slot": "sidebar-wrapper" },
    { holds: (node) => node === port },
  );
  const body = {
    children: [
      element("A"),
      element("DIV", { [PORTAL_ATTRIBUTE]: "", "data-slot": "toast-portal" }),
      element(
        "DIV",
        { [PORTAL_ATTRIBUTE]: "", "data-slot": "toast-portal-anchored" },
        { positioner: () => toasts.positioner },
      ),
      app,
      element("SCRIPT"),
      element("NEXT-ROUTE-ANNOUNCER"),
    ],
  };
  const doc = { body };
  let top = 0;
  const port = new (class extends EventTarget {
    readonly ownerDocument = doc;
    readonly items = Array.from({ length: items }, (_, index) => ({
      getBoundingClientRect: () => {
        reads.boxes++;
        return { top: index * 100 - top, bottom: (index + 1) * 100 - top };
      },
    }));
    get scrollTop() {
      reads.numbers++;
      return top;
    }
    get scrollHeight() {
      reads.numbers++;
      return items * 100;
    }
    get clientHeight() {
      reads.numbers++;
      return 700;
    }
    querySelector() {
      return spacer;
    }
  })();
  // A model of what the scroller does on each scroll event it hears (@shadcn/react's
  // message-scroller; scroll-gate.ts gives a measurement with the real one):
  // every item's box to find the content's end, then each box from the top until one shows. Its
  // listener (React's, for the viewport's onScroll) runs after the gate's: in the browser a
  // capture listener on the target runs first; here, the first one added does.
  let heard = 0;
  const scroller = (gate?: (target: typeof port) => void) => {
    gate?.(port);
    port.addEventListener("scroll", () => {
      heard++;
      let end = 0;
      for (const item of port.items) end = Math.max(end, item.getBoundingClientRect().bottom);
      for (const item of port.items) if (item.getBoundingClientRect().bottom > 0) break;
    });
  };
  const scrollTo = (value: number) => {
    top = value;
    port.dispatchEvent(new Event("scroll"));
  };
  return { port, reads, scrollTo, scroller, heard: () => heard, body, spacer, toasts };
}

/** Timers run by hand. */
function clock() {
  let pending: (() => void) | null = null;
  return {
    setTimer: (run: () => void) => {
      pending = run;
      return run;
    },
    clearTimer: () => {
      pending = null;
    },
    run: () => {
      const run = pending;
      pending = null;
      run?.();
    },
    pending: () => pending !== null,
  };
}

describe("the scroll gate of a long thread", () => {
  it("cuts the layout reads of a scroll step in the middle of 600 replies to three numbers", () => {
    // Without the gate: every scroll event measures the whole list.
    const before = list(600);
    before.scroller();
    before.scrollTo(42_000);
    before.reads.boxes = 0;
    before.reads.numbers = 0;
    for (let step = 1; step <= 12; step++) before.scrollTo(42_000 + step * 800);
    expect(before.reads.boxes / 12).toBeGreaterThan(1000);

    const after = list(600);
    const timers = clock();
    let scrolls = 0;
    after.scroller((port) =>
      gateScrollerSync(port, { threshold: 48, onScroll: () => scrolls++, ...timers }),
    );
    after.scrollTo(42_000);
    after.reads.boxes = 0;
    after.reads.numbers = 0;
    const heard = after.heard();
    for (let step = 1; step <= 12; step++) after.scrollTo(42_000 + step * 800);
    expect(after.reads.boxes).toBe(0);
    // Three numbers per event: scrollTop, scrollHeight and clientHeight.
    expect(after.reads.numbers / 12).toBe(3);
    expect(after.heard()).toBe(heard);
    // The list hears every scroll.
    expect(scrolls).toBe(13);
    // Once the scrolling stops, the scroller hears one scroll and catches up.
    timers.run();
    expect(after.heard()).toBe(heard + 1);
  });

  it("lets every scroll through near the start and the end, where the scroller's state flips", () => {
    const { scroller, scrollTo, heard } = list(600);
    const timers = clock();
    scroller((port) => gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...timers }));
    const end = 600 * 100 - 700;
    scrollTo(30_000);
    const before = heard();
    scrollTo(48 + EDGE_MARGIN_PX);
    scrollTo(10);
    scrollTo(end - 48 - EDGE_MARGIN_PX);
    scrollTo(end);
    expect(heard()).toBe(before + 4);
    expect(timers.pending()).toBe(false);
  });

  it("lets through a jump that changes the start or end state, however far it goes", () => {
    const { scroller, scrollTo, heard } = list(600);
    scroller((port) => gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...clock() }));
    scrollTo(60_000 - 700);
    const atEnd = heard();
    // One wheel step from the end to 800px above it: the end state flips, so the scroller hears
    // it and stops following the newest reply.
    scrollTo(60_000 - 700 - 800);
    expect(heard()).toBe(atEnd + 1);
    // The next steps change nothing it tracks.
    scrollTo(60_000 - 700 - 1600);
    expect(heard()).toBe(atEnd + 1);
  });

  it("lets every scroll through while a popup is open or the scroller's spacer shows", () => {
    const { scroller, scrollTo, heard, body, spacer } = list(600);
    scroller((port) => gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...clock() }));
    scrollTo(30_000);
    const before = heard();
    // A tooltip's portal after the app: Floating UI moves it on the list's scroll events.
    const children = body.children;
    body.children = [...children, element("DIV", { [PORTAL_ATTRIBUTE]: "" })];
    scrollTo(30_800);
    body.children = children;
    spacer.hidden = false;
    scrollTo(31_600);
    spacer.hidden = true;
    scrollTo(32_400);
    expect(heard()).toBe(before + 2);
  });

  it("lets every scroll through while an anchored toast shows", () => {
    const { scroller, scrollTo, heard, toasts } = list(600);
    scroller((port) => gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...clock() }));
    scrollTo(30_000);
    const before = heard();
    // The "Copied" of a message's Copy link: its portal sits before the app, and it stays on its
    // button only while it hears the list's scroll events.
    toasts.positioner = {};
    scrollTo(30_800);
    scrollTo(31_600);
    toasts.positioner = null;
    scrollTo(32_400);
    expect(heard()).toBe(before + 2);
  });

  it("holds scroll events back while only scripts or another library's element follow the app", () => {
    const { scroller, scrollTo, heard, body } = list(600);
    scroller((port) => gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...clock() }));
    scrollTo(30_000);
    const before = heard();
    scrollTo(30_800);
    expect(heard()).toBe(before);
    // Some other library's portal after the app might hold a popup: it goes through.
    body.children = [...body.children, element("DIV")];
    scrollTo(31_600);
    expect(heard()).toBe(before + 1);
  });

  it("stops on cleanup", () => {
    const { scroller, scrollTo, heard } = list(600);
    const timers = clock();
    let stop = () => {};
    scroller((port) => {
      stop = gateScrollerSync(port, { threshold: 48, onScroll: () => {}, ...timers });
    });
    scrollTo(30_000);
    scrollTo(30_800);
    stop();
    expect(timers.pending()).toBe(false);
    const before = heard();
    scrollTo(31_600);
    expect(heard()).toBe(before + 1);
    expect(SETTLE_MS).toBeGreaterThan(0);
  });
});
