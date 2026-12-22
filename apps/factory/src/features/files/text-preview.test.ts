import { describe, expect, it } from "vitest";

import {
  BODY_PADDING_PX,
  fenced,
  fenceFor,
  hasFooter,
  headLines,
  LINE_PX,
  MAX_LINES,
  moreText,
  reservedHeight,
  reservedLines,
} from "./text-preview";

describe("the reserved body", () => {
  it("holds the stored line count, at most 12, and 12 when unknown", () => {
    expect(reservedLines(3)).toBe(3);
    expect(reservedLines(12)).toBe(12);
    expect(reservedLines(40)).toBe(12);
    expect(reservedLines(null)).toBe(12);
    expect(reservedLines(0)).toBe(1);
    expect(reservedHeight(3)).toBe(3 * LINE_PX + 2 * BODY_PADDING_PX);
    expect(reservedHeight(null)).toBe(12 * LINE_PX + 2 * BODY_PADDING_PX);
  });

  it("keeps a footer row only when the file may be longer than 12 lines", () => {
    expect(hasFooter(3)).toBe(false);
    expect(hasFooter(12)).toBe(true);
    expect(hasFooter(null)).toBe(true);
    // A file that wraps long lines can overflow with fewer than 12.
    expect(hasFooter(3, true)).toBe(true);
  });
});

describe("the fence", () => {
  it("is longer than any run of backticks in the text", () => {
    expect(fenceFor("plain")).toBe("```");
    expect(fenceFor("a ``` b")).toBe("````");
    expect(fenceFor("`````")).toBe("``````");
    expect(fenced(["const a = `x`;", "```"], "ts")).toBe("````ts\nconst a = `x`;\n```\n````");
  });
});

describe("headLines", () => {
  it("keeps a whole short file", () => {
    expect(headLines("one\ntwo\n", true)).toEqual({ lines: ["one", "two"], more: false });
    expect(headLines("a\r\nb", true)).toEqual({ lines: ["a", "b"], more: false });
  });

  it("drops the cut-off last line of a longer file", () => {
    expect(headLines("one\ntwo\nthr", false)).toEqual({ lines: ["one", "two"], more: true });
  });

  it("keeps at most 200 lines", () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    const head = headLines(text, true);
    expect(head.lines).toHaveLength(MAX_LINES);
    expect(head.more).toBe(true);
    expect(moreText(head.lines.length, 1_258_291)).toBe("Showing the first 200 lines of 1.2 MB");
  });
});
