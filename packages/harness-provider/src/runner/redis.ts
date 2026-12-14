/**
 * A small client for Upstash Redis's REST API, built on fetch so the runner needs no Redis
 * package. Docs: https://upstash.com/docs/redis/features/restapi
 */

export type RedisArg = string | number;

export interface RedisClient {
  /** Runs one command and resolves its result. */
  command(args: readonly RedisArg[]): Promise<unknown>;
  /** Runs several commands in one request and resolves their results in order. */
  pipeline(commands: readonly (readonly RedisArg[])[]): Promise<unknown[]>;
}

export interface RedisOptions {
  url: string;
  token: string;
  /** Per request. Default 15 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Its message never holds the URL or the token. */
export class RedisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RedisError";
  }
}

export function createRedis(options: RedisOptions): RedisClient {
  const url = options.url.replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function post(path: string, body: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(url + path, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      throw new RedisError(`Redis request failed (${name})`);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new RedisError(`Redis answered HTTP ${response.status} without JSON`);
    }
    if (!response.ok && !isRecord(json) && !Array.isArray(json)) {
      throw new RedisError(`Redis answered HTTP ${response.status}`);
    }
    return json;
  }

  return {
    async command(args) {
      return unwrap(await post("", args.map(String)));
    },
    async pipeline(commands) {
      const json = await post(
        "/pipeline",
        commands.map((args) => args.map(String)),
      );
      if (!Array.isArray(json)) return [unwrap(json)];
      return json.map(unwrap);
    },
  };
}

function unwrap(reply: unknown): unknown {
  if (!isRecord(reply)) throw new RedisError("Redis answered in an unknown shape");
  if ("error" in reply) throw new RedisError(`Redis: ${String(reply.error).slice(0, 200)}`);
  return reply.result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
