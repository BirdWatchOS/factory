import { describe, expect, it } from "vitest";

import { asYouType } from "./queries";

describe("asYouType", () => {
  it.each([
    ["deploy fa", "deploy fa*"],
    ["deploy", "deploy*"],
    ["src/li", "src/li*"],
    ["deploy ", "deploy*"],
    ["  deploy  ", "deploy*"],
    ['"deploy fa', '"deploy fa'],
    ['"deploy fa"', '"deploy fa"'],
    ["deploy -fa", "deploy -fa"],
    ["depl*", "depl*"],
    ["deploy x", "deploy*"],
    ["deploy f", "deploy*"],
    ["deploy -", "deploy*"],
    ["deploy -f", "deploy*"],
    ["deploy 1", "deploy 1"],
    ["filler 2", "filler 2"],
    ["second line 2", "second line 2"],
    ["deploy -1", "deploy*"],
    ['"deploy now" f', '"deploy now"'],
    ["x", "x"],
    ["reads.", "reads."],
    ["", ""],
  ])("%j becomes %j", (text, sent) => {
    expect(asYouType(text)).toBe(sent);
  });

  it.each([
    ["e2e-dm link B", "e2e-dm link B"],
    ["deploy f", "deploy f"],
    ["deploy fa", "deploy fa*"],
    ["deploy -f", "deploy*"],
    ["deploy -", "deploy*"],
  ])("for the link picker, %j becomes %j", (text, sent) => {
    expect(asYouType(text, { keepShortWord: true })).toBe(sent);
  });

  it("never sends more than the server's 200 characters", () => {
    const long = `${"a".repeat(150)} ${"b".repeat(60)}`;
    expect(asYouType(long)).toBe(long.slice(0, 200));
    expect(asYouType("a".repeat(199))).toBe(`${"a".repeat(199)}*`);
    expect(asYouType("a".repeat(200))).toBe("a".repeat(200));
    expect(asYouType(`${"a".repeat(198)} b c`)).toBe(`${"a".repeat(198)}*`);
  });
});
