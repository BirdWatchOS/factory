import { describe, expect, it } from "vitest";

import { chooseToolbarPlace } from "./toolbar-place";

describe("where the hover toolbar floats, from the room above the row", () => {
  const row = { rowHeight: 60, toolbarHeight: 30 };

  it("rises above the row when the whole toolbar fits under the list's top edge", () => {
    expect(chooseToolbarPlace({ ...row, rowTop: 200, edge: 100 })).toBe("above");
    // Its lower 2px overlap the row.
    expect(chooseToolbarPlace({ ...row, rowTop: 128, edge: 100 })).toBe("above");
  });

  it("sits 12px above the row's top when only that much room is left", () => {
    expect(chooseToolbarPlace({ ...row, rowTop: 127, edge: 100 })).toBe("top");
    expect(chooseToolbarPlace({ ...row, rowTop: 112, edge: 100 })).toBe("top");
  });

  it("drops inside the row, just under the covered band, for the topmost row on screen", () => {
    // The row's top touches the edge (a reply right under the context strip).
    expect(chooseToolbarPlace({ ...row, rowTop: 100, edge: 100 })).toBe(2);
    expect(chooseToolbarPlace({ ...row, rowTop: 105, edge: 100 })).toBe(2);
    // The row's top is 20px under the strip: the toolbar starts 2px under the strip.
    expect(chooseToolbarPlace({ ...row, rowTop: 80, edge: 100 })).toBe(22);
  });

  it("never leaves the row's bottom for a row mostly hidden under the band", () => {
    expect(chooseToolbarPlace({ ...row, rowTop: 50, edge: 100 })).toBe(30);
    expect(chooseToolbarPlace({ rowHeight: 20, toolbarHeight: 30, rowTop: 100, edge: 100 })).toBe(
      2,
    );
  });
});
