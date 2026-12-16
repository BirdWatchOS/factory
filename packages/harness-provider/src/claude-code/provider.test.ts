import { describe, expect, it } from "vitest";
import type { TurnInput } from "../generic/types.ts";
import { CLAUDE_CODE, HARNESSES, isKnownModel } from "./info.ts";
import { SUBSCRIPTION_HIDDEN_ENV, harnessEnv, turnPrompt } from "./provider.ts";

const input: TurnInput = {
  sessionId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  turnId: "0f0e0d0c-0b0a-4908-8706-050403020100",
  attempt: 1,
  text: "Rename X to Y.",
  conversationId: "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f",
  cwd: "/vercel/sandbox/work",
};

describe("turnPrompt", () => {
  it("sends the message as it is on the first run", () => {
    expect(turnPrompt(input, "new")).toBe("Rename X to Y.");
    expect(turnPrompt(input, "resume")).toBe("Rename X to Y.");
  });

  it("sends the message as it is when a restarted run finds no conversation", () => {
    expect(turnPrompt({ ...input, attempt: 2 }, "new")).toBe("Rename X to Y.");
  });

  it("keeps the message in the note a restarted run sends to a resumed conversation", () => {
    const prompt = turnPrompt({ ...input, attempt: 2 }, "resume");
    expect(prompt).toMatch(/^Your previous run was cut off before it finished\./);
    expect(prompt).toContain("\n\nRename X to Y.\n\n");
    expect(prompt).toMatch(/do not redo finished steps\. Otherwise, start on it now\.$/);
  });
});

describe("harnessEnv", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/home/agent",
    CLAUDE_CONFIG_DIR: "/home/agent/.claude",
    UPSTASH_REDIS_REST_URL: "https://redis.example",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
    FACTORY_TURN: "{}",
    ANTHROPIC_API_KEY: "sk-test",
    ANTHROPIC_AUTH_TOKEN: "auth-token",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth-token",
    ANTHROPIC_BASE_URL: "https://proxy.example",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_VERTEX: "1",
  };

  it("keeps the API key for the API key auth method, set or by default", () => {
    for (const turn of [input, { ...input, authMethod: "api_key" as const }]) {
      const result = harnessEnv(env, turn);
      expect(result.ANTHROPIC_API_KEY).toBe("sk-test");
      expect(result.ANTHROPIC_BASE_URL).toBe("https://proxy.example");
      expect(result.PATH).toBe("/usr/bin");
    }
  });

  it("removes all six sign-in variables for the subscription auth method", () => {
    expect(SUBSCRIPTION_HIDDEN_ENV).toEqual([
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK",
      "CLAUDE_CODE_USE_VERTEX",
    ]);
    const result = harnessEnv(env, { ...input, authMethod: "subscription" });
    for (const name of SUBSCRIPTION_HIDDEN_ENV) expect(result).not.toHaveProperty(name);
    expect(result).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/agent",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
    });
  });

  it("removes the Redis settings and FACTORY_TURN for both auth methods", () => {
    for (const authMethod of ["api_key", "subscription"] as const) {
      const result = harnessEnv(env, { ...input, authMethod });
      expect(result).not.toHaveProperty("UPSTASH_REDIS_REST_URL");
      expect(result).not.toHaveProperty("UPSTASH_REDIS_REST_TOKEN");
      expect(result).not.toHaveProperty("FACTORY_TURN");
    }
  });

  it("leaves the env it was given unchanged", () => {
    const copy = { ...env };
    harnessEnv(copy, { ...input, authMethod: "subscription" });
    expect(copy).toEqual(env);
  });
});

describe("CLAUDE_CODE and isKnownModel", () => {
  it("lists Claude Code with the opus and sonnet aliases, opus first and by default", () => {
    expect(HARNESSES).toEqual([CLAUDE_CODE]);
    expect(CLAUDE_CODE.models.map((model) => model.id)).toEqual(["opus", "sonnet"]);
    expect(CLAUDE_CODE.defaultModel).toBe("opus");
    expect(CLAUDE_CODE.authMethods).toEqual(["api_key", "subscription"]);
  });

  it("knows only the listed models of a known harness", () => {
    expect(isKnownModel("claude-code", "opus")).toBe(true);
    expect(isKnownModel("claude-code", "sonnet")).toBe(true);
    expect(isKnownModel("claude-code", "haiku")).toBe(false);
    expect(isKnownModel("codex", "opus")).toBe(false);
  });
});
