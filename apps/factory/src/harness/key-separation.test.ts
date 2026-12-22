import { describe, expect, it } from "vitest";

import { apiKeyChatRefusal, keySeparation, taskRunOpenRefusal } from "./key-separation";

const none = { locked: new Set<string>(), runners: new Set<string>() };
const use = { apiKeyChats: ["chat"], taskSessions: ["run"], openRun: false };

describe("keySeparation (design 2.9)", () => {
  it("finds nothing while every session is idle and no run is open", () => {
    expect(keySeparation(use, none)).toEqual({ apiKeyChat: false, taskRun: false });
  });

  it("sees an API key chat by its turn lock or by its runner", () => {
    expect(keySeparation(use, { ...none, locked: new Set(["chat"]) }).apiKeyChat).toBe(true);
    expect(keySeparation(use, { ...none, runners: new Set(["chat"]) }).apiKeyChat).toBe(true);
  });

  it("sees a task run while it is open, or while its chat turn still runs after it ended", () => {
    expect(keySeparation({ ...use, openRun: true }, none).taskRun).toBe(true);
    expect(keySeparation(use, { ...none, locked: new Set(["run"]) }).taskRun).toBe(true);
    expect(keySeparation(use, { ...none, runners: new Set(["run"]) })).toEqual({
      apiKeyChat: false,
      taskRun: true,
    });
  });

  it("ignores sessions that are not the machine's", () => {
    expect(keySeparation(use, { ...none, locked: new Set(["elsewhere"]) })).toEqual({
      apiKeyChat: false,
      taskRun: false,
    });
  });

  it("names the machine in both refusals", () => {
    expect(apiKeyChatRefusal("maya-box")).toMatch(/^Stop your API key chat on maya-box first\./);
    expect(taskRunOpenRefusal("maya-box")).toMatch(/^A task run is working on maya-box\./);
  });
});
