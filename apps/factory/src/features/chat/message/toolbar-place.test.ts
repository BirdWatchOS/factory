import { describe, expect, it } from "vitest";

import {
  chooseToolbarPlace,
  CLEAR_CONTROLS,
  rowTooltipSide,
  MAX_DROP_PX,
  roomAfterScroll,
  type ToolbarMeasure,
} from "./toolbar-place";

describe("where the hover toolbar floats", () => {
  const room = {
    rowHeight: 200,
    toolbarHeight: 30,
    bottom: 900,
    nameLine: null,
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

  it("rises above a thread's opening post, which leaves room above itself for it", () => {
    // The list's 12px top padding and the opening post's room: 32px from the sm breakpoint for a
    // 30px toolbar, 36px on phones for a 34px one.
    expect(chooseToolbarPlace({ ...room, rowTop: 132, edge: 100 })).toBe("above");
    expect(chooseToolbarPlace({ ...room, toolbarHeight: 34, rowTop: 136, edge: 100 })).toBe(
      "above",
    );
  });

  it("keeps the opening post's toolbar on the post's top edge, never over its name line or text", () => {
    // Thread 164 at 1280 by 900: the list's top at 63px, the post 32px under it at the start.
    const post = {
      ...room,
      rowHeight: 68,
      edge: 63,
      first: true,
      nameLine: { top: 4, bottom: 24 },
    };
    expect(chooseToolbarPlace({ ...post, rowTop: 95 })).toBe("above");
    // Scrolled 5px and 15px: the room above shows, too short for the whole toolbar. It stays
    // there, and the list's top edge cuts off the rest of it, instead of dropping onto the first
    // text line.
    expect(chooseToolbarPlace({ ...post, rowTop: 90 })).toBe("above");
    expect(chooseToolbarPlace({ ...post, rowTop: 80 })).toBe("above");
    // Half of it shows, just enough to click its buttons.
    expect(chooseToolbarPlace({ ...post, rowTop: 76 })).toBe("above");
    // A code block's Download and Copy under the toolbar's span do not move it either.
    const buttons = { top: 55, bottom: 79 };
    expect(chooseToolbarPlace({ ...post, rowTop: 80, keepClear: [buttons] })).toBe("above");
    // Scrolled 20px: under half of it would show, a strip too thin to click. Out of sight.
    expect(chooseToolbarPlace({ ...post, rowTop: 75 })).toBe("hidden");
    // The post's top is under the list's top edge: the toolbar stays on it, out of sight.
    expect(chooseToolbarPlace({ ...post, rowTop: 61 })).toBe("hidden");
    expect(chooseToolbarPlace({ ...post, rowTop: 30 })).toBe("hidden");
    // Focus in it, or one of its menus open: it stays in sight, as on any other row.
    expect(chooseToolbarPlace({ ...post, rowTop: 30, held: true })).toBe(35);
    // Any other row with the same room still moves past its name line.
    expect(chooseToolbarPlace({ ...post, first: false, rowTop: 75 })).toBe(26);
  });

  it("drops below the row's name line when it would cover the name or the time", () => {
    // A row 12px under the list's top, the name line 4-24px down.
    const nameLine = { top: 4, bottom: 24 };
    expect(chooseToolbarPlace({ ...room, rowTop: 112, edge: 100, nameLine })).toBe(26);
    // A name line that ends left of the toolbar does not move it.
    expect(chooseToolbarPlace({ ...room, rowTop: 112, edge: 100 })).toBe(-10);
  });

  it("keeps clear of the name line first when it cannot also clear the controls below it", () => {
    // An opening post with a code block, 12px under the list's top: past the name line (4-24px)
    // and the block's Download and Copy (55-79px) it would drop 91px. It clears the name line and
    // the time, over the top of the buttons, instead of staying over the time.
    const nameLine = { top: 4, bottom: 24 };
    const buttons = { top: 55, bottom: 79 };
    expect(
      chooseToolbarPlace({ ...room, rowTop: 112, edge: 100, nameLine, keepClear: [buttons] }),
    ).toBe(26);
  });

  it("moves past an image's own hover actions", () => {
    // A top row that starts with an image, 10px under the strip: the image's Copy link to message
    // sits 8-40px down. The 34px toolbar moves past it, onto the image.
    const imageActions = { top: 8, bottom: 40 };
    expect(
      chooseToolbarPlace({
        ...room,
        toolbarHeight: 34,
        rowHeight: 300,
        rowTop: 110,
        edge: 100,
        keepClear: [imageActions],
      }),
    ).toBe(42);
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

  it("measures an image's and a file card's hover actions as controls to keep clear of", () => {
    expect(CLEAR_CONTROLS).toContain('[data-attachment-actions] :is(button, a, [role="button"])');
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

  it("opens the row's tooltips away from the toolbar", () => {
    // Above the row or out of sight: the time's or a mention's tooltip opens below it, so moving
    // up from it reaches the toolbar's buttons, not the tooltip.
    expect(rowTooltipSide("above")).toBe("bottom");
    expect(rowTooltipSide("hidden")).toBe("bottom");
    expect(rowTooltipSide(-25)).toBe("bottom");
    // Moved down past the name line: above it.
    expect(rowTooltipSide(26)).toBe("top");
  });
});
