import { describe, expect, it } from "vitest";

import { taskActionBarVisible, taskClaimNote } from "./task-action-note";
import type { TaskAction, TaskActions } from "./task-actions";

const claim = { id: "claim" } as TaskAction;
const cancel = { id: "cancel", destructive: true } as TaskAction;
const answer = { id: "answer" } as TaskAction;

describe("taskActionBarVisible", () => {
  it("counts non-destructive actions and omits a destructive-only set", () => {
    expect(taskActionBarVisible({ all: [cancel], canAnswer: false })).toBe(false);
    expect(taskActionBarVisible({ all: [claim, cancel], canAnswer: false })).toBe(true);
    expect(taskActionBarVisible({ all: [], canAnswer: false })).toBe(false);
  });
  it("omits a duplicate inline Answer", () => {
    expect(taskActionBarVisible({ all: [answer], canAnswer: true })).toBe(false);
    expect(taskActionBarVisible({ all: [answer], canAnswer: false })).toBe(true);
  });
});

describe("taskClaimNote", () => {
  const holder = {
    task: { claim: { actor: "user:jonas+codex" } },
    mine: false,
    claimedElsewhere: false,
  } as TaskActions;
  it("names another holder using the actor display name", () => {
    expect(taskClaimNote(holder, new Map())).toBe("Only codex can complete or release it.");
    expect(
      taskClaimNote(
        { ...holder, task: { claim: { actor: "user:jonas" } } } as TaskActions,
        new Map([["user:jonas", "Jonas Weber"]]),
      ),
    ).toBe("Only Jonas Weber can complete or release it.");
  });
  it("leaves out the note for your own claim, another tab, or no claim", () => {
    expect(taskClaimNote({ ...holder, mine: true }, new Map())).toBeNull();
    expect(taskClaimNote({ ...holder, claimedElsewhere: true }, new Map())).toBeNull();
    expect(taskClaimNote({ ...holder, task: null }, new Map())).toBeNull();
  });
});
