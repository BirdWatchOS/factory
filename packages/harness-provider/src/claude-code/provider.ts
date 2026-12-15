/**
 * The Claude Code provider: runs one turn through the Claude Agent SDK's query().
 *
 * The conversation id is the chat's session id, which the backend makes when the chat is created. A
 * new conversation is started with that id; later turns resume it from Claude's config folder on
 * the sandbox's disk.
 * Claude Code runs with every permission granted: the sandbox is the guard.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Provider, TurnContext, TurnResult } from "../generic/provider.ts";
import type { TurnInput } from "../generic/types.ts";
import { closeOpenTools, createMapState, mapMessage } from "./map.ts";

/**
 * The prompt for one run of a turn: the person's message, or, for a restarted runner that resumes
 * the conversation, a note that carries the message. The runner cannot tell whether the cut-off
 * run got the message into the conversation, so the note always holds it.
 */
// After t3code@cba2f06 apps/server/src/orchestration-v2/RestartContinuation.ts (the prompt that
// carries on a turn a restart cut off).
export function turnPrompt(input: TurnInput, open: TurnContext["open"]): string {
  if (input.attempt === 1 || open === "new") return input.text;
  return [
    "Your previous run was cut off before it finished. This is the message you were working on:",
    input.text,
    "If the conversation above already shows you working on it, carry on from where you stopped and do not redo finished steps. Otherwise, start on it now.",
  ].join("\n\n");
}

/** Env variables Claude Code must not see. */
const HIDDEN_ENV = ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "FACTORY_TURN"];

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

  const env: Record<string, string | undefined> = { ...process.env };
  for (const name of HIDDEN_ENV) delete env[name];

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
        systemPrompt: { type: "preset", preset: "claude_code" },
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
