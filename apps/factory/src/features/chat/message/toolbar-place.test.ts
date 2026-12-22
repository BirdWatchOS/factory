import { describe, expect, it } from "vitest";

import { chooseToolbarPlace, roomAfterScroll, type ToolbarMeasure } from "./toolbar-place";

describe("where the hover toolbar floats", () => {
  const room = { toolbarHeight: 30, bottom: 900, keepClear: [] };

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
    expect(chooseToolbarPlace({ ...room, rowTop: 50, edge: 100 })).toBe(52);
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

  it("moves on with the list's scroll offset alone while it shows", () => {
    const port = { scrollTop: 3075, style: { scrollPaddingTop: "36px" } } as unknown as HTMLElement;
    const measure: ToolbarMeasure = {
      room: { ...room, rowTop: 123, edge: 121 },
      port,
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
