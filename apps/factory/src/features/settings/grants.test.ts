import { describe, expect, it } from "vitest";

import { channelScopeText, formatGrants, parseGrants } from "./grants";

describe("parseGrants", () => {
  it("accepts grants limited to the task scope", () =>
    expect(parseGrants("~tasks read post")).toEqual([
      { channel: "~tasks", can: ["read", "post"] },
    ]));
  it("reads one line per channel", () => {
    expect(parseGrants("* read post\neng/ read post label")).toEqual([
      { channel: "*", can: ["read", "post"] },
      { channel: "eng/", can: ["read", "post", "label"] },
    ]);
  });

  it("accepts commas and colons, skips blank lines, and orders permissions", () => {
    expect(parseGrants("\n  ops: post, read  \n\n")).toEqual([
      { channel: "ops", can: ["read", "post"] },
    ]);
  });

  it("merges repeated channels", () => {
    expect(parseGrants("eng read\neng manage")).toEqual([
      { channel: "eng", can: ["read", "manage"] },
    ]);
  });

  it("names the line with a bad permission", () => {
    expect(() => parseGrants("* read\neng write")).toThrow(
      'Line 2: "write" is not a permission. Use read, post, react, label, manage.',
    );
  });

  it("refuses a bad channel and a channel without permissions", () => {
    expect(() => parseGrants("Eng read")).toThrow('"Eng" is not a channel.');
    expect(() => parseGrants("eng")).toThrow("give at least one permission for eng.");
  });

  it("needs at least one line", () => {
    expect(() => parseGrants("  \n ")).toThrow("Give at least one line, such as: * read post");
  });

  it("round-trips with formatGrants", () => {
    const text = "* read\ndb/storage react label";
    expect(formatGrants(parseGrants(text))).toBe(text);
  });
});

describe("channelScopeText", () => {
  it("describes the three kinds of scope", () => {
    expect(channelScopeText("*")).toBe("Every channel");
    expect(channelScopeText("~tasks")).toBe("Tasks");
    expect(channelScopeText("eng")).toBe("#eng");
    expect(channelScopeText("eng/")).toBe("#eng and below");
  });
});
