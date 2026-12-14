/**
 * Turns Claude Agent SDK messages into Factory events. Pure: no I/O, so it is unit-tested on its
 * own (map.test.ts). The provider keeps one MapState per turn.
 */
import type {
  SDKAssistantMessage,
  SDKAssistantMessageError,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { TurnResult } from "../generic/provider.ts";
import type {
  HarnessError,
  HarnessEventBody,
  Item,
  Preview,
  ToolKind,
  Usage,
} from "../generic/types.ts";

export const PREVIEW_MAX_CHARS = 4096;

type ToolItem = Extract<Item, { kind: "tool" }>;

export interface MapState {
  turnId: string;
  /** Tool calls that started and have no result yet, by tool_use id. */
  openTools: Map<string, ToolItem>;
  /** Content blocks seen so far per API message id. The SDK can deliver one message's blocks in several SDK messages. */
  blocksSeen: Map<string, number>;
  /** The last API error Claude Code reported on an assistant message. */
  lastApiError?: SDKAssistantMessageError;
  /** Whether any message came from the harness. */
  started: boolean;
}

export function createMapState(turnId: string): MapState {
  return { turnId, openTools: new Map(), blocksSeen: new Map(), started: false };
}

export interface Mapped {
  events: HarnessEventBody[];
  /** Set when the message ends the turn. */
  result?: TurnResult;
}

export function mapMessage(state: MapState, message: SDKMessage): Mapped {
  state.started = true;
  switch (message.type) {
    case "assistant":
      return { events: mapAssistant(state, message) };
    case "user":
      return { events: "isReplay" in message && message.isReplay ? [] : mapUser(state, message) };
    case "result":
      return { events: [], result: mapResult(state, message) };
    default:
      return { events: [] };
  }
}

/**
 * Ends every tool call that is still open, for a turn that did not complete. Returns the events
 * and forgets the calls.
 */
export function closeOpenTools(
  state: MapState,
  status: "interrupted" | "failed",
): HarnessEventBody[] {
  const events: HarnessEventBody[] = [];
  for (const item of state.openTools.values()) {
    events.push({ type: "item.completed", turnId: state.turnId, item: { ...item, status } });
  }
  state.openTools.clear();
  return events;
}

export function toolKind(name: string): ToolKind {
  if (name.startsWith("mcp__")) return "mcp";
  switch (name) {
    case "Bash":
      return "command";
    case "Edit":
    case "Write":
    case "MultiEdit":
    case "NotebookEdit":
      return "file_change";
    case "Read":
    case "Glob":
    case "Grep":
    case "LS":
      return "read";
    case "WebFetch":
    case "WebSearch":
      return "web";
    case "Task":
    case "Agent":
      return "subagent";
    default:
      return "other";
  }
}

/** Cuts text to at most max characters, without splitting a surrogate pair. */
export function preview(text: string, max = PREVIEW_MAX_CHARS): Preview {
  if (text.length <= max) return { text, truncated: false };
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}

function mapAssistant(state: MapState, message: SDKAssistantMessage): HarnessEventBody[] {
  if (message.error) state.lastApiError = message.error;
  // A subagent's own messages stay inside its Task or Agent tool item.
  if (message.parent_tool_use_id) return [];
  const api = message.message;
  const offset = state.blocksSeen.get(api.id) ?? 0;
  state.blocksSeen.set(api.id, offset + api.content.length);
  const events: HarnessEventBody[] = [];
  api.content.forEach((block, index) => {
    if (block.type === "text") {
      if (block.text.length === 0) return;
      events.push({
        type: "item.completed",
        turnId: state.turnId,
        item: { id: `${api.id}:${offset + index}`, kind: "message", text: block.text },
      });
    } else if (block.type === "tool_use") {
      const item: ToolItem = {
        id: block.id,
        kind: "tool",
        tool: toolKind(block.name),
        name: block.name,
        input: preview(stringify(block.input)),
        status: "running",
      };
      state.openTools.set(block.id, item);
      events.push({ type: "item.started", turnId: state.turnId, item });
    }
  });
  return events;
}

function mapUser(state: MapState, message: SDKUserMessage): HarnessEventBody[] {
  if (message.parent_tool_use_id) return [];
  const content = message.message.content;
  if (typeof content === "string") return [];
  const events: HarnessEventBody[] = [];
  for (const block of content) {
    if (block.type !== "tool_result") continue;
    const started = state.openTools.get(block.tool_use_id);
    if (!started) continue;
    state.openTools.delete(block.tool_use_id);
    events.push({
      type: "item.completed",
      turnId: state.turnId,
      item: {
        ...started,
        status: block.is_error ? "failed" : "done",
        output: preview(toolResultText(block.content)),
      },
    });
  }
  return events;
}

function mapResult(state: MapState, message: SDKResultMessage): TurnResult {
  const usage: Usage = {
    inputTokens: message.usage.input_tokens ?? 0,
    cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    outputTokens: message.usage.output_tokens ?? 0,
    costUsd: message.total_cost_usd,
  };
  if (message.subtype === "success" && !message.is_error) {
    return { outcome: "completed", finalText: message.result, usage };
  }
  return { outcome: "failed", usage, error: resultError(state, message) };
}

function resultError(state: MapState, message: SDKResultMessage): HarnessError {
  const text = message.subtype === "success" ? message.result : (message.errors[0] ?? "");
  if (/no conversation found/i.test(text)) {
    return {
      code: "conversation_missing",
      message: "Claude Code could not find the conversation to resume.",
    };
  }
  const short = oneLine(text, 300);
  if (message.subtype === "error_max_turns") {
    return { code: "unknown", message: "Claude Code reached its limit of turns." };
  }
  if (message.subtype === "error_max_budget_usd") {
    return { code: "unknown", message: "Claude Code reached its spending limit." };
  }
  const code = apiErrorCode(state.lastApiError);
  return { code, message: short || "Claude Code ended the turn with an error." };
}

function apiErrorCode(error: SDKAssistantMessageError | undefined): HarnessError["code"] {
  switch (error) {
    case undefined:
      return "unknown";
    case "authentication_failed":
    case "oauth_org_not_allowed":
    case "account_on_hold":
    case "verification_required":
    case "billing_error":
    case "cloud_credential_error":
      return "auth";
    case "rate_limit":
    case "overloaded":
      return "rate_limit";
    default:
      return "api";
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part !== "object" || part === null) continue;
    const block = part as { type?: unknown; text?: unknown };
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
    else if (block.type === "image") parts.push("[image]");
  }
  return parts.join("\n");
}

function stringify(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}) ?? "";
  } catch {
    return String(value);
  }
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
