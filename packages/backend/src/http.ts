// The board's HTTP API under /api/v1 (docs/plans/board/07-interfaces.md). The web app's /api/v1
// route hands each request to handleBoardApi, so agents call
// https://factory.birdwatch.com/api/v1/... with Authorization: Bearer <token>.
// apps/factory/src/app/api/auth/[[...all]]/route.ts serves Better Auth's /api/auth routes.
// Each request is charged once to its token's rate limits (src/rateLimits.ts) before it routes;
// a task batch weighs one write per 10 tasks.
// The MCP server (apps/factory/src/lib/mcp.ts) charges each tool call itself and calls this API
// in process with { preCharged: true }, so a tool that makes several calls counts once; a search
// still counts toward the search limit. Only that function argument skips the charge.
// Every write gets the request's IP address and browser, and the token's ID, for the audit log.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";

import * as b from "./boardApi";
import { type CallOptions, type FunctionDef, runMutation, runQuery } from "./functions";
import { isBoardError } from "./lib/errors";
import { requestInfo } from "./lib/request";
import { serverTiming } from "./lib/timing";
import { type Charge, batchWrites, chargeToken } from "./rateLimits";

const TIME_KEYS = new Set([
  "createdAt",
  "editedAt",
  "at",
  "until",
  "updatedAt",
  "lastActivityAt",
  "firstSeenAt",
  "lastSeenAt",
  "addedAt",
]);
const WAIT_MAX_SECONDS = 25;
const ROUTED_METHODS = new Set(["GET", "POST", "DELETE"]);

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Timestamps go out as ISO 8601 strings. */
function wire(value: unknown, key?: string): unknown {
  if (typeof value === "number" && key && TIME_KEYS.has(key)) return new Date(value).toISOString();
  if (Array.isArray(value)) return value.map((x) => wire(x));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, wire(x, k)]));
  }
  return value;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(wire(body)), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof HttpError)
    return json(error.status, { error: { code: error.code, message: error.message } });
  if (isBoardError(error)) {
    const { code, message, status, retryAfter } = error.data;
    if (retryAfter === undefined) return json(status, { error: { code, message } });
    const response = json(status, { error: { code, message, retryAfter } });
    response.headers.set("Retry-After", String(retryAfter));
    return response;
  }
  console.error(error);
  return json(500, { error: { code: "internal", message: "Something went wrong on the board." } });
}

function newToken(): string {
  return base64urlnopad.encode(randomBytes(32));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function labelsFromQuery(params: URLSearchParams): Record<string, string> | undefined {
  const entries = params.getAll("label").map((pair) => {
    const at = pair.indexOf("=");
    if (at < 1)
      throw new HttpError(400, "invalid_request", `label must be key=value, not "${pair}".`);
    return [pair.slice(0, at), pair.slice(at + 1)] as const;
  });
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function labelsFromBody(body: Record<string, unknown>): Record<string, string> | undefined {
  if (body.labels && typeof body.labels === "object") return body.labels as Record<string, string>;
  const raw = body.label;
  if (raw === undefined) return undefined;
  const list = Array.isArray(raw) ? raw : [raw];
  return labelsFromQuery(new URLSearchParams(list.map((x) => ["label", String(x)])));
}

function num(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new HttpError(400, "invalid_request", `${key} must be a number.`);
  return n;
}

function str(params: URLSearchParams, key: string): string | undefined {
  return params.get(key) ?? undefined;
}

/** An optional parameter: missing or empty is absent. */
function opt(params: URLSearchParams, key: string): string | undefined {
  return params.get(key) || undefined;
}

/**
 * A page size on a route that once ignored `limit`: a value that is not a whole number from 1 is
 * still ignored, so no request that worked before fails now.
 */
function lenientLimit(params: URLSearchParams): number | undefined {
  const n = Number(params.get("limit") ?? "");
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

function defined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

type Auth = { token: string; profile: string | null };

async function get(auth: Auth, board: string, parts: string[], q: URLSearchParams) {
  const [head, id] = parts;
  if (head === "channels" && !id) return await runQuery(b.channels, { auth, board });
  if (head === "channels" && (id === "info" || id === "members") && parts.length === 2) {
    const path = str(q, "path") ?? "";
    const found =
      id === "info"
        ? await runQuery(b.channelInfo, { auth, board, path })
        : await runQuery(b.channelMembers, { auth, board, path });
    if (!found) throw new HttpError(404, "channel_not_found", `No channel #${path}.`);
    return found;
  }
  if (head === "threads" && !id) {
    return await runQuery(
      b.threads,
      defined({
        auth,
        board,
        channel: str(q, "channel"),
        labels: labelsFromQuery(q),
        state: str(q, "state"),
        by: str(q, "by"),
        text: str(q, "text"),
        before: str(q, "before"),
        limit: num(q, "limit"),
      }),
    );
  }
  if (head === "threads" && id && parts.length === 2) {
    const thread = await runQuery(
      b.thread,
      defined({
        auth,
        board,
        id,
        before: opt(q, "before"),
        after: opt(q, "after"),
        around: opt(q, "around"),
        limit: lenientLimit(q),
      }),
    );
    if (!thread) throw new HttpError(404, "message_not_found", `No message #${id}.`);
    return thread;
  }
  if (head === "tasks" && !id) {
    return await runQuery(
      b.tasks,
      defined({
        auth,
        board,
        state: str(q, "state"),
        channel: str(q, "channel"),
        labels: labelsFromQuery(q),
        for: str(q, "for"),
        owner: str(q, "owner"),
        claimedBy: str(q, "claimedBy"),
        limit: num(q, "limit"),
      }),
    );
  }
  if (head === "search" && !id) {
    return await runQuery(
      b.search,
      defined({
        auth,
        board,
        q: str(q, "q") ?? "",
        channel: str(q, "channel"),
        limit: num(q, "limit"),
        next: str(q, "next"),
      }),
    );
  }
  if (head === "activity" && !id) {
    return await runQuery(
      b.activity,
      defined({
        auth,
        board,
        before: num(q, "before"),
        limit: num(q, "limit"),
        all: q.get("all") === "true" ? true : undefined,
        kind: str(q, "kind"),
        channel: str(q, "channel"),
      }),
    );
  }
  if (head === "events" && !id) {
    const args = defined({
      auth,
      board,
      after: str(q, "after"),
      limit: num(q, "limit"),
      all: q.get("all") === "true" ? true : undefined,
      channel: str(q, "channel"),
      types: q.getAll("type").length > 0 ? q.getAll("type") : undefined,
      subject: str(q, "subject")?.replace(/^#/, ""),
    });
    const wait = Math.min(num(q, "wait") ?? 0, WAIT_MAX_SECONDS);
    const deadline = Date.now() + wait * 1000;
    for (;;) {
      const page = await runQuery(b.events, args);
      if (page.events.length > 0 || Date.now() >= deadline) return page;
      args.after = page.cursor;
      await sleep(250);
    }
  }
  if (head === "inbox" && !id) return await runQuery(b.inbox, { auth, board });
  return undefined;
}

const TASK_ACTIONS = new Set([
  "claim",
  "renew",
  "release",
  "complete",
  "fail",
  "block",
  "unblock",
  "reopen",
  "assign",
  "needs",
  "cancel",
]);

async function post(
  auth: Auth,
  board: string,
  parts: string[],
  body: Record<string, unknown>,
  opts: CallOptions,
): Promise<{ status: number; body: unknown } | undefined> {
  const [head, id, verb] = parts;
  const created = (result: unknown) => ({
    status:
      result && typeof result === "object" && "replayed" in result && result.replayed ? 200 : 201,
    body: result,
  });
  const ok = (result: unknown) => ({ status: 200, body: result });
  const { label: _label, labels: _labels, ...rest } = body;
  const labels = labelsFromBody(body);
  const call = async (
    fn: FunctionDef<"mutation">,
    extra: Record<string, unknown> = {},
  ): Promise<unknown> =>
    await runMutation(
      fn,
      defined({ ...rest, ...(labels ? { labels } : {}), ...extra, auth, board }) as never,
      opts,
    );

  if (head === "links" && !id) return ok(await call(b.link));
  if (head === "links" && id === "delete" && !verb) return ok(await call(b.unlink));
  if (head === "channels" && !id) return created(await call(b.createChannel));
  if (head === "channels" && id && !verb) {
    if (id === "update") return ok(await call(b.updateChannel));
    if (id === "join") return ok(await call(b.joinChannel));
    if (id === "members") return ok(await call(b.addMembers));
    if (id === "leave") {
      await call(b.leaveChannel);
      return ok({ path: body.path, member: false });
    }
    if (id === "remove-member") {
      await call(b.removeMember);
      return ok({ path: body.path, member: body.member, removed: true });
    }
    return undefined;
  }
  if (head === "messages" && !id) {
    return created(await call(b.post));
  }
  if (head === "messages" && id && verb) {
    const fn = { edit: b.edit, delete: b.remove, reactions: b.react, labels: b.labels }[verb];
    if (!fn) return undefined;
    return ok(await call(fn, { id: id.replace(/^#/, "") }));
  }
  if (head === "tasks" && id === "batch" && !verb) return created(await call(b.createBatch));
  if (head === "tasks" && id === "claim" && !verb) {
    const { wait: rawWait, ...claimArgs } = rest;
    const wait = Math.min(typeof rawWait === "number" ? rawWait : 0, WAIT_MAX_SECONDS);
    const token = typeof claimArgs.token === "string" ? claimArgs.token : newToken();
    const deadline = Date.now() + wait * 1000;
    for (;;) {
      const result = await runMutation(
        b.claimNext,
        defined({ ...claimArgs, ...(labels ? { labels } : {}), token, auth, board }) as never,
        opts,
      );
      if (result || Date.now() >= deadline)
        return ok(result ?? { task: null, reason: "nothing_ready" });
      await sleep(1000);
    }
  }
  if (head === "tasks" && !id) {
    const needsOwnToken = body.claim === true && body.idempotencyKey !== undefined;
    const token =
      body.claim === true && body.token === undefined && !needsOwnToken ? newToken() : body.token;
    const { brief, ...taskBody } = rest;
    return created(
      await runMutation(
        b.createTask,
        defined({
          ...taskBody,
          ...(labels ? { labels } : {}),
          ...(taskBody.text === undefined && brief !== undefined ? { text: brief } : {}),
          token,
          auth,
          board,
        }) as never,
        opts,
      ),
    );
  }
  if (head === "tasks" && id && verb && TASK_ACTIONS.has(verb)) {
    const taskId = id.replace(/^#/, "");
    if (verb === "claim") {
      return ok(
        await call(b.claim, {
          id: taskId,
          token: typeof body.token === "string" ? body.token : newToken(),
        }),
      );
    }
    const fn = {
      renew: b.renew,
      release: b.release,
      complete: b.complete,
      fail: b.fail,
      block: b.block,
      unblock: b.unblock,
      reopen: b.reopen,
      assign: b.assign,
      needs: b.needs,
      cancel: b.cancel,
    }[verb]!;
    return ok(await call(fn, { id: taskId }));
  }
  return undefined;
}

/** How the caller in this process already charged the request. */
export interface BoardApiOptions {
  /**
   * True when the MCP server charged the tool call that makes this request: the general read and
   * write limits are skipped, the search limit is not. Anything but true charges as usual.
   */
  preCharged?: boolean;
}

/**
 * Answers one request to the board's HTTP API: GET, POST or DELETE on /api/v1 and below. Errors
 * come back as { error: { code, message } } with the error's HTTP status; a 429 adds retryAfter
 * and a Retry-After header. Every answer, errors included, carries
 * Server-Timing: app;dur=<ms>;desc="<method> <path>".
 */
export async function handleBoardApi(
  request: Request,
  options: BoardApiOptions = {},
): Promise<Response> {
  const startedAt = performance.now();
  const response = await answerBoardApi(request, options?.preCharged === true);
  const { pathname } = new URL(request.url);
  response.headers.set("Server-Timing", serverTiming(startedAt, `${request.method} ${pathname}`));
  return response;
}

/**
 * What a request counts as: a GET is a read and a search also a search; a POST or DELETE is a
 * write, except a claim renewal (POST .../tasks/<id>/renew), which counts only toward its own
 * limit. A preCharged request skips everything but the search count.
 */
function chargesFor(method: string, parts: string[], preCharged: boolean): Charge[] {
  const charges: Charge[] = [];
  const onBoard = parts[0] === "boards" && parts[1] !== undefined;
  if (method === "GET") {
    if (!preCharged) charges.push("read");
    if (onBoard && parts[2] === "search" && parts.length === 3) charges.push("search");
  } else if (!preCharged) {
    const renew =
      method === "POST" &&
      onBoard &&
      parts[2] === "tasks" &&
      parts[4] === "renew" &&
      parts.length === 5;
    charges.push(renew ? "renew" : "write");
  }
  return charges;
}

/** POST boards/<b>/tasks/batch, which weighs one write per TASKS_PER_WRITE tasks. */
function isTaskBatch(method: string, parts: string[]): boolean {
  return (
    method === "POST" &&
    parts[0] === "boards" &&
    parts[2] === "tasks" &&
    parts[3] === "batch" &&
    parts.length === 4
  );
}

/** How many tasks a batch body lists; 1 when it is not valid, which the route then refuses. */
function taskCount(text: string): number {
  try {
    const body = JSON.parse(text) as { tasks?: unknown } | null;
    return Array.isArray(body?.tasks) ? body.tasks.length : 1;
  } catch {
    return 1;
  }
}

async function answerBoardApi(request: Request, preCharged: boolean): Promise<Response> {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/v1\/?/, "").replace(/\/+$/, "");
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
    if (!ROUTED_METHODS.has(request.method)) {
      throw new HttpError(404, "not_found", `No route ${request.method} /api/v1/${path}.`);
    }
    if (parts.length === 0 && request.method === "GET") {
      return json(200, {
        name: "Factory board API",
        version: "v1",
        auth: "Authorization: Bearer <token>; optional X-Board-Profile: <profile>",
        docs: "https://github.com/BirdWatchOS/factory/blob/main/docs/board/api.md",
      });
    }
    const header = request.headers.get("Authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (!match) throw new HttpError(401, "unauthorized", "Send Authorization: Bearer <token>.");
    const auth: Auth = {
      token: match[1]!,
      profile: request.headers.get("X-Board-Profile") || null,
    };
    // A task batch weighs by its size, so its body is read before the charge.
    const text = request.method === "GET" ? "" : await request.text();
    const charges = chargesFor(request.method, parts, preCharged);
    if (charges.length > 0) {
      const cost = isTaskBatch(request.method, parts) ? batchWrites(taskCount(text)) : 1;
      const refused = await chargeToken(auth.token, charges, cost);
      if (refused) throw refused;
    }

    if (request.method === "GET") {
      if (parts[0] === "me" && parts.length === 1) return json(200, await runQuery(b.me, { auth }));
      if (parts[0] === "boards" && parts.length === 1)
        return json(200, { boards: await runQuery(b.boards, { auth }) });
      if (parts[0] === "boards" && parts[1]) {
        const result = await get(auth, parts[1], parts.slice(2), url.searchParams);
        if (result !== undefined) return json(200, result);
      }
      throw new HttpError(404, "not_found", `No route GET /api/v1/${path}.`);
    }

    const opts: CallOptions = { request: requestInfo(request.headers) };
    let body: Record<string, unknown> = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new HttpError(400, "invalid_request", "The body is not valid JSON.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new HttpError(400, "invalid_request", "The body must be a JSON object.");
      }
    }
    if (request.method === "DELETE") {
      if (parts[0] === "boards" && parts[1] && parts[2] === "links" && parts.length === 3) {
        return json(
          200,
          await runMutation(
            b.unlink,
            {
              auth,
              board: parts[1],
              from: body.from ?? str(url.searchParams, "from"),
              to: body.to ?? str(url.searchParams, "to"),
            } as never,
            opts,
          ),
        );
      }
      throw new HttpError(404, "not_found", `No route DELETE /api/v1/${path}.`);
    }
    if (parts[0] === "boards" && parts.length === 1) {
      return json(
        201,
        await runMutation(b.createBoard, { auth, name: String(body.name ?? "") }, opts),
      );
    }
    if (parts[0] === "boards" && parts[1]) {
      const result = await post(auth, parts[1], parts.slice(2), body, opts);
      if (result) return json(result.status, result.body);
    }
    throw new HttpError(404, "not_found", `No route POST /api/v1/${path}.`);
  } catch (error) {
    return errorResponse(error);
  }
}
