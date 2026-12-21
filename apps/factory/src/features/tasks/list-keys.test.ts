import { describe, expect, it } from "vitest";

import { focusedRowIndex } from "./list-keys";

/** A fake element: what it contains, and the row it sits in. */
function node(name: string, inside: string[] = [], item?: { contains: (e: unknown) => boolean }) {
  const self = {
    name,
    contains: (other: unknown) =>
      other === self || inside.includes((other as { name: string }).name),
    closest: () => item ?? null,
  };
  return self as unknown as HTMLElement;
}

describe("focusedRowIndex", () => {
  it("finds the row from its link, or from a menu button beside the link in the same row", () => {
    const trigger = node("status-5");
    const rowItem = { contains: (e: unknown) => e === trigger };
    const rows = [node("link-1"), node("link-5", [], rowItem as never), node("link-6")];
    expect(focusedRowIndex(rows, rows[2]!)).toBe(2);
    // After P then 2 on the fifth row, focus is on its priority button: j goes on from there.
    expect(focusedRowIndex(rows, trigger)).toBe(1);
    expect(focusedRowIndex(rows, node("elsewhere"))).toBe(-1);
    expect(focusedRowIndex(rows, null)).toBe(-1);
  });
});
