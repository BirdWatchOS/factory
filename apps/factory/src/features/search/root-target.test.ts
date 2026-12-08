import { describe, expect, it } from "vitest";

import { rootOpenLabel, rootTarget, rootTitle } from "./root-target";

describe("rootTitle", () => {
  it("prefers summary and stored titles to the body", () => {
    const root = { title: "Release notes", text: "A different opening line" };
    expect(rootTitle(root, "Summary title")).toBe("Summary title");
    expect(rootTitle(root)).toBe("Release notes");
    expect(rootTitle({ text: "## Legacy title\nBody" })).toBe("Legacy title");
  });
  it("uses the appropriate empty-title fallback without replacing an explicit title", () => {
    expect(rootTitle({ text: "", channel: "eng" })).toBe("Untitled thread");
    expect(rootTitle({ text: "", channel: null })).toBe("Untitled task");
    expect(rootTitle({ title: "", text: "Body", channel: null })).toBe("Untitled task");
  });
});

describe("rootTarget", () => {
  it("opens a thread in its channel, with the matching reply when present", () => {
    const root = { id: "12", channel: "eng/web" };
    expect(rootTarget("main", root, "14")).toEqual({
      to: "/board/$board/c/$",
      params: { board: "main", _splat: "eng/web" },
      search: { thread: 12, message: 14 },
    });
    // The root itself opens at the opening post, highlighted.
    expect(rootTarget("main", root, "12").search).toEqual({ thread: 12, message: 12 });
    expect(rootTarget("main", root).search).toEqual({ thread: 12 });
    expect(rootOpenLabel(root)).toBe("Open in #eng/web");
  });
  it("opens tasks and their replies on Tasks", () => {
    const root = { id: "36", channel: null };
    expect(rootTarget("main", root, "37")).toEqual({
      to: "/board/$board/tasks",
      params: { board: "main" },
      search: { task: 36, message: 37 },
    });
    expect(rootTarget("main", root, "36").search).toEqual({ task: 36, message: 36 });
    expect(rootOpenLabel(root)).toBe("Open in Tasks");
  });
});
