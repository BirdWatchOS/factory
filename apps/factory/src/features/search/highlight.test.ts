import { describe, expect, it } from "vitest";

import { highlightParts, queryWords } from "./highlight";

describe("queryWords", () => {
  it("drops short words, # and @, and repeats", () => {
    expect(queryWords("#eng a Deploy deploy @toan")).toEqual(["deploy", "toan", "eng"]);
  });
});

describe("highlightParts", () => {
  it("marks every match, ignoring case", () => {
    expect(highlightParts("Deploy failed; redeploy now", "deploy")).toEqual([
      { start: 0, text: "Deploy", match: true },
      { start: 6, text: " failed; re", match: false },
      { start: 17, text: "deploy", match: true },
      { start: 23, text: " now", match: false },
    ]);
  });

  it("treats regular expression characters as text", () => {
    expect(highlightParts("a (b) c", "(b)")).toEqual([
      { start: 0, text: "a ", match: false },
      { start: 2, text: "(b)", match: true },
      { start: 5, text: " c", match: false },
    ]);
  });

  it("returns the text whole when nothing can match", () => {
    expect(highlightParts("hello", "x")).toEqual([{ start: 0, text: "hello", match: false }]);
  });
});
