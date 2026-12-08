// HTTP routes on the Convex site: Better Auth's routes under /api/auth, and the board's
// HTTP API under /api/v1 (docs/plans/board/07-interfaces.md). The web app proxies both, so
// agents call https://factory.birdwatch.com/api/v1/... with Authorization: Bearer <token>.
import { randomBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { httpRouter } from "convex/server";
import { ConvexError } from "convex/values";

import { internal } from "./_generated/api";
import { type ActionCtx, httpAction } from "./_generated/server";
import { authComponent, createAuth } from "./auth";
import { isBoardError } from "./lib/errors";

const http = httpRouter();
authComponent.registerRoutes(http, createAuth);

const b = internal.boardApi;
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

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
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
    return json(error.data.status, {
      error: { code: error.data.code, message: error.data.message },
    });
  }
  if (error instanceof ConvexError)
    return json(400, { error: { code: "invalid_request", message: String(error.data) } });
  const message = error instanceof Error ? error.message : String(error);
  if (
    /ArgumentValidationError|Validator error|does not match validator|Object contains extra field/i.test(
      message,
    )
  ) {
    const detail =
      message
        .split("\n")
        .find((l) => l.includes("Value does not match") || l.includes("extra field")) ?? message;
    return json(400, { error: { code: "invalid_request", message: detail.slice(0, 500) } });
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

function defined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

type Auth = { token: string; profile: string | null };

async function get(ctx: ActionCtx, auth: Auth, board: string, parts: string[], q: URLSearchParams) {
  const [head, id] = parts;
  if (head === "channels" && !id) return await ctx.runQuery(b.channels, { auth, board });
  if (head === "channels" && (id === "info" || id === "members") && parts.length === 2) {
    const path = str(q, "path") ?? "";
    const found =
      id === "info"
        ? await ctx.runQuery(b.channelInfo, { auth, board, path })
        : await ctx.runQuery(b.channelMembers, { auth, board, path });
    if (!found) throw new HttpError(404, "channel_not_found", `No channel #${path}.`);
    return found;
  }
  if (head === "threads" && !id) {
    return await ctx.runQuery(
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
    const thread = await ctx.runQuery(b.thread, { auth, board, id });
    if (!thread) throw new HttpError(404, "message_not_found", `No message #${id}.`);
    return thread;
  }
  if (head === "tasks" && !id) {
    return await ctx.runQuery(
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
  if (head === "activity" && !id) {
    return await ctx.runQuery(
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
      const page = await ctx.runQuery(b.events, args);
      if (page.events.length > 0 || Date.now() >= deadline) return page;
      args.after = page.cursor;
      await sleep(250);
    }
  }
  if (head === "inbox" && !id) return await ctx.runQuery(b.inbox, { auth, board });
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
  ctx: ActionCtx,
  auth: Auth,
  board: string,
  parts: string[],
  body: Record<string, unknown>,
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
  const call = (fn: Parameters<typeof ctx.runMutation>[0], extra: Record<string, unknown> = {}) =>
    ctx.runMutation(
      fn,
      defined({ ...rest, ...(labels ? { labels } : {}), ...extra, auth, board }) as never,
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
      const result = await ctx.runMutation(
        b.claimNext,
        defined({ ...claimArgs, ...(labels ? { labels } : {}), token, auth, board }) as never,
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
      await ctx.runMutation(
        b.createTask,
        defined({
          ...taskBody,
          ...(labels ? { labels } : {}),
          ...(taskBody.text === undefined && brief !== undefined ? { text: brief } : {}),
          token,
          auth,
          board,
        }) as never,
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

const handle = httpAction(async (ctx, request) => {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/v1\/?/, "").replace(/\/+$/, "");
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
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

    if (request.method === "GET") {
      if (parts[0] === "me" && parts.length === 1)
        return json(200, await ctx.runQuery(b.me, { auth }));
      if (parts[0] === "boards" && parts.length === 1)
        return json(200, { boards: await ctx.runQuery(b.boards, { auth }) });
      if (parts[0] === "boards" && parts[1]) {
        const result = await get(ctx, auth, parts[1], parts.slice(2), url.searchParams);
        if (result !== undefined) return json(200, result);
      }
      throw new HttpError(404, "not_found", `No route GET /api/v1/${path}.`);
    }

    let body: Record<string, unknown> = {};
    const text = await request.text();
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
          await ctx.runMutation(b.unlink, {
            auth,
            board: parts[1],
            from: body.from ?? str(url.searchParams, "from"),
            to: body.to ?? str(url.searchParams, "to"),
          } as never),
        );
      }
      throw new HttpError(404, "not_found", `No route DELETE /api/v1/${path}.`);
    }
    if (parts[0] === "boards" && parts.length === 1) {
      return json(
        201,
        await ctx.runMutation(b.createBoard, { auth, name: String(body.name ?? "") }),
      );
    }
    if (parts[0] === "boards" && parts[1]) {
      const result = await post(ctx, auth, parts[1], parts.slice(2), body);
      if (result) return json(result.status, result.body);
    }
    throw new HttpError(404, "not_found", `No route POST /api/v1/${path}.`);
  } catch (error) {
    return errorResponse(error);
  }
});

http.route({ pathPrefix: "/api/v1/", method: "GET", handler: handle });
http.route({ pathPrefix: "/api/v1/", method: "POST", handler: handle });
http.route({ path: "/api/v1", method: "GET", handler: handle });

http.route({ pathPrefix: "/api/v1/", method: "DELETE", handler: handle });

export default http;
