import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { filesVersion } from "./files-version.ts";

describe("filesVersion", () => {
  const files = { "b.ts": "two", "a.ts": "one" };

  it("hashes each sorted path and content, then extra, and keeps 16 hex characters", () => {
    const expected = createHash("sha256")
      .update("a.ts\0one\0b.ts\0two\0extra")
      .digest("hex")
      .slice(0, 16);
    expect(filesVersion(files, "extra")).toBe(expected);
  });

  it("does not depend on key order", () => {
    expect(filesVersion({ "a.ts": "one", "b.ts": "two" }, "x")).toBe(filesVersion(files, "x"));
  });

  it("changes with a file, a path or extra", () => {
    const version = filesVersion(files, "x");
    expect(filesVersion({ ...files, "b.ts": "three" }, "x")).not.toBe(version);
    expect(filesVersion({ "a.ts": "one", "c.ts": "two" }, "x")).not.toBe(version);
    expect(filesVersion(files, "y")).not.toBe(version);
  });
});
