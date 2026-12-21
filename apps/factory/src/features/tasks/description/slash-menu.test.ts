import { describe, expect, it } from "vitest";

import { filterSlashItems, SLASH_ITEMS } from "./slash-menu";
import { filterTasks, taskReferenceText } from "./task-ref-suggestion";

describe("the / menu", () => {
  it("lists the design's items in order", () => {
    expect(SLASH_ITEMS.map((item) => item.label)).toEqual([
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Bulleted list",
      "Numbered list",
      "Checklist",
      "Code block",
      "Quote",
      "Divider",
      "Image or file",
      "Mention a person",
      "Link a task",
    ]);
  });

  it("filters by label and keywords", () => {
    expect(filterSlashItems("").length).toBe(SLASH_ITEMS.length);
    expect(filterSlashItems("check").map((item) => item.id)).toEqual(["taskList"]);
    expect(filterSlashItems("todo").map((item) => item.id)).toEqual(["taskList"]);
    expect(filterSlashItems("head").map((item) => item.id)).toEqual([
      "heading1",
      "heading2",
      "heading3",
    ]);
    expect(filterSlashItems("h2").map((item) => item.id)).toEqual(["heading2"]);
    expect(filterSlashItems("image").map((item) => item.id)).toEqual(["file"]);
    expect(filterSlashItems("zzz")).toEqual([]);
  });

  it("leaves out Image or file when files are turned off", () => {
    expect(filterSlashItems("", { files: false }).map((item) => item.id)).not.toContain("file");
    expect(filterSlashItems("image", { files: false })).toEqual([]);
  });
});

describe("the # task picker", () => {
  const tasks = [
    { n: 12, title: "Fix the login page" },
    { n: 120, title: "Write release notes" },
    { n: 7, title: "Login with SSO" },
  ];

  it("finds tasks by number first, then by title", () => {
    expect(filterTasks(tasks, "12").map((task) => task.n)).toEqual([12, 120]);
    expect(filterTasks(tasks, "login").map((task) => task.n)).toEqual([7, 12]);
    expect(filterTasks(tasks, "").map((task) => task.n)).toEqual([12, 120, 7]);
  });

  it("types a plain reference", () => {
    expect(taskReferenceText(12)).toBe("#12 ");
  });
});
