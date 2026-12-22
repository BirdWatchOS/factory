import { describe, expect, it } from "vitest";

import { changedAbove, replyToHold } from "./keep-on-prepend";

const head = (keys: string[], above = "/") => ({ above, keys });

describe("the reply held still when the list changes above the replies", () => {
  it("is not the old first reply, which the landing page changes (its gap, its group)", () => {
    // The 400 -> 600 load on the dev site: the old first reply was the first on screen.
    const before = head(["400", "401", "402"]);
    const after = head(["200", "201", "400", "401", "402"]);
    expect(replyToHold(before, after, ["400", "401", "402"])).toBe("401");
  });

  it("is the old first reply when it is all that shows", () => {
    expect(replyToHold(head(["400", "401"]), head(["399", "400", "401"]), ["400"])).toBe("400");
  });

  it("holds when the opening post lands with the oldest replies", () => {
    expect(
      replyToHold(head(["400", "401"]), head(["1", "400", "401"], "/opening"), ["400", "401"]),
    ).toBe("401");
  });

  it("holds any reply on screen when only what sits above them changes", () => {
    expect(replyToHold(head(["400", "401"]), head(["400", "401"], "retry/"), ["400"])).toBe("400");
  });

  it("does nothing when nothing changed above the replies", () => {
    expect(replyToHold(head(["400", "401"]), head(["400", "401", "402"]), ["401"])).toBeNull();
  });

  it("leaves pages let go from the top, and new windows, to their own code", () => {
    // Trimmed: the old first reply is gone.
    expect(replyToHold(head(["1", "2", "3"]), head(["3"]), ["3"])).toBeNull();
    // Jumped to another window, or another thread.
    expect(replyToHold(head(["1", "2"]), head(["8", "9"]), ["8"])).toBeNull();
    // The first page of a thread.
    expect(replyToHold(head([]), head(["1", "2"]), [])).toBeNull();
  });

  it("only holds replies that were on screen and are still loaded", () => {
    expect(
      replyToHold(head(["400", "401"]), head(["399", "400", "401"]), ["root", "400", "401"]),
    ).toBe("401");
    expect(replyToHold(head(["400", "401"]), head(["399", "400", "401"]), ["root"])).toBeNull();
  });
});

describe("whether the list changed above its replies", () => {
  it("is true for older replies landing and for a change above the replies", () => {
    expect(changedAbove(head(["400", "401"]), head(["399", "400", "401"]))).toBe(true);
    expect(changedAbove(head(["400"]), head(["400"], "retry/"))).toBe(true);
  });

  it("is false for newer replies, pages let go from the top and new windows", () => {
    expect(changedAbove(head(["400"]), head(["400", "401"]))).toBe(false);
    expect(changedAbove(head(["1", "2", "3"]), head(["3"]))).toBe(false);
    expect(changedAbove(head(["1", "2"]), head(["8", "9"]))).toBe(false);
    expect(changedAbove(head([]), head(["1"]))).toBe(false);
  });

  // KeepOnPrepend then measures the rows on screen itself: the scroller's list can still be empty.
  it("can change while the scroller's list of items on screen names no reply", () => {
    const before = head(["400", "401"]);
    const after = head(["399", "400", "401"]);
    expect(changedAbove(before, after)).toBe(true);
    expect(replyToHold(before, after, [])).toBeNull();
    expect(replyToHold(before, after, ["400", "401"])).toBe("401");
  });
});
