import { describe, expect, it } from "vitest";

import { fileUrl } from "./file-urls";

describe("file addresses", () => {
  it("carry the session's file tag, so a new session never reuses an old one's copies", () => {
    expect(fileUrl("att_1", { preview: "1" }, "a1b2")).toBe("/api/files/att_1?preview=1&s=a1b2");
    expect(fileUrl("att_1", {}, "a1b2")).toBe("/api/files/att_1?s=a1b2");
    expect(fileUrl("att_1", { preview: "1" }, "c3d4")).not.toBe(
      fileUrl("att_1", { preview: "1" }, "a1b2"),
    );
  });

  it("stay as they were before the session is known", () => {
    expect(fileUrl("att_1", { preview: "1" }, "")).toBe("/api/files/att_1?preview=1");
    expect(fileUrl("att 1", {}, "")).toBe("/api/files/att%201");
  });
});
