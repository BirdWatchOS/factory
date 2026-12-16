import { describe, expect, it } from "vitest";

import type { MessageView } from "~/lib/board";

import { taskHeading, taskTitle } from "./task-title";

function root(text: string, title?: string): MessageView {
  return { id: "17", text, ...(title === undefined ? {} : { title }) } as MessageView;
}

describe("taskTitle", () => {
  it("prefers the trimmed root title over the summary and brief", () => {
    expect(taskTitle(root("Brief", "  Task name  "), "Summary name")).toBe("Task name");
  });

  it("falls back through summary, plain brief title and task number", () => {
    expect(taskTitle(root("Brief", "  "), "  Summary name  ")).toBe("Summary name");
    expect(taskTitle(root("## Fix **login**\n\nBrief"), " ")).toBe("Fix login");
    expect(taskTitle(root(" \n "))).toBe("Task #17");
  });
});

describe("taskHeading", () => {
  it("keeps the whole brief for a titled task", () => {
    expect(taskHeading(root("  First line\n\n**Markdown**  ", " Task name "))).toEqual({
      title: "Task name",
      brief: "First line\n\n**Markdown**",
      legacy: false,
    });
    expect(taskHeading(root("", "Task name"))).toEqual({
      title: "Task name",
      brief: "",
      legacy: false,
    });
  });

  it("splits a legacy prose title from its remaining brief", () => {
    expect(taskHeading(root("Title\n=====\n\nBrief"))).toEqual({
      title: "Title",
      brief: "Brief",
      legacy: true,
    });
    expect(taskHeading(root("First line\nSecond line\n\nBrief", " "))).toEqual({
      title: "First line",
      brief: "Second line\n\nBrief",
      legacy: true,
    });
  });

  it.each(["| a | b |\n|---|---|\n| c | d |", "```ts\nconst a = 1;\n```", ""])(
    "keeps a legacy non-prose brief intact: %s",
    (text) => expect(taskHeading(root(text))).toEqual({ title: null, brief: text, legacy: true }),
  );
});
