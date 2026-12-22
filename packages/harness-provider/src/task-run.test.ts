// A task run's chat turn in the harness provider (D150; design 2.7, 2.9): the board field of the
// turn input and of a machine's run order, the run token's path (sealed in the order, the
// root-only env file, the runner, Claude Code's MCP settings) and that no model provider key
// reaches a runner whose task text steers it.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { harnessEnv, turnOptions } from "./claude-code/provider.ts";
import type { TurnInput } from "./generic/types.ts";
import { type RunOrder, parseMachineOrder } from "./machine/protocol.ts";
import {
  RunnerSetupError,
  parseTurnInput,
  readRunnerEnv,
  subscriptionTokens,
} from "./runner/input.ts";
import { redact } from "./runner/writer.ts";
import { runnerEnvFile, turnInputJson } from "./supervisor/env.ts";

const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const R = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const M = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const board = {
  url: "https://factory.test/mcp",
  profile: "task-run" as const,
  rules: "You are a Factory task run working on task #12 only.",
  runId: R,
};

const turn: TurnInput = {
  sessionId: S,
  turnId: T,
  attempt: 1,
  text: "You are working on task #12.",
  conversationId: S,
  cwd: `/home/agent/sessions/${S}/work`,
  authMethod: "subscription",
  board,
};

const env = {
  FACTORY_TURN: JSON.stringify(turn),
  UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "redis-token-value",
  FACTORY_BOARD_TOKEN: "ftt_board-token-value",
};

describe("the turn input's board", () => {
  it("is read and checked, and the run token comes from the env", () => {
    const read = readRunnerEnv(env);
    expect(read.input.board).toEqual(board);
    expect(read.boardToken).toBe("ftt_board-token-value");
  });

  it("without FACTORY_BOARD_TOKEN fails clearly", () => {
    const { FACTORY_BOARD_TOKEN: _token, ...rest } = env;
    expect(() => readRunnerEnv(rest)).toThrow(RunnerSetupError);
    expect(() => readRunnerEnv(rest)).toThrow(/FACTORY_BOARD_TOKEN must be set/);
  });

  it("is refused with the API key auth method: a task run never runs on a company key", () => {
    const apiKey = { ...env, FACTORY_TURN: JSON.stringify({ ...turn, authMethod: "api_key" }) };
    expect(() => readRunnerEnv(apiKey)).toThrow(/subscription auth method only/);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a plain-http url", { url: "http://factory.test/mcp" }],
    ["another profile", { profile: "claude" }],
    ["a bad run id", { runId: "x" }],
    ["rules that are not text", { rules: 1 }],
  ])("refuses %s", (_name, change) => {
    expect(() =>
      parseTurnInput(JSON.stringify({ ...turn, board: { ...board, ...change } })),
    ).toThrow(RunnerSetupError);
  });

  it("is absent for a /chat turn, which needs no board token", () => {
    const { board: _board, ...chat } = turn;
    const read = readRunnerEnv({
      ...env,
      FACTORY_TURN: JSON.stringify(chat),
      FACTORY_BOARD_TOKEN: "",
    });
    expect(read.input.board).toBeUndefined();
    expect(read.boardToken).toBeUndefined();
  });
});

describe("Claude Code's options for a task run", () => {
  it("reach the board's MCP server with the token, load nothing from disk and add the rules", () => {
    const options = turnOptions(turn, "ftt_board-token-value");
    expect(options).toEqual({
      mcpServers: {
        factory: {
          type: "http",
          url: "https://factory.test/mcp",
          headers: { authorization: "Bearer ftt_board-token-value" },
        },
      },
      strictMcpConfig: true,
      settingSources: [],
      systemPrompt: { type: "preset", preset: "claude_code", append: board.rules },
    });
    expect(options).not.toHaveProperty("maxBudgetUsd");
    expect(options).not.toHaveProperty("mcpServersDelivery");
  });

  it("are the plain preset for a /chat turn with the subscription", () => {
    const { board: _board, ...chat } = turn;
    expect(turnOptions({ ...chat, authMethod: "subscription" }, undefined)).toEqual({
      systemPrompt: { type: "preset", preset: "claude_code" },
    });
  });

  it("load nothing from disk for a /chat turn with the API key, which a task run could have planted", () => {
    const { board: _board, ...chat } = turn;
    const plain = { systemPrompt: { type: "preset", preset: "claude_code" } };
    const closed = { ...plain, strictMcpConfig: true, settingSources: [] };
    expect(turnOptions({ ...chat, authMethod: "api_key" }, undefined)).toEqual(closed);
    // Absent means the API key auth method.
    const { authMethod: _authMethod, ...unset } = chat;
    expect(turnOptions(unset, undefined)).toEqual(closed);
  });

  it("never put the run token, the Redis token or any model provider key in Claude Code's env", () => {
    const harness = harnessEnv(
      {
        ...env,
        ANTHROPIC_API_KEY: "sk-ant-api03-company-key",
        ANTHROPIC_AUTH_TOKEN: "x",
        CLAUDE_CODE_OAUTH_TOKEN: "y",
        HOME: "/home/agent",
      },
      // Even if the order said api_key, a task run's env drops every key.
      { ...turn, authMethod: "api_key" },
    );
    expect(harness).not.toHaveProperty("FACTORY_BOARD_TOKEN");
    expect(harness).not.toHaveProperty("UPSTASH_REDIS_REST_TOKEN");
    expect(harness).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(harness).not.toHaveProperty("ANTHROPIC_AUTH_TOKEN");
    expect(harness).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
    expect(harness.HOME).toBe("/home/agent");
  });
});

describe("a machine's run order for a task run", () => {
  const order: RunOrder = {
    v: 1,
    kind: "run",
    machineId: M,
    kv: 1,
    issuedAt: 1,
    orderKey: `${T}:1:run`,
    sessionId: S,
    turnId: T,
    attempt: 1,
    conversationId: S,
    text: "You are working on task #12.",
    model: null,
    authMethod: "subscription",
    runnerVersion: "0123456789abcdef",
    board,
    sealedBoardToken: "AbC-_sealed",
  };

  it("keeps board and sealedBoardToken through the supervisor's parser", () => {
    expect(parseMachineOrder(order)).toEqual(order);
  });

  it("refuses a task run order with the API key, or with half of its fields", () => {
    expect(parseMachineOrder({ ...order, authMethod: "api_key", sealedApiKey: "AbC" })).toBeNull();
    expect(parseMachineOrder({ ...order, sealedApiKey: "AbC" })).toBeNull();
    const { sealedBoardToken: _sealed, ...noToken } = order;
    expect(parseMachineOrder(noToken)).toBeNull();
    const { board: _board, ...noBoard } = order;
    expect(parseMachineOrder(noBoard)).toBeNull();
    expect(parseMachineOrder({ ...order, board: { ...board, profile: "claude" } })).toBeNull();
  });

  it("gives the runner the board, and the token only in the root-only env file", () => {
    const json = turnInputJson(order);
    expect(JSON.parse(json).board).toEqual(board);
    expect(json).not.toContain("AbC-_sealed");
    expect(parseTurnInput(json).board).toEqual(board);
    const file = runnerEnvFile({
      redisUrl: "https://example.upstash.io",
      redisToken: "redis",
      apiKey: null,
      boardToken: "ftt_board-token-value",
    });
    expect(file).toContain("FACTORY_BOARD_TOKEN=ftt_board-token-value\n");
    expect(file).not.toContain("ANTHROPIC_API_KEY");
  });

  it("holds no company-wide secret but the Redis token, the one known exception (doc 17)", () => {
    const file = runnerEnvFile({
      redisUrl: "https://example.upstash.io",
      redisToken: "redis",
      apiKey: null,
      boardToken: "ftt_board-token-value",
    });
    const names = file
      .trim()
      .split("\n")
      .map((line) => line.slice(0, line.indexOf("=")));
    // UPSTASH_REDIS_REST_TOKEN is the shared Redis token every runner on a machine holds today,
    // and the agent can read it (design 2.9, doc 17's known limits). It stays the one exception
    // until each machine gets its own Upstash user; task runs stay off on production until then.
    // Any other secret added here fails this test.
    expect(names.sort()).toEqual(
      [
        "CLAUDE_CONFIG_DIR",
        "FACTORY_BOARD_TOKEN",
        "HOME",
        "PATH",
        "UPSTASH_REDIS_REST_TOKEN",
        "UPSTASH_REDIS_REST_URL",
      ].sort(),
    );
  });

  it("never writes the API key into a task run's env file", () => {
    expect(() =>
      runnerEnvFile({
        redisUrl: "https://example.upstash.io",
        redisToken: "redis",
        apiKey: "sk-ant-api03-company-key",
        boardToken: "ftt_board-token-value",
      }),
    ).toThrow(/never gets the API key/);
  });
});

describe("redaction of the subscription's own tokens", () => {
  it("reads the access and refresh tokens from Claude Code's credentials file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "factory-creds-"));
    try {
      await writeFile(
        join(dir, ".credentials.json"),
        JSON.stringify({
          claudeAiOauth: {
            accessToken: "sk-ant-oat01-access",
            refreshToken: "sk-ant-ort01-refresh",
          },
        }),
      );
      const tokens = await subscriptionTokens({ CLAUDE_CONFIG_DIR: dir });
      expect(tokens).toEqual(["sk-ant-oat01-access", "sk-ant-ort01-refresh"]);
      expect(redact("leaked sk-ant-oat01-access here", tokens)).not.toContain(
        "sk-ant-oat01-access",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("gives none when there is no credentials file", async () => {
    expect(await subscriptionTokens({ CLAUDE_CONFIG_DIR: "/nonexistent/factory" })).toEqual([]);
  });
});
