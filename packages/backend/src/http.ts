// The board's HTTP API under /api/v1 (docs/plans/board/07-interfaces.md). The web app's /api/v1
// route hands each request to handleBoardApi, so agents call
// https://factory.birdwatch.com/api/v1/... with Authorization: Bearer <token>.
// apps/factory/src/app/api/auth/[[...all]]/route.ts serves Better Auth's /api/auth routes.
// Each request is charged once to its token's rate limits (src/rateLimits.ts) before it routes;
// a task batch, and a change to many tasks at once, weighs one write per 10 tasks.
// The MCP server (apps/factory/src/lib/mcp.ts) charges each tool call itself and calls this API
// in process with { preCharged: true }, so a tool that makes several calls counts once; a search
// still counts toward the search limit, and an upload start toward the upload limit. Only that
// function argument skips the charge.
// GET /boards/<b>/files/<id> (the token file route) answers a redirect to a short-lived S3 link,
// the link as JSON (?link=1) or the preview image (?preview=1), not the usual JSON.
// Every write gets the request's IP address and browser, and the token's ID, for the audit log.
import * as b from "./boardApi";
import { type CallOptions, type FunctionDef, runAction, runMutation, runQuery } from "./functions";
import { isBoardError } from "./lib/errors";
import { FILE_LIMITS, INLINE_TYPES } from "./lib/fileRules";
import { contentDisposition } from "./lib/fileStore";
import { fileStore } from "./lib/files";
import { requestInfo } from "./lib/request";
import { isTaskToken } from "./lib/runScope";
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
  "expiresAt",
  "readyAt",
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
    const { code, message, status, retryAfter, current } = error.data;
    const body = { code, message, ...(current !== undefined ? { current } : {}) };
    if (retryAfter === undefined) return json(status, { error: body });
    const response = json(status, { error: { ...body, retryAfter } });
    response.headers.set("Retry-After", String(retryAfter));
    return response;
  }
  console.error(error);
  return json(500, { error: { code: "internal", message: "Something went wrong on the board." } });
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

/** An optional true or false; missing or empty is absent. */
function bool(params: URLSearchParams, key: string): boolean | undefined {
  const raw = opt(params, key);
  if (raw === undefined) return undefined;
  if (raw === "true" || raw === "1") return true;
  if (raw === "false" || raw === "0") return false;
  throw new HttpError(400, "invalid_request", `${key} must be true or false.`);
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
    if (q.has("state")) {
      throw new HttpError(
        400,
        "invalid_request",
        `state was removed: use ${REMOVED_TASK_PARAMS.state!}.`,
      );
    }
    return await runQuery(
      b.threads,
      defined({
        auth,
        board,
        channel: str(q, "channel"),
        labels: labelsFromQuery(q),
        status: str(q, "status"),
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
    for (const [old, now] of Object.entries(REMOVED_TASK_PARAMS)) {
      if (q.has(old)) {
        throw new HttpError(400, "invalid_request", `${old} was removed: use ${now}.`);
      }
    }
    const blocked = str(q, "blocked");
    const run = str(q, "run");
    return await runQuery(
      b.tasks,
      defined({
        auth,
        board,
        status: str(q, "status"),
        priority: str(q, "priority"),
        channel: str(q, "channel"),
        labels: labelsFromQuery(q),
        assignee: str(q, "assignee"),
        creator: str(q, "creator"),
        blocked: blocked === undefined ? undefined : blocked === "true",
        run: run as "active" | "failed" | undefined,
        q: str(q, "q"),
        sort: str(q, "sort"),
        next: str(q, "next"),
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
  if (head === "tasks" && id && parts[2] === "description") {
    const task = id.replace(/^#/, "");
    if (parts.length === 3) return await runQuery(b.description, { auth, board, id: task });
    if (parts[3] === "versions" && parts.length === 4) {
      return await runQuery(
        b.descriptionVersions,
        defined({ auth, board, id: task, before: str(q, "before") }),
      );
    }
    if (parts[3] === "versions" && parts.length === 5) {
      return await runQuery(b.descriptionVersion, { auth, board, id: task, version: parts[4]! });
    }
    return undefined;
  }
  if (head === "files" && !id) {
    return await runQuery(
      b.listFiles,
      defined({
        auth,
        board,
        channel: opt(q, "channel"),
        root: opt(q, "root")?.replace(/^#/, ""),
        chatOnly: bool(q, "chatOnly"),
        kind: opt(q, "kind"),
        by: opt(q, "by"),
        q: opt(q, "q"),
        sort: opt(q, "sort"),
        before: opt(q, "before"),
        limit: num(q, "limit"),
      }),
    );
  }
  return undefined;
}

const LINK_CACHE = "private, max-age=240";
/** As on the session file route (apps/factory/src/server/files-api.ts); Proposed. */
const PREVIEW_CACHE = "private, max-age=300, stale-while-revalidate=86400";

/** Does If-None-Match name this ETag (or *)? */
function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === etag || tag === "*");
}

/**
 * GET /boards/<b>/files/<id>, the token file route. The read rule runs on the file's own board,
 * which must be the route's (boardApi.ts fileLink); any other file is 404 file_not_found.
 * - By default, 302 to a 5-minute S3 link: inline for the safe types, else as a download.
 * - ?download=1: the same link, always as a download.
 * - ?link=1: 200 { url, expiresAt, file }, never cached.
 * - ?preview=1: the WebP preview, with an ETag (304 when it matches); 404 until it is made.
 */
async function fileAnswer(
  auth: Auth,
  board: string,
  id: string,
  q: URLSearchParams,
  request: Request,
): Promise<Response> {
  const found = await runQuery(b.fileLink, { auth, board, id });
  const store = fileStore();
  const notFound = () => new HttpError(404, "file_not_found", `No file ${id}.`);
  if (q.get("preview") === "1") {
    if (found.view.preview !== "ready") throw notFound();
    const etag = `"${found.view.id}-p"`;
    const headers = new Headers({
      etag,
      "cache-control": PREVIEW_CACHE,
      "x-content-type-options": "nosniff",
    });
    if (etagMatches(request.headers.get("if-none-match"), etag)) {
      return new Response(null, { status: 304, headers });
    }
    const preview = await store.stream(found.previewKey);
    if (!preview) throw notFound();
    headers.set("content-type", "image/webp");
    headers.set("content-length", String(preview.size));
    return new Response(preview.body, { status: 200, headers });
  }
  const type = found.view.type;
  const inline = q.get("download") !== "1" && INLINE_TYPES.has(type);
  const link = await store.signGet(found.key, {
    type,
    disposition: contentDisposition(inline ? "inline" : "attachment", found.view.name),
    seconds: FILE_LIMITS.linkSeconds,
  });
  if (q.get("link") === "1") {
    return json(200, { url: link.url, expiresAt: link.expiresAt, file: found.view });
  }
  // A fresh Response, never Response.redirect, whose headers cannot be changed afterwards
  // (handleBoardApi adds Server-Timing).
  return new Response(null, {
    status: 302,
    headers: { location: link.url, "cache-control": LINK_CACHE },
  });
}

/** Query parameters GET tasks no longer takes, and what to send instead. */
const REMOVED_TASK_PARAMS: Record<string, string> = {
  state: "status (backlog, todo, in_progress, in_review, done, canceled, or active, open, all)",
  claimedBy: "assignee",
  for: "assignee",
  owner: "creator",
  cursor: "next, the next value of the page before (the answer's cursor is for events and waits)",
};

const CLAIMS_REMOVED = "Claims were removed on 2026-12-20: tasks have statuses now.";
const START_INSTEAD =
  'To start work, POST tasks/<id>/update {"status":"in_progress"}; to finish, {"status":"done"} or {"status":"in_review"}.';

/**
 * The claim protocol's routes answer 410 removed until 2027-03-01, each naming what to use
 * instead (docs/board/api.md#removed-routes); then they answer 404 like any unknown route.
 */
const REMOVED_TASK_ROUTES: Record<string, string> = {
  claim: `${CLAIMS_REMOVED} ${START_INSTEAD}`,
  renew: `${CLAIMS_REMOVED} Claims and leases are gone; nothing to renew or release.`,
  release: `${CLAIMS_REMOVED} Claims and leases are gone; nothing to renew or release.`,
  complete: `${CLAIMS_REMOVED} To finish, POST tasks/<id>/update {"status":"done"}, or {"status":"in_review"} when a person should check the work.`,
  fail: `${CLAIMS_REMOVED} Post why in the task's chat with POST messages, then POST tasks/<id>/update {"status":"todo"}.`,
  block: `${CLAIMS_REMOVED} Ask in the task's chat and @mention the person; use {"status":"in_review"} to hand over.`,
  unblock: `${CLAIMS_REMOVED} Ask in the task's chat and @mention the person; use {"status":"in_review"} to hand over.`,
  reopen: `${CLAIMS_REMOVED} Use POST tasks/<id>/update {"status":"todo"}.`,
  cancel: `${CLAIMS_REMOVED} Use POST tasks/<id>/update {"status":"canceled"}.`,
  assign: `${CLAIMS_REMOVED} Use POST tasks/<id>/update {"assignee":"user:<handle>"}; null clears it.`,
  needs: 'needs was removed: use POST tasks/<id>/blockers {"add":[...],"remove":[...]}.',
};

/** A removed route's 410 answer. */
function removedRoute(verb: string): never {
  throw new HttpError(410, "removed", REMOVED_TASK_ROUTES[verb]!);
}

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

  if (head === "files" && !id) {
    return created(await runAction(b.startUpload, { ...body, auth, board } as never, opts));
  }
  if (head === "files" && id && verb === "finish" && parts.length === 3) {
    return ok(await runAction(b.finishUpload, { ...body, id, auth, board } as never, opts));
  }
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
  if (head === "tasks" && id === "claim" && !verb) removedRoute("claim");
  if (head === "tasks" && id === "bulk" && !verb) return ok(await call(b.updateTasks));
  if (head === "tasks" && !id) {
    return created(
      await runMutation(
        b.createTask,
        defined({ ...rest, ...(labels ? { labels } : {}), auth, board }) as never,
        opts,
      ),
    );
  }
  if (head === "tasks" && id && verb && Object.hasOwn(REMOVED_TASK_ROUTES, verb))
    removedRoute(verb);
  if (head === "tasks" && id && verb === "update") {
    return ok({ task: await call(b.updateTask, { id: id.replace(/^#/, "") }) });
  }
  if (head === "tasks" && id && verb === "ask" && parts.length === 3) {
    return ok({ message: await call(b.ask, { id: id.replace(/^#/, "") }) });
  }
  if (head === "tasks" && id && verb === "blockers") {
    return ok({ task: await call(b.setBlockers, { id: id.replace(/^#/, "") }) });
  }
  if (head === "tasks" && id && verb === "description" && parts.length === 3) {
    const { auth: _auth, board: _board, id: _id, ...save } = body;
    return ok(
      await runAction(
        b.saveDescription,
        defined({ ...save, auth, board, id: id.replace(/^#/, "") }) as never,
        opts,
      ),
    );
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
 * write; an upload start (POST .../files) is also an upload. A preCharged request skips
 * everything but the search and upload counts.
 */
function chargesFor(method: string, parts: string[], preCharged: boolean): Charge[] {
  const charges: Charge[] = [];
  const onBoard = parts[0] === "boards" && parts[1] !== undefined;
  if (method === "GET") {
    if (!preCharged) charges.push("read");
    if (onBoard && parts[2] === "search" && parts.length === 3) charges.push("search");
  } else if (method === "POST" && onBoard && parts[2] === "files" && parts.length === 3) {
    if (!preCharged) charges.push("write");
    charges.push("upload");
  } else if (!preCharged) {
    charges.push("write");
  }
  return charges;
}

/**
 * POST boards/<b>/tasks/batch or tasks/bulk, which weigh one write per TASKS_PER_WRITE tasks:
 * the field that lists them, or null for any other route.
 */
function taskBatchField(method: string, parts: string[]): "tasks" | "updates" | null {
  if (method !== "POST" || parts[0] !== "boards" || parts[2] !== "tasks" || parts.length !== 4) {
    return null;
  }
  return parts[3] === "batch" ? "tasks" : parts[3] === "bulk" ? "updates" : null;
}

/** How many tasks a batch body lists; 1 when it is not valid, which the route then refuses. */
function taskCount(text: string, field: "tasks" | "updates"): number {
  try {
    const body = JSON.parse(text) as Record<string, unknown> | null;
    const list = body?.[field];
    return Array.isArray(list) ? list.length : 1;
  } catch {
    return 1;
  }
}

/**
 * The run scope's route allowlist (lib/runScope.ts): the only routes a task run's token may call.
 * The functions and their handlers check the rest (the task, the roots, the fields).
 */
function runRouteAllowed(method: string, parts: readonly string[]): boolean {
  if (method === "GET") {
    if (parts.length === 1) return parts[0] === "me";
    if (parts[0] !== "boards") return false;
    if (parts[2] === "threads") return parts.length === 4;
    if (parts[2] === "files") return parts.length === 3 || parts.length === 4;
    return false;
  }
  if (method !== "POST" || parts[0] !== "boards") return false;
  const [, , head, id, verb] = parts;
  if (head === "files") return parts.length === 3 || (parts.length === 5 && verb === "finish");
  if (head === "messages") {
    return parts.length === 3 || (parts.length === 5 && (verb === "edit" || verb === "delete"));
  }
  if (head === "tasks" && id && id !== "bulk" && id !== "batch") {
    return parts.length === 5 && (verb === "update" || verb === "ask");
  }
  return false;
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
    if (isTaskToken(auth.token)) {
      // A task run's profile is always task-run: the header is ignored (lib/caller.ts).
      auth.profile = null;
      if (!runRouteAllowed(request.method, parts)) {
        throw new HttpError(403, "run_scope", "A task run may work only on its own task.");
      }
    }
    // A task batch weighs by its size, so its body is read before the charge.
    const text = request.method === "GET" ? "" : await request.text();
    const charges = chargesFor(request.method, parts, preCharged);
    if (charges.length > 0) {
      const field = taskBatchField(request.method, parts);
      const cost = field ? batchWrites(taskCount(text, field)) : 1;
      const refused = await chargeToken(auth.token, charges, cost);
      if (refused) throw refused;
    }

    if (request.method === "GET") {
      if (parts[0] === "me" && parts.length === 1) return json(200, await runQuery(b.me, { auth }));
      // Not JSON with no-store like the other reads, so before get().
      if (parts[0] === "boards" && parts[1] && parts[2] === "files" && parts.length === 4) {
        return await fileAnswer(auth, parts[1], parts[3]!, url.searchParams, request);
      }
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
