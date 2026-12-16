import { describe, expect, it } from "vitest";

import { isSettingsPath, settingsBackLabel, settingsReturnPath } from "./return-path";

describe("isSettingsPath", () => {
  it("is true for Settings and its sections only", () => {
    expect(isSettingsPath("/settings")).toBe(true);
    expect(isSettingsPath("/settings/account")).toBe(true);
    expect(isSettingsPath("/settingsx")).toBe(false);
    expect(isSettingsPath("/board/main/settings/account")).toBe(false);
  });
});

describe("settingsReturnPath", () => {
  it("keeps a page on this site outside Settings, with its search", () => {
    expect(settingsReturnPath("/board/main/c/general?thread=5")).toBe(
      "/board/main/c/general?thread=5",
    );
    expect(settingsReturnPath("/chat/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0")).toBe(
      "/chat/0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
    );
  });

  it("falls back to the board for nothing, Settings itself or another site", () => {
    expect(settingsReturnPath(null)).toBe("/board");
    expect(settingsReturnPath(undefined)).toBe("/board");
    expect(settingsReturnPath("")).toBe("/board");
    expect(settingsReturnPath("/settings/tokens?x=1")).toBe("/board");
    expect(settingsReturnPath("https://example.com/")).toBe("/board");
    expect(settingsReturnPath("//example.com/")).toBe("/board");
    expect(settingsReturnPath("/\\example.com/")).toBe("/board");
  });
});

describe("settingsBackLabel", () => {
  it("names the area Back goes to", () => {
    expect(settingsBackLabel("/board")).toBe("Back to board");
    expect(settingsBackLabel("/board/main/tasks?assignee=user:ann")).toBe("Back to board");
    expect(settingsBackLabel("/chat")).toBe("Back to chat");
    expect(settingsBackLabel("/chat/0f1e2d3c?x=1")).toBe("Back to chat");
    expect(settingsBackLabel("/")).toBe("Back");
  });
});
