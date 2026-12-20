import { describe, expect, it } from "vitest";

import {
  emptyText,
  gridColumns,
  missingScopeText,
  nextIndex,
  placeLabel,
  resultText,
  rowLabel,
  scopeLabel,
  sharedByOptions,
} from "./files-list-model";

describe("the Files list's words", () => {
  it("names the scope after Files", () => {
    expect(scopeLabel({ channel: "eng/db" })).toBe("#eng/db");
    expect(scopeLabel({ task: 12 })).toBe("Task #12");
    expect(scopeLabel("all")).toBe("All channels");
  });

  it("tells a screen reader what a filter change found", () => {
    expect(resultText(12, false, true, { channel: "eng" })).toBe("12 files");
    expect(resultText(1, false, false, "all")).toBe("1 file");
    expect(resultText(50, true, false, "all")).toBe("50 or more files");
    expect(resultText(0, false, true, "all")).toBe("No files match.");
    expect(resultText(0, false, false, { task: 3 })).toBe("No files yet.");
  });

  it("says where files show when there are none yet", () => {
    expect(emptyText({ channel: "eng" })).toEqual({
      title: "No files yet.",
      description: "Files shared in this channel show here.",
    });
    expect(emptyText({ task: 3 }).description).toBe("Files shared in this task show here.");
    expect(emptyText("all").description).toBe(
      "Files shared in channels and tasks you can read show here.",
    );
  });

  it("says when the scope can't be read", () => {
    expect(missingScopeText({ channel: "vault" })).toBe(
      "You don't have access to this channel, or it was removed.",
    );
    expect(missingScopeText({ task: 4 })).toBe("This task was deleted, or you can't see it.");
  });

  it("labels a row with its size, who shared it and, in All, where", () => {
    expect(rowLabel({ name: "report.pdf", size: 4_300_000, by: "Maya" })).toBe(
      "report.pdf, 4.1 MB, shared by Maya",
    );
    expect(rowLabel({ name: "a.log", size: 2048, by: "Maya", place: placeLabel("eng") })).toBe(
      "a.log, 2 KB, shared by Maya in #eng",
    );
    expect(placeLabel(null)).toBe("Tasks");
  });
});

describe("Shared by", () => {
  it("puts you first as Me, then everyone else", () => {
    const options = sharedByOptions(
      [
        { actor: "user:ada", name: "Ada", kind: "person", handle: "ada" },
        { actor: "user:maya", name: "Maya", kind: "person", handle: "maya" },
        { actor: "user:maya+claude", name: "claude via Maya", kind: "agent" },
      ],
      { actor: "user:maya" },
    );
    expect(options.map((option) => [option.actor, option.name])).toEqual([
      ["user:maya", "Me"],
      ["user:ada", "Ada"],
      ["user:maya+claude", "claude via Maya"],
    ]);
  });

  it("offers Me before the board's list loads", () => {
    expect(sharedByOptions([], { actor: "user:maya" })).toEqual([
      { actor: "user:maya", name: "Me", kind: "person" },
    ]);
  });
});

describe("arrow keys", () => {
  it("move a row at a time in the list, and stop at the ends", () => {
    expect(nextIndex("ArrowDown", 0, 3)).toBe(1);
    expect(nextIndex("ArrowUp", 1, 3)).toBe(0);
    expect(nextIndex("ArrowUp", 0, 3)).toBeNull();
    expect(nextIndex("ArrowDown", 2, 3)).toBeNull();
    expect(nextIndex("ArrowRight", 0, 3)).toBeNull();
    expect(nextIndex("Home", 2, 3)).toBe(0);
    expect(nextIndex("End", 0, 3)).toBe(2);
    expect(nextIndex("a", 0, 3)).toBeNull();
    expect(nextIndex("ArrowDown", 0, 0)).toBeNull();
  });

  it("move by tiles and by whole rows in the Images grid", () => {
    expect(nextIndex("ArrowRight", 0, 7, 3)).toBe(1);
    expect(nextIndex("ArrowLeft", 1, 7, 3)).toBe(0);
    expect(nextIndex("ArrowDown", 1, 7, 3)).toBe(4);
    expect(nextIndex("ArrowDown", 4, 7, 3)).toBeNull();
    expect(nextIndex("ArrowUp", 4, 7, 3)).toBe(1);
  });

  it("count a grid's columns from the tiles' top edges", () => {
    expect(gridColumns([0, 0, 0, 100, 100])).toBe(3);
    expect(gridColumns([0])).toBe(1);
    expect(gridColumns([])).toBe(1);
  });
});
