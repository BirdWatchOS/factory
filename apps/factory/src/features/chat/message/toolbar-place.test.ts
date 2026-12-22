import { describe, expect, it } from "vitest";

import {
  chooseToolbarPlace,
  CLEAR_CONTROLS,
  nameLineTip,
  type NameLineRoom,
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

  it("keeps the opening post's toolbar on its name line's empty right side while the name line shows", () => {
    // Thread 164 at 1280 by 900: the list's top at 63px; the name line 4-24px down the post, its
    // time ending where the toolbar's span begins (1086px), the first text line from 25px.
    const header: NameLineRoom = {
      band: { top: 4, bottom: 24 },
      clear: true,
      tipTop: 7,
      start: 963,
      end: 1086,
      toolbarLeft: 1086,
    };
    const post = { ...room, rowHeight: 68, edge: 63, first: true, header };
    expect(chooseToolbarPlace({ ...post, rowTop: 95 })).toBe("above");
    // Scrolled 20px: at the top right of what shows, whole, its bottom above the first text line.
    expect(chooseToolbarPlace({ ...post, rowTop: 75 })).toBe(-10);
    // Scrolled 30px and 50px: its bottom stays on the name line's bottom, never over the text,
    // and the list's top edge cuts off the rest.
    expect(chooseToolbarPlace({ ...post, rowTop: 65 })).toBe(-6);
    expect(chooseToolbarPlace({ ...post, rowTop: 45 })).toBe(-6);
    // The name line is out of sight: so is the toolbar.
    expect(chooseToolbarPlace({ ...post, rowTop: 39 })).toBe("hidden");
    expect(chooseToolbarPlace({ ...post, rowTop: 10 })).toBe("hidden");
    // When the time runs under the toolbar's span, it stays above the name line instead.
    const narrow = { ...post, header: { ...header, clear: false } };
    expect(chooseToolbarPlace({ ...narrow, rowTop: 76 })).toBe("above");
    expect(chooseToolbarPlace({ ...narrow, rowTop: 75 })).toBe("hidden");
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

  describe("the name line's tooltips", () => {
    // A reply in the thread panel at 1280: the name line 963-1086px, the time 7px down the row,
    // the toolbar 30px tall.
    const header: NameLineRoom = {
      band: { top: 4, bottom: 24 },
      clear: true,
      tipTop: 7,
      start: 963,
      end: 1086,
      toolbarLeft: 1200,
    };

    it("open above the time, ending at the name line's end, when that is clear of the toolbar", () => {
      expect(nameLineTip("above", { header, toolbarHeight: 30 })).toEqual({
        side: "top",
        align: "end",
      });
      // A toolbar moved down past the name line, or out of sight, is not in the way above.
      expect(
        nameLineTip(26, { header: { ...header, toolbarLeft: 1086 }, toolbarHeight: 30 }),
      ).toEqual({
        side: "top",
        align: "end",
      });
      expect(
        nameLineTip("hidden", { header: { ...header, toolbarLeft: 1000 }, toolbarHeight: 30 }),
      ).toEqual({ side: "top", align: "end" });
    });

    it("open beside the time, on the name's side, when one above would cover the toolbar", () => {
      // The toolbar begins where the time ends (1086px): never over its own text below, nor the
      // toolbar above.
      expect(
        nameLineTip("above", { header: { ...header, toolbarLeft: 1086 }, toolbarHeight: 30 }),
      ).toEqual({ side: "left", align: "end" });
      expect(
        nameLineTip(-10, { header: { ...header, toolbarLeft: 1086 }, toolbarHeight: 30 }),
      ).toEqual({ side: "left", align: "end" });
    });

    it("open above the toolbar on a phone, where there is no room beside the time", () => {
      // 375px wide: the name line 67-190px, the toolbar 34px tall from 157px.
      const phone = { ...header, start: 67, end: 190, toolbarLeft: 157 };
      // The toolbar's top is 32px above the row's: the tooltip ends 2px above it.
      expect(nameLineTip("above", { header: phone, toolbarHeight: 34 })).toEqual({
        side: "top",
        align: "end",
        sideOffset: 41,
      });
    });
  });
});
