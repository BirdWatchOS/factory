/**
 * The runner's environment on a machine. Secrets (the Redis token and, for the API key auth
 * method, the model provider's API key) go in a root-only env file that systemd reads when it
 * starts the unit; the chat turn itself (TurnInput) holds no secret and goes by --setenv.
 */
import type { TurnInput } from "../generic/types.ts";
import type { RunOrder } from "../machine/protocol.ts";

export const AGENT_HOME = "/home/agent";
/** Claude Code's folder for every session on the machine: conversations and the subscription login. */
export const AGENT_CONFIG_DIR = "/home/agent/.claude";
export const SESSIONS_DIR = "/home/agent/sessions";
/** Root-only (0700): each runner's env file, deleted once the runner started. */
export const ENV_DIR = "/run/factory/env";
export const AGENT_PATH = "/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin";

export function sessionWorkDir(sessionId: string): string {
  return `${SESSIONS_DIR}/${sessionId}/work`;
}

export function envFilePath(sessionId: string): string {
  return `${ENV_DIR}/${sessionId}.env`;
}

/** Printable ASCII without spaces, quotes or backslashes: systemd reads these as they are. */
const PLAIN_VALUE = /^[\x21-\x7e]+$/;
const SPECIAL = /["'\\]/;

export class EnvValueError extends Error {
  constructor(name: string) {
    // Names only, never the value.
    super(`${name} has characters an env file cannot hold as they are.`);
    this.name = "EnvValueError";
  }
}

/** The env file of one runner: `KEY=value` lines. Throws EnvValueError for a value it cannot hold. */
export function runnerEnvFile(settings: {
  redisUrl: string;
  redisToken: string;
  apiKey: string | null;
}): string {
  const entries: [string, string][] = [
    ["UPSTASH_REDIS_REST_URL", settings.redisUrl],
    ["UPSTASH_REDIS_REST_TOKEN", settings.redisToken],
    ["HOME", AGENT_HOME],
    ["CLAUDE_CONFIG_DIR", AGENT_CONFIG_DIR],
    ["PATH", AGENT_PATH],
  ];
  if (settings.apiKey !== null) entries.push(["ANTHROPIC_API_KEY", settings.apiKey]);
  for (const [name, value] of entries) {
    if (!PLAIN_VALUE.test(value) || SPECIAL.test(value)) throw new EnvValueError(name);
  }
  return entries.map(([name, value]) => `${name}=${value}\n`).join("");
}

/** The runner's FACTORY_TURN for a run order: the order's chat turn in the session's folder. */
export function turnInputJson(order: RunOrder): string {
  const input: TurnInput = {
    sessionId: order.sessionId,
    turnId: order.turnId,
    attempt: order.attempt,
    text: order.text,
    conversationId: order.conversationId,
    cwd: sessionWorkDir(order.sessionId),
    ...(order.model !== null ? { model: order.model } : {}),
    authMethod: order.authMethod,
  };
  return JSON.stringify(input);
}
