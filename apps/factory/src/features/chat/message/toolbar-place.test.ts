import { describe, expect, it } from "vitest";

import {
  chooseToolbarPlace,
  MAX_DROP_PX,
  roomAfterScroll,
  type ToolbarMeasure,
} from "./toolbar-place";

describe("where the hover toolbar floats", () => {
  const room = {
    rowHeight: 200,
    toolbarHeight: 30,
    bottom: 900,
    keepClear: [],
    nextHeader: null,
    held: false,
  };

  it("rises above the row when the whole toolbar fits under the list's top edge", () => {
    expect(chooseToolbarPlace({ ...room, rowTop: 200, edge: 100 })).toBe("above");
    // Its lower 2px overlap the row.
    expect(chooseToolbarPlace({ ...room, rowTop: 128, edge: 100 })).toBe("above");
  });

  it("stays just under the list's covered top when there is less room above the row", () => {
    expect(chooseToolbarPlace({ ...room, rowTop: 127, edge: 100 })).toBe(-25);
    // The row's top touches the edge (a reply right under the context strip).
    expect(chooseToolbarPlace({ ...room, rowTop: 100, edge: 100 })).toBe(2);
    // The row's top is 20px under the strip: the toolbar starts 2px under the strip.
    expect(chooseToolbarPlace({ ...room, rowTop: 80, edge: 100 })).toBe(22);
  });

  it("stays whole under the strip when only a sliver of the row shows", () => {
    // 10px of a 60px row show under the strip: the toolbar hangs past the row's bottom instead
    // of tucking its top under the strip.
    expect(chooseToolbarPlace({ ...room, rowHeight: 60, rowTop: 50, edge: 100 })).toBe(52);
  });

  it("hides on a sliver of a row when it would cover the next row's name line", () => {
    // 6px of a 40px row show under the strip; the next row's name line is 44-64px down.
    const sliver = { ...room, rowHeight: 40, rowTop: 66, edge: 100 };
    const nextHeader = { top: 44, bottom: 64 };
    expect(chooseToolbarPlace({ ...sliver, nextHeader })).toBe("hidden");
    // Not while focus is in it or one of its popups is open.
    expect(chooseToolbarPlace({ ...sliver, nextHeader, held: true })).toBe(36);
    // A next row with no name line under it (a follow-on reply): it shows.
    expect(chooseToolbarPlace(sliver)).toBe(36);
  });

  it("drops below the row's name line when it would cover the name or the time", () => {
    // The first row of a thread: 12px of list padding above, the name line 4-24px down.
    const header = { top: 4, bottom: 24 };
    expect(chooseToolbarPlace({ ...room, rowTop: 112, edge: 100, keepClear: [header] })).toBe(26);
    // A name line that ends left of the toolbar does not move it.
    expect(chooseToolbarPlace({ ...room, rowTop: 112, edge: 100 })).toBe(-10);
  });

  it("moves past a button in its way, unless that would take it out of sight", () => {
    // An opening post scrolled 47px under the list's top: its code block's buttons sit at 60-88px.
    const buttons = { top: 60, bottom: 88 };
    expect(chooseToolbarPlace({ ...room, rowTop: 53, edge: 100, keepClear: [buttons] })).toBe(90);
    expect(
      chooseToolbarPlace({ ...room, rowTop: 53, edge: 100, bottom: 160, keepClear: [buttons] }),
    ).toBe(49);
  });

  it("moves only a short way down, then stays at the highest place in sight", () => {
    // A tall band right under the strip: moving past it would leave the toolbar far down the row.
    const tall = { top: 24, bottom: 324 };
    expect(
      chooseToolbarPlace({ ...room, rowHeight: 400, rowTop: 71, edge: 121, keepClear: [tall] }),
    ).toBe(52);
    // Up to MAX_DROP_PX it still moves.
    const short = { top: 50, bottom: 52 + MAX_DROP_PX - 4 };
    expect(chooseToolbarPlace({ ...room, rowTop: 71, edge: 121, keepClear: [short] })).toBe(
      52 + MAX_DROP_PX - 2,
    );
  });

  it("never moves down onto the next row's name line", () => {
    // A 70px row under the strip: past its code block's buttons the toolbar would reach the next
    // row's name line, so it stays under the strip.
    const buttons = { top: 22, bottom: 50 };
    const nextHeader = { top: 74, bottom: 94 };
    expect(
      chooseToolbarPlace({
        ...room,
        rowHeight: 70,
        rowTop: 100,
        edge: 100,
        keepClear: [buttons],
        nextHeader,
      }),
    ).toBe(2);
  });

  it("moves on with the list's scroll offset alone while it shows", () => {
    const port = { scrollTop: 3075, style: { scrollPaddingTop: "36px" } } as unknown as HTMLElement;
    const toolbar = {
      contains: () => false,
      ownerDocument: { activeElement: null },
      querySelector: () => null,
    } as unknown as HTMLElement;
    const measure: ToolbarMeasure = {
      room: { ...room, rowTop: 123, edge: 121 },
      port,
      toolbar,
      scrollTop: 3000,
      listTop: 85,
    };
    const after = roomAfterScroll(measure);
    expect(after.rowTop).toBe(48);
    expect(after.edge).toBe(121);
    // The row slid 75px up under the strip: the toolbar comes back under the strip.
    expect(chooseToolbarPlace(after)).toBe(75);
  });
});
