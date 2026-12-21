// The three-way merge of two edits of a description: changes that do not overlap merge with no
// dialog; only changes to the same lines need Compare.
import { describe, expect, it } from "vitest";

import { mergeDescriptions, wordChanges } from "./merge";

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
