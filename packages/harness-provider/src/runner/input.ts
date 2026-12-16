/** Reads the runner's settings from its env, with errors a person can act on. */
import type { AuthMethod, TurnInput } from "../generic/types.ts";

export interface RunnerEnv {
  input: TurnInput;
  redisUrl: string;
  redisToken: string;
}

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
  return { input, redisUrl, redisToken };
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
  };
}
