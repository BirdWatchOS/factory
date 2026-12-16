import { describe, expect, it } from "vitest";

import { previewSummary, previewText } from "./preview-text";

describe("previewText", () => {
  it("summarizes task #17's checklist", () => {
    const text =
      "Claimed. Plan:\n\n- [x] Swap the list behind the flag\n- [ ] Size cache keyed by message id\n- [ ] Restore scroll on prepend\n- [ ] Measure on a 5k-message channel";
    expect(previewText(text)).toBe("Claimed. Plan · 1 of 4 done");
  });
  it("joins plain bullet items", () => {
    expect(previewText("- One\n- Two")).toBe("One · Two");
  });
  it("joins ordered items", () => {
    expect(previewText("1. One\n2. Two")).toBe("One · Two");
  });
  it("names the header cells and counts body rows", () => {
    expect(previewText("| Name |\n| --- |\n| One |\n| Two |")).toBe("Table: Name · 2 rows");
    expect(previewText("| Metric | Before |\n| --- | --- |\n| p95 | 4.2 s |")).toBe(
      "Table: Metric, Before · 1 row",
    );
  });
  it("uses the first line of fenced code", () => {
    expect(previewText("```ts\nconst one = 1;\nconst two = 2;\n```")).toBe("const one = 1;");
  });
  it("keeps inline code text", () => {
    expect(previewText("Use `item_id` here")).toBe("Use item_id here");
  });
  it("removes bold, italic and strike marks", () => {
    expect(previewText("**Bold** *italic* ~~old~~")).toBe("Bold italic old");
  });
  it("uses link text, including reference links", () => {
    expect(
      previewText("[Read](https://example.com) [more][ref]\n\n[ref]: https://example.com"),
    ).toBe("Read more");
  });
  it("uses image alt text", () => {
    expect(previewText("![A chart](https://example.com/chart.png)")).toBe("A chart");
  });
  it("ends a block with a period before the next one, unless it already has punctuation", () => {
    expect(previewText("# Heading\n\nParagraph\n\n> Quote\n>\n> Second paragraph")).toBe(
      "Heading. Paragraph. Quote. Second paragraph",
    );
    expect(previewText("Repro steps:\n\nOpen it.\n\nThe draft is gone\n\nRepro rate 3/5")).toBe(
      "Repro steps: Open it. The draft is gone. Repro rate 3/5",
    );
  });
  it("collapses whitespace", () => {
    expect(previewText("  One   two\nthree  \n four\n\nFive  ")).toBe("One two three four. Five");
  });
  it("preserves mentions next to punctuation and inside lists byte for byte", () => {
    expect(
      previewText(
        "Hello @[user:avery]!\n\n- Ask @[user:toan+claude], please\n- @[user:under_score]",
      ),
    ).toBe("Hello @[user:avery]! Ask @[user:toan+claude], please · @[user:under_score]");
  });
  it("protects mention references and escapes from Markdown parsing", () => {
    expect(previewText("@[user:a\\_b] @[user:avery]\n\n[user:avery]: https://example.com")).toBe(
      "@[user:a\\_b] @[user:avery]",
    );
    expect(previewText("\uE000 @[user:avery]")).toBe("\uE000 @[user:avery]");
  });
  it("counts only task items in a mixed list", () => {
    expect(previewText("- Note\n- [x] Done\n- [ ] Next")).toBe(
      "Note · ☑ Done · ☐ Next · 1 of 2 done",
    );
  });
  it("handles empty input", () => {
    expect(previewText("")).toBe("");
  });
});

describe("previewSummary", () => {
  it("exposes task-only list counts", () => {
    expect(previewSummary("Plan:\n\n- [x] Done\n- [ ] Next")).toEqual({
      text: "Plan · 1 of 2 done",
      tasks: { done: 1, total: 2 },
    });
  });
  it("summarizes a list without lead text", () => {
    expect(previewSummary("- [x] Done\n- [ ] Next")).toEqual({
      text: "1 of 2 done",
      tasks: { done: 1, total: 2 },
    });
  });
  it("sums counts across task-only lists", () => {
    expect(previewSummary("- [x] Done\n\nNext:\n\n- [ ] Later")).toEqual({
      text: "1 of 1 done. Next · 0 of 1 done",
      tasks: { done: 1, total: 2 },
    });
  });
  it("does not expose counts for a mixed list", () => {
    expect(previewSummary("- Note\n- [x] Done\n- [ ] Next")).toEqual({
      text: "Note · ☑ Done · ☐ Next · 1 of 2 done",
      tasks: null,
    });
  });
  it("returns null counts without a list", () => {
    expect(previewSummary("Hello @[user:avery]")).toEqual({
      text: "Hello @[user:avery]",
      tasks: null,
    });
  });
});
