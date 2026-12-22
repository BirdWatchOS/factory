// The three-way merge of two edits of a description: changes that do not overlap merge with no
// dialog; only changes to the same lines need Compare.
import { describe, expect, it } from "vitest";

import { markdownBlocks } from "@birdwatch/factory-ui/src/components/markdown";

import { blockRuns, mergeDescriptions, wordChanges } from "./merge";

const BASE = ["# Plan", "", "- [ ] Write the doc", "- [ ] Ship it"].join("\n");

describe("mergeDescriptions", () => {
  it("merges a ticked box with a new paragraph, with no conflict", () => {
    const theirs = BASE.replace("- [ ] Ship it", "- [x] Ship it");
    const mine = `${BASE}\n\nNotes from the call.`;
    expect(mergeDescriptions(BASE, theirs, mine)).toEqual({
      ok: true,
      text: `${theirs}\n\nNotes from the call.`,
    });
  });

  it("merges changes to lines far apart", () => {
    const theirs = BASE.replace("# Plan", "# The plan");
    const mine = BASE.replace("- [ ] Ship it", "- [ ] Ship it on Friday");
    expect(mergeDescriptions(BASE, theirs, mine)).toEqual({
      ok: true,
      text: "# The plan\n\n- [ ] Write the doc\n- [ ] Ship it on Friday",
    });
  });

  it("merges a heading added above a changed first line", () => {
    const base = "First line";
    const theirs = "First line, changed";
    const mine = "# Title\nFirst line";
    expect(mergeDescriptions(base, theirs, mine)).toEqual({
      ok: true,
      text: "# Title\nFirst line, changed",
    });
  });

  it("refuses when both change the same line", () => {
    const theirs = BASE.replace("Write the doc", "Write the design doc");
    const mine = BASE.replace("Write the doc", "Write the user doc");
    expect(mergeDescriptions(BASE, theirs, mine)).toEqual({ ok: false });
  });

  it("takes either side when the other did not change", () => {
    expect(mergeDescriptions(BASE, BASE, "mine")).toEqual({ ok: true, text: "mine" });
    expect(mergeDescriptions(BASE, "theirs", BASE)).toEqual({ ok: true, text: "theirs" });
    expect(mergeDescriptions(BASE, "same", "same")).toEqual({ ok: true, text: "same" });
  });
});

describe("wordChanges", () => {
  it("marks the words added and removed", () => {
    expect(wordChanges("ship it today", "ship it tomorrow")).toEqual([
      { text: "ship it ", kind: "same" },
      { text: "today", kind: "removed" },
      { text: "tomorrow", kind: "added" },
    ]);
  });
});

describe("blockRuns", () => {
  const before = "# Plan heading\n\n- [ ] first item\n\n```ts\nconst a = 1;\n```\n\nClosing line";
  const after =
    "# Plan heading\n\n- [ ] first item\n\n```ts\nconst a = 1;\n// edited in code\n```\n\nNew paragraph\n\nClosing line";

  it("marks the blocks a version added or changed, and keeps the rest as they are", () => {
    const runs = blockRuns(after, before, markdownBlocks);
    expect(runs.map((run) => run.text).join("")).toBe(after);
    expect(runs).toEqual([
      { text: "# Plan heading\n\n- [ ] first item\n\n", changed: false },
      { text: "```ts\nconst a = 1;\n// edited in code\n```\n\nNew paragraph\n\n", changed: true },
      { text: "Closing line", changed: false },
    ]);
  });

  it("marks the blocks of the earlier version that this one removed or changed", () => {
    const runs = blockRuns(before, after, markdownBlocks);
    expect(runs.map((run) => run.text).join("")).toBe(before);
    // The edited text is only in this version, so the earlier one never shows it.
    expect(runs.some((run) => run.text.includes("edited in code"))).toBe(false);
    expect(runs.filter((run) => run.changed).map((run) => run.text)).toEqual([
      "```ts\nconst a = 1;\n```\n\n",
    ]);
  });

  it("marks nothing when only blank lines at the end differ", () => {
    expect(blockRuns("a\n\nb", "a\n\nb\n", markdownBlocks)).toEqual([
      { text: "a\n\nb", changed: false },
    ]);
  });

  it("marks nothing when only blank lines at the start differ", () => {
    // Streamdown cuts the leading blank lines into a block of their own.
    expect(markdownBlocks("\n\na\n\nb")[0]).toBe("\n\n");
    expect(blockRuns("\n\na\n\nb", "a\n\nb", markdownBlocks)).toEqual([
      { text: "\n\na\n\nb", changed: false },
    ]);
    expect(blockRuns("a\n\nb", "\n\na\n\nb", markdownBlocks)).toEqual([
      { text: "a\n\nb", changed: false },
    ]);
  });

  it("never makes a run of blank lines alone", () => {
    const runs = blockRuns("\n\nnew first\n\nb", "b", markdownBlocks);
    expect(runs.map((run) => run.text).join("")).toBe("\n\nnew first\n\nb");
    expect(runs.every((run) => run.text.trim() !== "")).toBe(true);
    expect(runs).toEqual([
      { text: "\n\nnew first\n\n", changed: true },
      { text: "b", changed: false },
    ]);
  });

  it("marks only the list item that changed", () => {
    const items = Array.from({ length: 12 }, (_, index) => `- [ ] item ${index + 1}\n`);
    const before = `# Checklist\n\n${items.join("")}\nAfter the list`;
    const after = before.replace("- [ ] item 7\n", "- [x] item 7\n");
    const added = blockRuns(after, before, markdownBlocks);
    expect(added.map((run) => run.text).join("")).toBe(after);
    expect(added.filter((run) => run.changed).map((run) => run.text)).toEqual(["- [x] item 7\n"]);
    const removed = blockRuns(before, after, markdownBlocks);
    expect(removed.filter((run) => run.changed).map((run) => run.text)).toEqual(["- [ ] item 7\n"]);
  });

  it("keeps an item's own lines and nested list with it", () => {
    const before = "1. first\n   more of it\n   - nested\n2. second\n3. third";
    const after = before.replace("   - nested\n", "   - nested, edited\n");
    expect(blockRuns(after, before, markdownBlocks)).toEqual([
      { text: "1. first\n   more of it\n   - nested, edited\n", changed: true },
      { text: "2. second\n3. third", changed: false },
    ]);
  });
});
