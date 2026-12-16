import { describe, expect, it } from "vitest";

import { q } from "~/data/queries";

import { activityTitleQuery } from "./queries";

describe("activityTitleQuery", () => {
  it("skips board events instead of subscribing to message 0", () => {
    expect(activityTitleQuery("main", null, null).queryKey[2]).toBe("skip");
  });

  it("skips threads whose title is already known, including an empty title", () => {
    expect(activityTitleQuery("main", "17", "Deploy").queryKey[2]).toBe("skip");
    expect(activityTitleQuery("main", "17", "").queryKey[2]).toBe("skip");
  });

  it("shares the thread view's cache when a title is missing", () => {
    expect(activityTitleQuery("main", "17", null).queryKey).toEqual(
      q.thread("main", "17").queryKey,
    );
  });
});
