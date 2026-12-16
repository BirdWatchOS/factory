import { describe, expect, it } from "vitest";

import { oneLineTitle } from "./title";

const ls = String.fromCodePoint(0x2028);
const ps = String.fromCodePoint(0x2029);
const c1 = (code: number) => String.fromCodePoint(code);

describe("oneLineTitle", () => {
  it("turns line breaks, tabs and Unicode separators into spaces", () => {
    expect(oneLineTitle(`One\r\nTwo\nThree\tFour${ls}Five${ps}Six`)).toBe(
      "One Two Three Four Five Six",
    );
  });
  it("drops C0 and C1 control characters", () => {
    expect(oneLineTitle(`A${c1(0)}B${c1(7)}C${c1(0x7f)}D${c1(0x85)}E${c1(0x9f)}F`)).toBe("ABCDEF");
  });
  it("leaves ordinary text, emoji and accents alone", () => {
    expect(oneLineTitle("Ship v0.4 — café 🚀")).toBe("Ship v0.4 — café 🚀");
  });
  it("passes the server's one-line rule", () => {
    const cleaned = oneLineTitle(`a${ls}b${c1(0x85)}c\td`);
    expect(/[\u{0}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}]/u.test(cleaned)).toBe(false);
  });
});
