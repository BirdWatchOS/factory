import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  forgetReach,
  headsFor,
  keepWhileOnTooltip,
  keepWhileReaching,
  reached,
  REACH_MS,
  waitForReach,
} from "./toolbar-reach";

// Thread 182 at 1280 by 900: reply one starts at y 239, its toolbar sits above it.
const toolbar = { left: 1086, top: 211, right: 1246, bottom: 241 };

describe("heading for the hover toolbar", () => {
  it("counts a diagonal from the reply's text up to its toolbar", () => {
    // From the text at (990, 278) toward the thumbs up at (1101, 226): it leaves the row at its
    // top edge, left of the toolbar, over the "3 replies" divider.
    expect(headsFor({ x: 1062, y: 244 }, { x: 1073, y: 239 }, toolbar)).toBe(true);
    // Straight up, under the toolbar.
    expect(headsFor({ x: 1101, y: 250 }, { x: 1101, y: 239 }, toolbar)).toBe(true);
  });

  it("does not count a move away from it", () => {
    // Up and to the left, toward the reply above's text.
    expect(headsFor({ x: 1000, y: 250 }, { x: 990, y: 239 }, toolbar)).toBe(false);
    // Down, out of the row's bottom.
    expect(headsFor({ x: 1101, y: 300 }, { x: 1101, y: 310 }, toolbar)).toBe(false);
    // Straight left, under its height.
    expect(headsFor({ x: 1000, y: 260 }, { x: 990, y: 260 }, toolbar)).toBe(false);
    // No move at all.
    expect(headsFor({ x: 1073, y: 239 }, { x: 1073, y: 239 }, toolbar)).toBe(false);
  });
});

describe("keeping the toolbar on the way to it", () => {
  let moves: ((event: Partial<PointerEvent>) => void) | null = null;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      addEventListener: (_type: string, listener: (event: Partial<PointerEvent>) => void) => {
        moves = listener;
      },
      removeEventListener: () => {
        moves = null;
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const row = {} as Element;
  const above = {} as Element;
  const leave = (hide: () => void) =>
    keepWhileReaching(row, { x: 1062, y: 244 }, { x: 1073, y: 239 }, toolbar, hide);

  it("keeps it while the pointer crosses the divider and the row above, until it arrives", () => {
    const hide = vi.fn();
    expect(leave(hide)).toBe(true);
    // The row above waits instead of taking the hover.
    const showAbove = vi.fn();
    expect(waitForReach(above, showAbove)).toBe(true);
    moves?.({ pointerType: "mouse", clientX: 1085, clientY: 233 });
    // On the toolbar, which is inside its row: the row has it back.
    expect(reached(row)).toBe(true);
    vi.advanceTimersByTime(REACH_MS);
    expect(hide).not.toHaveBeenCalled();
    expect(showAbove).not.toHaveBeenCalled();
  });

  it("hides it once the pointer turns away, and the row it is on shows its own", () => {
    const hide = vi.fn();
    expect(leave(hide)).toBe(true);
    const showAbove = vi.fn();
    waitForReach(above, showAbove);
    moves?.({ pointerType: "mouse", clientX: 1000, clientY: 200 });
    expect(hide).toHaveBeenCalledOnce();
    expect(showAbove).toHaveBeenCalledOnce();
    expect(reached(row)).toBe(false);
  });

  it("waits only so long", () => {
    const hide = vi.fn();
    expect(leave(hide)).toBe(true);
    vi.advanceTimersByTime(REACH_MS - 1);
    expect(hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(hide).toHaveBeenCalledOnce();
  });

  it("hides at once when the pointer leaves another way, or from the toolbar itself", () => {
    const hide = vi.fn();
    expect(keepWhileReaching(row, { x: 1000, y: 250 }, { x: 990, y: 239 }, toolbar, hide)).toBe(
      false,
    );
    expect(keepWhileReaching(row, { x: 1100, y: 215 }, { x: 1100, y: 209 }, toolbar, hide)).toBe(
      false,
    );
    // Nothing waits then.
    expect(waitForReach(above, () => {})).toBe(false);
  });

  it("lets the waiting rows go when the row unmounts", () => {
    const hide = vi.fn();
    leave(hide);
    const showAbove = vi.fn();
    waitForReach(above, showAbove);
    forgetReach(row);
    expect(showAbove).toHaveBeenCalledOnce();
    expect(hide).not.toHaveBeenCalled();
  });
});

describe("keeping the toolbar while the pointer is on one of the row's tooltips", () => {
  type Listener = (event: Partial<PointerEvent>) => void;
  // The window's pointermove listener (the tooltip's, then keepWhileReaching's) and pointerout one.
  let moves: Listener | null = null;
  let outs: Listener | null = null;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {
      addEventListener: (type: string, listener: Listener) => {
        if (type === "pointerout") outs = listener;
        else moves = listener;
      },
      removeEventListener: (type: string, listener: Listener) => {
        if (type === "pointerout" && listener === outs) outs = null;
        else if (listener === moves) moves = null;
      },
    });
  });
  afterEach(() => {
    forgetReach(row);
    vi.useRealTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const at = (inPopup: boolean) =>
    ({
      closest: (selector: string) =>
        inPopup && selector === '[data-slot="tooltip-popup"]' ? {} : null,
    }) as unknown as Element;
  const tooltip = at(true);
  const text = at(false);
  const elsewhere = at(false);
  const row = { contains: (node: unknown) => node === text } as unknown as Element;

  it("keeps it on the tooltip, and has nothing to do when the pointer comes back", () => {
    const hide = vi.fn();
    expect(keepWhileOnTooltip(row, tooltip, hide)).toBe(true);
    moves?.({ pointerType: "mouse", target: tooltip });
    expect(hide).not.toHaveBeenCalled();
    moves?.({ pointerType: "mouse", target: text });
    expect(hide).not.toHaveBeenCalled();
    expect(moves).toBeNull();
  });

  it("hides it once the pointer moves from the tooltip to outside the row", () => {
    const hide = vi.fn();
    keepWhileOnTooltip(row, tooltip, hide);
    moves?.({ pointerType: "mouse", target: elsewhere });
    expect(hide).toHaveBeenCalledOnce();
  });

  it("does not keep it when the pointer leaves for anything else", () => {
    const hide = vi.fn();
    expect(keepWhileOnTooltip(row, elsewhere, hide)).toBe(false);
    expect(keepWhileOnTooltip(row, null, hide)).toBe(false);
    expect(hide).not.toHaveBeenCalled();
  });

  // Reply 493470 on the long thread at 1280: its time's tooltip ends at x 1083, a few pixels left of
  // the toolbar (1086), over the reply above.
  const box = () => toolbar;
  const above = at(false);

  it("keeps it on the way from the tooltip to the toolbar, across the row above", () => {
    const hide = vi.fn();
    keepWhileOnTooltip(row, tooltip, hide, box, { x: 1040, y: 226 });
    moves?.({ pointerType: "mouse", target: tooltip, clientX: 1080, clientY: 226 });
    outs?.({
      pointerType: "mouse",
      target: tooltip,
      relatedTarget: above,
      clientX: 1084,
      clientY: 226,
    });
    expect(hide).not.toHaveBeenCalled();
    // The row above waits while the toolbar is being reached.
    const showAbove = vi.fn();
    expect(waitForReach(above, showAbove)).toBe(true);
    // The pointer arrives on the toolbar, inside the row.
    expect(reached(row)).toBe(true);
    expect(hide).not.toHaveBeenCalled();
    expect(showAbove).not.toHaveBeenCalled();
  });

  it("hides it when the pointer leaves the tooltip away from the toolbar", () => {
    const hide = vi.fn();
    keepWhileOnTooltip(row, tooltip, hide, box, { x: 1040, y: 226 });
    moves?.({ pointerType: "mouse", target: tooltip, clientX: 1030, clientY: 226 });
    // Left, toward the reply above's text.
    outs?.({
      pointerType: "mouse",
      target: tooltip,
      relatedTarget: above,
      clientX: 1000,
      clientY: 226,
    });
    expect(hide).toHaveBeenCalledOnce();
  });

  it("hides it if the pointer turns away or never arrives", () => {
    const hide = vi.fn();
    keepWhileOnTooltip(row, tooltip, hide, box, { x: 1040, y: 226 });
    moves?.({ pointerType: "mouse", target: tooltip, clientX: 1080, clientY: 226 });
    outs?.({
      pointerType: "mouse",
      target: tooltip,
      relatedTarget: above,
      clientX: 1084,
      clientY: 226,
    });
    vi.advanceTimersByTime(REACH_MS);
    expect(hide).toHaveBeenCalledOnce();
    expect(moves).toBeNull();
    expect(outs).toBeNull();
  });

  it("lets go when the row unmounts", () => {
    const hide = vi.fn();
    keepWhileOnTooltip(row, tooltip, hide);
    forgetReach(row);
    expect(hide).not.toHaveBeenCalled();
    expect(moves).toBeNull();
  });
});
