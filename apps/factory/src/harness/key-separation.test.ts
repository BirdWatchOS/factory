import { describe, expect, it } from "vitest";

import { apiKeyChatRefusal, keySeparation, taskRunOpenRefusal } from "./key-separation";

const none = { locked: new Set<string>(), runners: new Set<string>() };
const use = { apiKeyChats: ["chat"], taskSessions: ["run"], openRun: null };
const open = { board: "main", task: 12, waiting: false };

describe("keySeparation (design 2.9)", () => {
  it("finds nothing while every session is idle and no run is open", () => {
    expect(keySeparation(use, none)).toEqual({ apiKeyChat: false, taskRun: false, openRun: null });
  });

  it("sees an API key chat by its turn lock or by its runner", () => {
    expect(keySeparation(use, { ...none, locked: new Set(["chat"]) }).apiKeyChat).toBe(true);
    expect(keySeparation(use, { ...none, runners: new Set(["chat"]) }).apiKeyChat).toBe(true);
  });

  it("sees a task run while it is open, or while its chat turn still runs after it ended", () => {
    expect(keySeparation({ ...use, openRun: open }, none)).toMatchObject({
      taskRun: true,
      openRun: open,
    });
    expect(keySeparation(use, { ...none, locked: new Set(["run"]) }).taskRun).toBe(true);
    expect(keySeparation(use, { ...none, runners: new Set(["run"]) })).toEqual({
      apiKeyChat: false,
      taskRun: true,
      openRun: null,
    });
  });

  it("ignores sessions that are not the machine's", () => {
    expect(keySeparation(use, { ...none, locked: new Set(["elsewhere"]) })).toEqual({
      apiKeyChat: false,
      taskRun: false,
      openRun: null,
    });
  });

  it("names the machine in the API key chat refusal", () => {
    expect(apiKeyChatRefusal("maya-box")).toMatch(/^Stop your API key chat on maya-box first\./);
  });

  it("names the open run's task, where to stop it, and whether it works or waits", () => {
    expect(taskRunOpenRefusal("maya-box", open)).toMatch(
      /^The run on task #12 of the main board is working on maya-box\. Stop it from the task's run card \(\/board\/main\/tasks\?task=12\)/,
    );
    expect(taskRunOpenRefusal("maya-box", { ...open, waiting: true })).toContain(
      "is waiting for a reply on maya-box.",
    );
    expect(taskRunOpenRefusal("maya-box", null)).toMatch(
      /^A task run on maya-box is still stopping\. Try again in a moment\./,
    );
  });
});
