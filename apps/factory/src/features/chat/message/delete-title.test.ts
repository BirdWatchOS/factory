import { describe, expect, it } from "vitest";

import { deleteMessageTitle } from "./delete-title";

describe("deleteMessageTitle", () => {
  it("names the files that go with the message", () => {
    expect(deleteMessageTitle({ id: "12", author: null, files: [] })).toBe("Delete message #12?");
    expect(deleteMessageTitle({ id: "12", author: null, files: [{ name: "report.pdf" }] })).toBe(
      "Delete message #12 and report.pdf?",
    );
    expect(
      deleteMessageTitle({
        id: "12",
        author: "Maya",
        files: [{ name: "a.png" }, { name: "b.png" }, { name: "c.log" }],
      }),
    ).toBe("Delete message #12 by Maya and its 3 files?");
  });
});
