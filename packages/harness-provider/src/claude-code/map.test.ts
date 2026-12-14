import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import {
  PREVIEW_MAX_CHARS,
  closeOpenTools,
  createMapState,
  mapMessage,
  preview,
  toolKind,
} from "./map.ts";

const TURN = "turn-1";

/** Test messages carry only the fields the mapper reads. */
const sdk = (message: unknown) => message as SDKMessage;

const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}) =>
  sdk({
    type: "assistant",
    message: { id, content },
    parent_tool_use_id: null,
    uuid: "u",
    session_id: "s",
    ...extra,
  });

const toolResult = (toolUseId: string, content: unknown, isError = false) =>
  sdk({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: toolUseId, content, is_error: isError }],
    },
    parent_tool_use_id: null,
  });

const usage = {
  input_tokens: 10,
  output_tokens: 5,
  cache_read_input_tokens: 100,
  cache_creation_input_tokens: 20,
};

describe("mapMessage", () => {
  it("turns a text block into a completed message item", () => {
    const state = createMapState(TURN);
    const { events, result } = mapMessage(
      state,
      assistant("msg_1", [{ type: "text", text: "Hello" }]),
    );
    expect(result).toBeUndefined();
    expect(events).toEqual([
      {
        type: "item.completed",
        turnId: TURN,
        item: { id: "msg_1:0", kind: "message", text: "Hello" },
      },
    ]);
  });

  it("keeps block indexes unique when one API message arrives in several SDK messages", () => {
    const state = createMapState(TURN);
    const first = mapMessage(state, assistant("msg_1", [{ type: "thinking", thinking: "hm" }]));
    const second = mapMessage(state, assistant("msg_1", [{ type: "text", text: "a" }]));
    const third = mapMessage(state, assistant("msg_1", [{ type: "text", text: "b" }]));
    const other = mapMessage(state, assistant("msg_2", [{ type: "text", text: "c" }]));
    expect(first.events).toEqual([]);
    expect(
      [...second.events, ...third.events, ...other.events].map((e) => "item" in e && e.item.id),
    ).toEqual(["msg_1:1", "msg_1:2", "msg_2:0"]);
  });

  it("starts a tool item for a tool_use block and completes it from its tool_result", () => {
    const state = createMapState(TURN);
    const started = mapMessage(
      state,
      assistant("msg_1", [
        { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
      ]),
    );
    const startedItem = {
      id: "toolu_1",
      kind: "tool",
      tool: "command",
      name: "Bash",
      input: { text: '{"command":"ls"}', truncated: false },
      status: "running",
    };
    expect(started.events).toEqual([{ type: "item.started", turnId: TURN, item: startedItem }]);

    const done = mapMessage(state, toolResult("toolu_1", "a.txt\nb.txt"));
    expect(done.events).toEqual([
      {
        type: "item.completed",
        turnId: TURN,
        item: {
          ...startedItem,
          status: "done",
          output: { text: "a.txt\nb.txt", truncated: false },
        },
      },
    ]);
    expect(state.openTools.size).toBe(0);
  });

  it("marks a tool_result with is_error as failed and joins text parts", () => {
    const state = createMapState(TURN);
    mapMessage(state, assistant("msg_1", [{ type: "tool_use", id: "t", name: "Read", input: {} }]));
    const { events } = mapMessage(
      state,
      toolResult(
        "t",
        [
          { type: "text", text: "no such file" },
          { type: "image", source: {} },
        ],
        true,
      ),
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "item.completed",
      item: { id: "t", tool: "read", status: "failed", output: { text: "no such file\n[image]" } },
    });
  });

  it("ignores tool results for tools it never saw start", () => {
    const state = createMapState(TURN);
    expect(mapMessage(state, toolResult("unknown", "x")).events).toEqual([]);
  });

  it("ignores a subagent's own messages", () => {
    const state = createMapState(TURN);
    const inner = assistant("msg_9", [{ type: "text", text: "inside" }], {
      parent_tool_use_id: "toolu_task",
    });
    expect(mapMessage(state, inner).events).toEqual([]);
  });

  it("ignores system messages, string user messages and replays", () => {
    const state = createMapState(TURN);
    expect(mapMessage(state, sdk({ type: "system", subtype: "init" })).events).toEqual([]);
    expect(
      mapMessage(
        state,
        sdk({ type: "user", message: { role: "user", content: "hi" }, parent_tool_use_id: null }),
      ).events,
    ).toEqual([]);
    mapMessage(state, assistant("m", [{ type: "tool_use", id: "t", name: "Bash", input: {} }]));
    const replay = sdk({
      type: "user",
      isReplay: true,
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x" }] },
      parent_tool_use_id: null,
    });
    expect(mapMessage(state, replay).events).toEqual([]);
  });

  it("turns a successful result into a completed turn with usage", () => {
    const state = createMapState(TURN);
    const { result, events } = mapMessage(
      state,
      sdk({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "pong",
        usage,
        total_cost_usd: 0.01,
      }),
    );
    expect(events).toEqual([]);
    expect(result).toEqual({
      outcome: "completed",
      finalText: "pong",
      usage: {
        inputTokens: 10,
        cacheReadTokens: 100,
        cacheWriteTokens: 20,
        outputTokens: 5,
        costUsd: 0.01,
      },
    });
  });

  it("fails the turn with the API error's kind when the result is an error", () => {
    const state = createMapState(TURN);
    mapMessage(
      state,
      assistant("m", [{ type: "text", text: "Invalid API key" }], {
        error: "authentication_failed",
      }),
    );
    const { result } = mapMessage(
      state,
      sdk({
        type: "result",
        subtype: "success",
        is_error: true,
        result: "Invalid API key",
        usage,
        total_cost_usd: 0,
      }),
    );
    expect(result).toMatchObject({
      outcome: "failed",
      error: { code: "auth", message: "Invalid API key" },
    });
  });

  it("reports a missing conversation", () => {
    const state = createMapState(TURN);
    const { result } = mapMessage(
      state,
      sdk({
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        errors: ["No conversation found with session ID: abc"],
        usage,
        total_cost_usd: 0,
      }),
    );
    expect(result?.outcome).toBe("failed");
    expect(result?.error?.code).toBe("conversation_missing");
  });
});

describe("closeOpenTools", () => {
  it("ends every open tool with the given status", () => {
    const state = createMapState(TURN);
    mapMessage(state, assistant("m", [{ type: "tool_use", id: "t1", name: "Grep", input: {} }]));
    expect(closeOpenTools(state, "interrupted")).toEqual([
      {
        type: "item.completed",
        turnId: TURN,
        item: expect.objectContaining({ id: "t1", status: "interrupted" }),
      },
    ]);
    expect(closeOpenTools(state, "interrupted")).toEqual([]);
  });
});

describe("toolKind", () => {
  it.each([
    ["Bash", "command"],
    ["Edit", "file_change"],
    ["Write", "file_change"],
    ["MultiEdit", "file_change"],
    ["NotebookEdit", "file_change"],
    ["Read", "read"],
    ["Glob", "read"],
    ["Grep", "read"],
    ["LS", "read"],
    ["WebFetch", "web"],
    ["WebSearch", "web"],
    ["mcp__factory__post", "mcp"],
    ["Task", "subagent"],
    ["Agent", "subagent"],
    ["TodoWrite", "other"],
  ])("%s is %s", (name, kind) => {
    expect(toolKind(name)).toBe(kind);
  });
});

describe("preview", () => {
  it("keeps short text whole", () => {
    expect(preview("abc")).toEqual({ text: "abc", truncated: false });
  });

  it("cuts long text to the limit", () => {
    const cut = preview("x".repeat(PREVIEW_MAX_CHARS + 10));
    expect(cut.truncated).toBe(true);
    expect(cut.text).toHaveLength(PREVIEW_MAX_CHARS);
  });

  it("does not split a surrogate pair", () => {
    const cut = preview(`ab\u{1F600}cd`, 3);
    expect(cut).toEqual({ text: "ab", truncated: true });
  });
});
