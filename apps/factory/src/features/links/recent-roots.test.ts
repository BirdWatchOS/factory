import { describe, expect, it } from "vitest";

import { RECENT_KEPT, withOpened } from "./recent-roots";

describe("recently opened roots", () => {
  it("puts the opened root first, once, and keeps the newest few", () => {
    expect(withOpened([], "5")).toEqual(["5"]);
    expect(withOpened(["5", "7", "9"], "9")).toEqual(["9", "5", "7"]);
    const full = Array.from({ length: RECENT_KEPT }, (_, i) => String(i + 1));
    const next = withOpened(full, "99");
    expect(next).toHaveLength(RECENT_KEPT);
    expect(next[0]).toBe("99");
    expect(next).not.toContain(String(RECENT_KEPT));
  });
});
