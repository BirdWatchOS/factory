import { describe, expect, it } from "vitest";

import { asYouType } from "./queries";

describe("asYouType", () => {
  it.each([
    ["deploy fa", "deploy fa*"],
    ["deploy", "deploy*"],
    ["src/li", "src/li*"],
    ["deploy ", "deploy "],
    ['"deploy fa', '"deploy fa'],
    ['"deploy fa"', '"deploy fa"'],
    ["deploy -fa", "deploy -fa"],
    ["depl*", "depl*"],
    ["deploy x", "deploy x"],
    ["reads.", "reads."],
    ["", ""],
  ])("%j becomes %j", (text, sent) => {
    expect(asYouType(text)).toBe(sent);
  });
});
