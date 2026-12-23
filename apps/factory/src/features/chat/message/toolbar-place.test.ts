import { describe, expect, it } from "vitest";

import {
  chooseToolbarPlace,
  CLEAR_CONTROLS,
  fitOnNameLine,
  FULL_TOOLBAR,
  nameLineTip,
  type NameLineRoom,
  placeRow,
  rowTooltipSide,
  MAX_DROP_PX,
  roomAfterScroll,
  type ToolbarMeasure,
  toolbarShape,
  type ToolbarWidths,
} from "./toolbar-place";

/**
 * The thread panel at 1280 by 900, from the sm breakpoint: the whole toolbar in a thread is three
 * quick reactions, Add reaction, Copy link and More actions, 24px buttons 2px apart in a 2px
 * padding and a 1px border, 160px wide, 8px from the row's end at 1254px: it begins at 1086px.
 */
const panel: ToolbarWidths = { rowEnd: 1254, width: 160, reaction: 26, reactions: 3 };

/** An opening post's name line in that panel, from 963px to `end`. */
function nameLine(end: number): NameLineRoom {
  return {
    band: { top: 4, bottom: 24 },
    tipTop: 7,
    start: 963,
    end,
    toolbarLeft: 1086,
    fit: fitOnNameLine(panel, end),
  };
}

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

  it("fits the opening post's toolbar beside its name line: closer to the end, then shorter", () => {
    // It keeps 4px clear past the time, at any width. Thread 164: the time ends where the whole
    // toolbar begins, so it moves 4px closer to the row's end.
    expect(fitOnNameLine(panel, 1086)).toEqual({ end: 4, drop: 0, left: 1090 });
    // The time ends 4px under the whole toolbar: it moves to the row's end and fits whole.
    expect(fitOnNameLine(panel, 1090)).toEqual({ end: 0, drop: 0, left: 1094 });
    // 2px further, the whole toolbar still fits with 2px clear, rather than one quick reaction
    // less.
    expect(fitOnNameLine(panel, 1092)).toEqual({ end: 0, drop: 0, left: 1094 });
    // Thread 140: the time ends at 1094px, 8px under the whole toolbar, which fit there only with
    // its border touching the time. One quick reaction less, at its usual gap from the row's end.
    expect(fitOnNameLine(panel, 1094)).toEqual({ end: 8, drop: 1, left: 1112 });
    // A longer name, a two-digit hour or "(edited)": one or two quick reactions less, keeping what
    // it can of its gap from the row's end.
    expect(fitOnNameLine(panel, 1110)).toEqual({ end: 6, drop: 1, left: 1114 });
    expect(fitOnNameLine(panel, 1130)).toEqual({ end: 8, drop: 2, left: 1138 });
    // At phone width (thread 164 at 375): the time ends at 190px, and the whole toolbar fits only
    // at the row's very end, its border touching the time. It keeps 4px clear instead (2px would
    // not be enough either), with one quick reaction less.
    const phone: ToolbarWidths = { rowEnd: 367, width: 177, reaction: 30, reactions: 3 };
    const fit = fitOnNameLine(phone, 190)!;
    expect(fit.drop).toBe(1);
    expect(fit.left - 190).toBeGreaterThanOrEqual(4);
    // Even with no quick reactions it would cover the time: none fits.
    expect(fitOnNameLine(panel, 1180)).toBeNull();
    // A viewer who cannot react has no quick reactions to leave out.
    expect(fitOnNameLine({ ...panel, width: 82, reactions: 0 }, 1180)).toBeNull();
    expect(fitOnNameLine({ ...panel, width: 82, reactions: 0 }, 1160)).toEqual({
      end: 8,
      drop: 0,
      left: 1164,
    });
  });

  it("keeps the opening post's toolbar on its name line's empty right side while the name line shows", () => {
    // Thread 164 at 1280 by 900: the list's top at 63px; the name line 4-24px down the post, the
    // first text line from 25px.
    const post = { ...room, rowHeight: 68, edge: 63, first: true, header: nameLine(1086) };
    expect(chooseToolbarPlace({ ...post, rowTop: 95 })).toBe("above");
    // Scrolled 20px: at the top right of what shows, whole, its bottom above the first text line.
    expect(chooseToolbarPlace({ ...post, rowTop: 75 })).toBe(-10);
    // Scrolled 30px and 40px: its bottom stays on the name line's bottom, never over the text,
    // and the list's top edge cuts off the rest.
    expect(chooseToolbarPlace({ ...post, rowTop: 65 })).toBe(-6);
    expect(chooseToolbarPlace({ ...post, rowTop: 55 })).toBe(-6);
    // Half of it shows (15px), with 15px of the name line.
    expect(chooseToolbarPlace({ ...post, rowTop: 54 })).toBe(-6);
    // Less than half: a strip too thin to click, over a name line cut off too. Out of sight.
    expect(chooseToolbarPlace({ ...post, rowTop: 53 })).toBe("hidden");
    expect(chooseToolbarPlace({ ...post, rowTop: 41 })).toBe("hidden");
    expect(chooseToolbarPlace({ ...post, rowTop: 10 })).toBe("hidden");
  });

  it("keeps thread 140's toolbar in sight from 20px to 30px of scroll, beside its time", () => {
    // Thread 140 at 1280: the time ends at 1094px, under the whole toolbar's span.
    const header = nameLine(1094);
    const post = { ...room, rowHeight: 68, edge: 63, first: true, header };
    for (const rowTop of [75, 70, 65]) {
      const placed = placeRow({ ...post, rowTop });
      expect(typeof placed.place).toBe("number");
      expect(placed.shape).toEqual({ end: 8, drop: 1 });
    }
    // Above the post it is whole, at its usual place.
    expect(placeRow({ ...post, rowTop: 95 }).shape).toEqual(FULL_TOOLBAR);
    // A name line too long for any toolbar beside it: above the name line while half shows.
    const long = { ...post, header: nameLine(1180) };
    expect(chooseToolbarPlace({ ...long, rowTop: 76 })).toBe("above");
    expect(chooseToolbarPlace({ ...long, rowTop: 75 })).toBe("hidden");
    expect(toolbarShape("above", long)).toEqual(FULL_TOOLBAR);
    // Other rows are always whole.
    expect(toolbarShape(-10, { header, first: false })).toEqual(FULL_TOOLBAR);
  });

  it("keeps the opening post's fitted toolbar in sight and beside its name line while held", () => {
    const post = {
      ...room,
      rowHeight: 68,
      edge: 63,
      first: true,
      header: nameLine(1094),
      // Under the whole toolbar's span, but not under the fitted one's.
      nameLine: { top: 4, bottom: 24 },
      held: true,
    };
    expect(placeRow({ ...post, rowTop: 40 })).toMatchObject({
      place: 25,
      shape: { end: 8, drop: 1 },
    });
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
    // A reply in the thread panel at 1280, 200px down the window: the name line 963-1086px, the
    // time 7px down the row, the toolbar 30px tall.
    const header: NameLineRoom = {
      band: { top: 4, bottom: 24 },
      tipTop: 7,
      start: 963,
      end: 1086,
      toolbarLeft: 1200,
      fit: null,
    };
    const tip = (place: Parameters<typeof nameLineTip>[0], over: Partial<NameLineRoom> = {}) =>
      nameLineTip(place, { header: { ...header, ...over }, toolbarHeight: 30, rowTop: 200 });

    it("open above the time, ending at the name line's end, when that is clear of the toolbar", () => {
      expect(tip("above")).toEqual({ side: "top", align: "end" });
      // A toolbar moved down past the name line, or out of sight, is not in the way above.
      expect(tip(26, { toolbarLeft: 1086 })).toEqual({ side: "top", align: "end" });
      expect(tip("hidden", { toolbarLeft: 1000 })).toEqual({ side: "top", align: "end" });
    });

    it("end where the toolbar begins, never over the row's own name", () => {
      // The time ends where the toolbar begins (1086px): the tooltip above ends there too, beside
      // the toolbar, not over it nor over the author's name to the left.
      expect(tip("above", { toolbarLeft: 1086 })).toEqual({ side: "top", align: "end" });
      expect(tip(-10, { toolbarLeft: 1086 })).toEqual({ side: "top", align: "end" });
    });

    it("open above the toolbar when one above the time would cover it, where the window has room", () => {
      // The time runs under a toolbar level with it: lifted 2px above the toolbar's top.
      expect(tip(-10, { end: 1100, toolbarLeft: 1086 })).toEqual({
        side: "top",
        align: "end",
        sideOffset: 19,
      });
      // A row near the window's top: lifted, it would not fit, and Base UI would turn it onto
      // the text. Beside the time, on the name's side, instead.
      expect(
        nameLineTip(-10, {
          header: { ...header, end: 1100, toolbarLeft: 1086 },
          toolbarHeight: 30,
          rowTop: 20,
        }),
      ).toEqual({ side: "left", align: "end" });
    });

    it("open above the toolbar on a phone, where there is no room beside the time", () => {
      // 375px wide: the name line 67-190px, the toolbar 34px tall from 157px.
      const phone = { ...header, start: 67, end: 190, toolbarLeft: 157 };
      // The toolbar's top is 32px above the row's: the tooltip ends 2px above it.
      expect(nameLineTip("above", { header: phone, toolbarHeight: 34, rowTop: 200 })).toEqual({
        side: "top",
        align: "end",
        sideOffset: 41,
      });
      // Just under the panel's header, with no room above the toolbar nor beside the time: above
      // the time, never turned below it onto the text.
      expect(nameLineTip("above", { header: phone, toolbarHeight: 34, rowTop: 60 })).toEqual({
        side: "top",
        align: "end",
      });
    });

    it("go by the opening post's fitted toolbar on its name line", () => {
      // Thread 140: the toolbar moved to the row's end begins where the time ends (1094px).
      const post = { header: nameLine(1094), toolbarHeight: 30, rowTop: 60, first: true };
      expect(nameLineTip(-10, post)).toEqual({ side: "top", align: "end" });
    });
  });
});
