/**
 * The Claude Code part of the harness provider: runs one chat turn through the Claude Agent
 * SDK's query().
 *
 * The conversation id is the chat's session id, which the backend makes when the chat is created. A
 * new conversation is started with that id; later chat turns resume it from Claude's config folder
 * on the host's disk.
 * Claude Code runs with every permission granted: the host is the guard.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider, TurnContext, TurnResult } from "../generic/provider.ts";
import type { TurnInput } from "../generic/types.ts";
import { closeOpenTools, createMapState, mapMessage } from "./map.ts";

/**
 * The prompt for one run of a chat turn: the person's message, or, for a restarted runner that
 * resumes the conversation, a note that carries the message. The runner cannot tell whether the
 * cut-off run got the message into the conversation, so the note always holds it.
 */
// After t3code@cba2f06 apps/server/src/orchestration-v2/RestartContinuation.ts (the prompt that
// carries on a chat turn a restart cut off).
export function turnPrompt(input: TurnInput, open: TurnContext["open"]): string {
  if (input.attempt === 1 || open === "new") return input.text;
  return [
    "Your previous run was cut off before it finished. This is the message you were working on:",
    input.text,
    "If the conversation above already shows you working on it, carry on from where you stopped and do not redo finished steps. Otherwise, start on it now.",
  ].join("\n\n");
}

/** Env variables Claude Code must not see. */
const HIDDEN_ENV = [
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "FACTORY_TURN",
  "FACTORY_BOARD_TOKEN",
];

/**
 * Env variables that would make Claude Code sign in some other way than the subscription login on
 * the machine. They are removed when the auth method is subscription, so a key left in the env
 * can never take over a subscription session.
 */
export const SUBSCRIPTION_HIDDEN_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
] as const;

/**
 * The env Claude Code runs with: a copy of env without the runner's own settings and, for the
 * subscription auth method, without SUBSCRIPTION_HIDDEN_ENV.
 */
export function harnessEnv(
  env: Record<string, string | undefined>,
  input: TurnInput,
): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = { ...env };
  for (const name of HIDDEN_ENV) delete result[name];
  // A task run's text is written by many people and steers the agent (D150), so no model
  // provider key is ever in its env, whatever the auth method says.
  if (input.authMethod === "subscription" || input.board) {
    for (const name of SUBSCRIPTION_HIDDEN_ENV) delete result[name];
  }
  return result;
}

/** A turn whose Claude Code env holds a model provider's key: the API key auth method, not a task run. */
function holdsApiKey(input: TurnInput): boolean {
  return input.authMethod !== "subscription" && !input.board;
}

/**
 * The Claude Agent SDK options of a chat turn beyond the defaults.
 *
 * A task run's chat turn (input.board set): the board's MCP server with the run token, and nothing
 * else from disk or settings, so no other server or setting joins the run; the run's rules
 * appended to the system prompt. The SDK sends the MCP settings to Claude Code on stdin
 * (mcpServersDelivery "initialize", the default), never in its command line.
 *
 * A turn with the API key auth method loads no settings files, CLAUDE.md files or MCP servers
 * from disk either. On a machine every session runs as one Linux user, so a task run could have
 * written a hook or an MCP server into those files earlier, and Claude Code would run it here with
 * the API key in its env (design 2.9, doc 17's known limits).
 *
 * A /chat turn with the subscription keeps Claude Code's defaults.
 */
export function turnOptions(
  input: TurnInput,
  boardToken: string | undefined,
): {
  mcpServers?: Record<string, { type: "http"; url: string; headers: Record<string, string> }>;
  strictMcpConfig?: boolean;
  settingSources?: [];
  systemPrompt: { type: "preset"; preset: "claude_code"; append?: string };
} {
  if (!input.board) {
    if (!holdsApiKey(input)) return { systemPrompt: { type: "preset", preset: "claude_code" } };
    return {
      strictMcpConfig: true,
      settingSources: [],
      systemPrompt: { type: "preset", preset: "claude_code" },
    };
  }
  if (!boardToken) throw new Error("A task run's chat turn needs its board token.");
  return {
    mcpServers: {
      factory: {
        type: "http",
        url: input.board.url,
        headers: { authorization: `Bearer ${boardToken}` },
      },
    },
    strictMcpConfig: true,
    settingSources: [],
    systemPrompt: { type: "preset", preset: "claude_code", append: input.board.rules },
  };
}

export function createClaudeCodeProvider(): Provider {
  return {
    id: "claude-code",
    runTurn,
    hasConversation,
  };
}

async function runTurn(ctx: TurnContext): Promise<TurnResult> {
  const { input } = ctx;
  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  if (ctx.signal.aborted) abortController.abort();
  else ctx.signal.addEventListener("abort", onAbort, { once: true });

  const env = harnessEnv(process.env, input);
  const options = turnOptions(input, ctx.boardToken);

  const prompt = turnPrompt(input, ctx.open);
  const state = createMapState(input.turnId);
  let result: TurnResult | undefined;
  try {
    const messages = query({
      prompt,
      options: {
        cwd: input.cwd,
        abortController,
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        ...options,
        env,
        ...(input.model ? { model: input.model } : {}),
        ...(ctx.open === "new"
          ? { sessionId: input.conversationId }
          : { resume: input.conversationId }),
        stderr: (data) => {
          for (const line of data.split("\n")) {
            if (line.trim()) ctx.log(`claude: ${line.slice(0, 500)}`);
          }
        },
      },
    });
    for await (const message of messages) {
      const mapped = mapMessage(state, message);
      for (const event of mapped.events) ctx.emit(event);
      if (mapped.result) result = mapped.result;
    }
  } catch (error) {
    if (!ctx.signal.aborted) {
      ctx.log(`claude code stopped with an error: ${errorText(error)}`);
      result ??= {
        outcome: "failed",
        error: state.started
          ? { code: "unknown", message: "Claude Code stopped with an error." }
          : { code: "startup", message: "Claude Code could not start." },
      };
    }
  } finally {
    ctx.signal.removeEventListener("abort", onAbort);
  }

  if (!result) {
    result = ctx.signal.aborted
      ? { outcome: "interrupted" }
      : {
          outcome: "failed",
          error: { code: "unknown", message: "Claude Code ended without a result." },
        };
  }
  if (result.outcome !== "completed") {
    for (const event of closeOpenTools(
      state,
      result.outcome === "interrupted" ? "interrupted" : "failed",
    )) {
      ctx.emit(event);
    }
  }
  return result;
}

/** True when $CLAUDE_CONFIG_DIR/projects/<any>/<conversationId>.jsonl exists. */
async function hasConversation(conversationId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return false;
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  const projects = join(configDir, "projects");
  let dirs;
  try {
    dirs = await readdir(projects, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    try {
      await access(join(projects, dir.name, `${conversationId}.jsonl`));
      return true;
    } catch {
      // Not in this project folder.
    }
  }
  return false;
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, " ").slice(0, 500);
}
