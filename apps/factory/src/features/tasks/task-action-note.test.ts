import { describe, expect, it } from "vitest";
import { taskActionBarVisible } from "./task-action-note";
import type { TaskAction } from "./task-actions";

const start = { id: "start", destructive: false } as TaskAction;
const cancel = { id: "cancel", destructive: true } as TaskAction;

describe("taskActionBarVisible", () => {
  it("counts non-destructive actions and omits a destructive-only set", () => {
    expect(taskActionBarVisible({ all: [cancel] })).toBe(false);
    expect(taskActionBarVisible({ all: [start, cancel] })).toBe(true);
    expect(taskActionBarVisible({ all: [] })).toBe(false);
  });
});
