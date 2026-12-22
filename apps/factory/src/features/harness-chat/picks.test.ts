import { describe, expect, it } from "vitest";

import { CHAT_HARNESS } from "./model-menu";
import { CHAT_PICKS_KEY, DEFAULT_PICKS, parsePicks, TASK_RUN_PICKS_KEY } from "./picks";

describe("stored picks", () => {
  it("reads a machine, a known model and an auth method", () => {
    const model = CHAT_HARNESS.models.at(-1)!.id;
    const saved = JSON.stringify({
      model,
      host: { kind: "machine", machineId: "m1" },
      authMethod: "subscription",
    });
    expect(parsePicks(saved)).toEqual({
      model,
      host: { kind: "machine", machineId: "m1" },
      authMethod: "subscription",
    });
  });

  it("falls back on anything missing, unknown or malformed", () => {
    expect(parsePicks(null)).toEqual(DEFAULT_PICKS);
    expect(parsePicks("not json")).toEqual(DEFAULT_PICKS);
    expect(parsePicks('"a string"')).toEqual(DEFAULT_PICKS);
    expect(parsePicks(JSON.stringify({ model: "gpt-9", authMethod: "key" }))).toEqual(
      DEFAULT_PICKS,
    );
  });

  it("keeps the task's picks apart from /chat's", () => {
    expect(TASK_RUN_PICKS_KEY).not.toBe(CHAT_PICKS_KEY);
  });
});
