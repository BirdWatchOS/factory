/** Reads the runner's settings from its env, with errors a person can act on. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AuthMethod, TurnBoard, TurnInput } from "../generic/types.ts";

export interface RunnerEnv {
  input: TurnInput;
  redisUrl: string;
  redisToken: string;
  /** A task run's token for the board's MCP server (FACTORY_BOARD_TOKEN), only with input.board. */
  boardToken?: string;
}

/** The most characters of a task run's rules. */
const RULES_MAX = 4000;

/** A setup problem. Its message is safe to print: it never holds a value from the env. */
export class RunnerSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunnerSetupError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readRunnerEnv(env: Record<string, string | undefined>): RunnerEnv {
  const input = parseTurnInput(env.FACTORY_TURN);
  const redisUrl = env.UPSTASH_REDIS_REST_URL;
  const redisToken = env.UPSTASH_REDIS_REST_TOKEN;
  if (!redisUrl || !redisToken) {
    throw new RunnerSetupError(
      "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set: the runner writes the chat turn's events to Redis.",
    );
  }
  if (!input.board) return { input, redisUrl, redisToken };
  // A task run's text steers the agent, so it never runs on a model provider's key (D150).
  if (input.authMethod !== "subscription") {
    throw new RunnerSetupError("A task run's chat turn uses the subscription auth method only.");
  }
  const boardToken = env.FACTORY_BOARD_TOKEN;
  if (!boardToken) {
    throw new RunnerSetupError(
      "FACTORY_BOARD_TOKEN must be set for a task run: the harness reaches the board with it.",
    );
  }
  return { input, redisUrl, redisToken, boardToken };
}

/** Checks FACTORY_TURN.board: a task run's board, with no secret in it. */
function parseBoard(value: unknown): TurnBoard {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RunnerSetupError("FACTORY_TURN.board must be a JSON object when it is set.");
  }
  const board = value as Record<string, unknown>;
  let url: URL | null = null;
  try {
    url = typeof board.url === "string" ? new URL(board.url) : null;
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "https:" && url.hostname !== "localhost")) {
    throw new RunnerSetupError("FACTORY_TURN.board.url must be the board's https MCP address.");
  }
  if (board.profile !== "task-run") {
    throw new RunnerSetupError("FACTORY_TURN.board.profile must be task-run.");
  }
  if (typeof board.rules !== "string" || board.rules.length > RULES_MAX) {
    throw new RunnerSetupError(`FACTORY_TURN.board.rules must be text of at most ${RULES_MAX}.`);
  }
  if (typeof board.runId !== "string" || !UUID.test(board.runId)) {
    throw new RunnerSetupError("FACTORY_TURN.board.runId must be a UUID.");
  }
  return { url: url.href, profile: "task-run", rules: board.rules, runId: board.runId };
}

export function parseTurnInput(raw: string | undefined): TurnInput {
  if (!raw) {
    throw new RunnerSetupError(
      "FACTORY_TURN is not set. The runner is started with the chat turn as JSON in FACTORY_TURN (TurnInput in generic/types.ts).",
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new RunnerSetupError("FACTORY_TURN is not valid JSON.");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RunnerSetupError("FACTORY_TURN must be a JSON object.");
  }
  const turn = value as Record<string, unknown>;
  for (const field of ["sessionId", "turnId", "conversationId"] as const) {
    const id = turn[field];
    if (typeof id !== "string" || !UUID.test(id)) {
      throw new RunnerSetupError(`FACTORY_TURN.${field} must be a UUID.`);
    }
  }
  if (typeof turn.attempt !== "number" || !Number.isInteger(turn.attempt) || turn.attempt < 1) {
    throw new RunnerSetupError("FACTORY_TURN.attempt must be a whole number of at least 1.");
  }
  if (typeof turn.text !== "string" || turn.text.trim().length === 0) {
    throw new RunnerSetupError("FACTORY_TURN.text must be a non-empty string.");
  }
  if (typeof turn.cwd !== "string" || !turn.cwd.startsWith("/")) {
    throw new RunnerSetupError("FACTORY_TURN.cwd must be an absolute path.");
  }
  if (turn.model !== undefined && (typeof turn.model !== "string" || turn.model.length === 0)) {
    throw new RunnerSetupError("FACTORY_TURN.model must be a non-empty string when it is set.");
  }
  if (
    turn.authMethod !== undefined &&
    turn.authMethod !== "api_key" &&
    turn.authMethod !== "subscription"
  ) {
    throw new RunnerSetupError(
      "FACTORY_TURN.authMethod must be api_key or subscription when it is set.",
    );
  }
  return {
    sessionId: turn.sessionId as string,
    turnId: turn.turnId as string,
    attempt: turn.attempt,
    text: turn.text,
    conversationId: turn.conversationId as string,
    cwd: turn.cwd,
    ...(turn.model ? { model: turn.model as string } : {}),
    ...(turn.authMethod ? { authMethod: turn.authMethod as AuthMethod } : {}),
    ...(turn.board !== undefined ? { board: parseBoard(turn.board) } : {}),
  };
}

/**
 * The subscription login's access and refresh tokens, for the runner's redaction list: Claude
 * Code keeps them in <CLAUDE_CONFIG_DIR>/.credentials.json on Linux (unverified against every
 * Claude Code version; a missing or odd file gives none). Never logged.
 */
export async function subscriptionTokens(
  env: Record<string, string | undefined>,
): Promise<string[]> {
  const dir = env.CLAUDE_CONFIG_DIR || (env.HOME ? join(env.HOME, ".claude") : null);
  if (!dir) return [];
  try {
    const value = JSON.parse(await readFile(join(dir, ".credentials.json"), "utf8")) as unknown;
    const oauth = (value as { claudeAiOauth?: Record<string, unknown> } | null)?.claudeAiOauth;
    return [oauth?.accessToken, oauth?.refreshToken].filter(
      (t): t is string => typeof t === "string" && t.length >= 8,
    );
  } catch {
    return [];
  }
}
