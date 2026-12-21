import { describe, expect, it } from "vitest";

import { RECENT_KEPT, recentKey, withOpened } from "./recent-roots";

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

  it("keeps one list per person and board, so the next person to sign in sees none of it", () => {
    expect(recentKey("user:maya", "main")).not.toBe(recentKey("user:bo", "main"));
    expect(recentKey("user:maya", "main")).not.toBe(recentKey("user:maya", "other"));
    expect(recentKey("user:maya", "main")).toBe(recentKey("user:maya", "main"));
  });
});
