import { describe, expect, it } from "vitest";
import type { RunOrder } from "../machine/protocol.ts";
import { parseTurnInput } from "../runner/input.ts";
import { runnerEnvFile, turnInputJson } from "./env.ts";

const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("runnerEnvFile", () => {
  const base = { redisUrl: "https://example.upstash.io", redisToken: "AbC123=_-" };

  it("writes the runner's settings, with the API key only when given", () => {
    expect(runnerEnvFile({ ...base, apiKey: "sk-ant-api03-xyz" })).toBe(
      [
        "UPSTASH_REDIS_REST_URL=https://example.upstash.io",
        "UPSTASH_REDIS_REST_TOKEN=AbC123=_-",
        "HOME=/home/agent",
        "CLAUDE_CONFIG_DIR=/home/agent/.claude",
        "PATH=/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin",
        "ANTHROPIC_API_KEY=sk-ant-api03-xyz",
        "",
      ].join("\n"),
    );
    expect(runnerEnvFile({ ...base, apiKey: null })).not.toContain("ANTHROPIC_API_KEY");
  });

  it("refuses values an env file cannot hold, naming only the setting", () => {
    for (const apiKey of ['a"b', "a'b", "a\\b", "a b", "a\nb", "é", ""]) {
      expect(() => runnerEnvFile({ ...base, apiKey })).toThrow(/^ANTHROPIC_API_KEY has/);
    }
    expect(() => runnerEnvFile({ ...base, redisToken: "x y", apiKey: null })).toThrow(
      "UPSTASH_REDIS_REST_TOKEN has characters an env file cannot hold as they are.",
    );
  });
});

describe("turnInputJson", () => {
  const order: RunOrder = {
    v: 1,
    kind: "run",
    machineId: "11111111-1111-4111-8111-111111111111",
    kv: 1,
    issuedAt: 1,
    orderKey: `${T}:2:run`,
    sessionId: S,
    turnId: T,
    attempt: 2,
    conversationId: S,
    text: "Fix the tests",
    model: "opus",
    authMethod: "subscription",
    runnerVersion: "0123456789abcdef",
  };

  it("gives the runner the chat turn in the session's folder, which the runner accepts", () => {
    const json = turnInputJson(order);
    expect(JSON.parse(json)).toEqual({
      sessionId: S,
      turnId: T,
      attempt: 2,
      text: "Fix the tests",
      conversationId: S,
      cwd: `/home/agent/sessions/${S}/work`,
      model: "opus",
      authMethod: "subscription",
    });
    expect(parseTurnInput(json).cwd).toBe(`/home/agent/sessions/${S}/work`);
  });

  it("leaves the model out when the order has none", () => {
    expect(JSON.parse(turnInputJson({ ...order, model: null }))).not.toHaveProperty("model");
  });
});
