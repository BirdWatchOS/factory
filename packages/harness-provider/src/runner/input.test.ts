import { describe, expect, it } from "vitest";
import { RunnerSetupError, parseTurnInput, readRunnerEnv } from "./input.ts";

const turn = {
  sessionId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  turnId: "0f0e0d0c-0b0a-4908-8706-050403020100",
  attempt: 1,
  text: "Hello",
  conversationId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  cwd: "/vercel/sandbox/work",
};

describe("parseTurnInput", () => {
  it("reads a valid turn", () => {
    expect(parseTurnInput(JSON.stringify(turn))).toEqual(turn);
    expect(parseTurnInput(JSON.stringify({ ...turn, model: "claude-x" })).model).toBe("claude-x");
  });

  it("reads the auth method only when it is set", () => {
    expect(parseTurnInput(JSON.stringify(turn))).not.toHaveProperty("authMethod");
    expect(parseTurnInput(JSON.stringify({ ...turn, authMethod: "api_key" })).authMethod).toBe(
      "api_key",
    );
    expect(parseTurnInput(JSON.stringify({ ...turn, authMethod: "subscription" })).authMethod).toBe(
      "subscription",
    );
  });

  it.each(["", "API_KEY", "oauth", 1, null, true])("rejects the auth method %j", (authMethod) => {
    expect(() => parseTurnInput(JSON.stringify({ ...turn, authMethod }))).toThrow(
      new RunnerSetupError(
        "FACTORY_TURN.authMethod must be api_key or subscription when it is set.",
      ),
    );
  });

  it.each([
    [undefined, /FACTORY_TURN is not set/],
    ["{", /not valid JSON/],
    ["[]", /JSON object/],
    [JSON.stringify({ ...turn, sessionId: "../x" }), /sessionId must be a UUID/],
    [JSON.stringify({ ...turn, attempt: 0 }), /attempt/],
    [JSON.stringify({ ...turn, text: "  " }), /text/],
    [JSON.stringify({ ...turn, cwd: "work" }), /absolute/],
  ])("rejects %s", (raw, message) => {
    expect(() => parseTurnInput(raw)).toThrow(message);
  });
});

describe("readRunnerEnv", () => {
  it("needs the Redis settings, and never repeats their values", () => {
    try {
      readRunnerEnv({
        FACTORY_TURN: JSON.stringify(turn),
        UPSTASH_REDIS_REST_URL: "https://secret.example",
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RunnerSetupError);
      expect(String(error)).not.toContain("secret.example");
    }
  });
});
