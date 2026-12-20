import { describe, expect, it } from "vitest";

import { highlightParts, queryWords } from "./highlight";

describe("queryWords", () => {
  it("drops short words, # and @, and repeats", () => {
    expect(queryWords("#eng a Deploy deploy @toan")).toEqual(["deploy", "toan", "eng"]);
  });

  it("follows the search language: phrases count, exclusions don't, stars go", () => {
    expect(queryWords('"deploy failed" -staging -"dry run" kube* foo-bar - "open')).toEqual([
      "deploy",
      "failed",
      "kube",
      "open",
      "foo",
      "bar",
    ]);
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

  it("splits the query at punctuation, as the server does", () => {
    expect(highlightParts("see reads.ts (bc)", "reads.ts (bc)")).toEqual([
      { start: 0, text: "see ", match: false },
      { start: 4, text: "reads", match: true },
      { start: 9, text: ".", match: false },
      { start: 10, text: "ts", match: true },
      { start: 12, text: " (", match: false },
      { start: 14, text: "bc", match: true },
      { start: 16, text: ")", match: false },
    ]);
  });

  it("preserves literal angle brackets in server plain-text excerpts", () => {
    expect(highlightParts("Use <Widget> here", "widget")).toEqual([
      { start: 0, text: "Use <", match: false },
      { start: 5, text: "Widget", match: true },
      { start: 11, text: "> here", match: false },
    ]);
  });

  it("returns the text whole when nothing can match", () => {
    expect(highlightParts("hello", "x")).toEqual([{ start: 0, text: "hello", match: false }]);
  });
});
