import { publicFunction } from "@birdwatch/factory-backend/api";
import { sessionFromHeaders } from "@birdwatch/factory-backend/auth";
import { runFunction } from "@birdwatch/factory-backend/functions";
import { type BoardErrorData, isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { clientIp, requestInfo } from "@birdwatch/factory-backend/lib/request";
import { serverTiming } from "@birdwatch/factory-backend/lib/timing";
import { chargeViewer } from "@birdwatch/factory-backend/rateLimits";
import * as z from "zod";

import { isCrossSite } from "~/harness/chat-request";
import {
  BUILD_HEADER,
  BUILD_ID,
  OLD_BUILD_ALLOWED,
  STALE_CLIENT,
  STALE_CLIENT_MESSAGE,
  isStaleBuild,
} from "~/lib/build";

// POST /api/rpc, behind every board read and write in the web app (src/data/call.ts). It runs a
// public backend function (packages/backend/src/api.ts) by name, as the person whose Better Auth
// session the request's cookies carry, and answers JSON: { ok: true, value } or
// { ok: false, error } with the board error's code, message and status. Every answer carries
// Server-Timing: app;dur=<ms>;desc="<function name>", timed from the request's start, or
// desc="rpc" when the request names no known function. Each call is charged to the signed-in
// person's rate limits, or the client IP's without a session (backend src/rateLimits.ts); over a
// limit it answers 429 rate_limited with retryAfter and a Retry-After header. While signed-in
// people are in shadow mode, their charge runs in the background and never delays the call. The function gets the
// client's IP address and browser, which audit log rows keep (backend src/lib/audit.ts).
//
// A call whose X-Factory-Build header names another build than this server's comes from a tab left
// open across a release: it answers 409 stale_client with this server's build and runs nothing,
// except the message box's upload calls in OLD_BUILD_ALLOWED (lib/build.ts). A call with no header is allowed (tabs older than the check);
// if it names a function this build does not have, the 404 says stale: true.

export type RpcResult =
  | { ok: true; value: unknown }
  /**
   * stale: the call's function is not in this build, and the call named no build. build: with
   * stale_client, the build this server runs, so the tab's reload guard knows which pair it saw.
   */
  | { ok: false; error: BoardErrorData; stale?: true; build?: string };

/** A call: the function's kind and name ("board.thread"), its args, and the browser tab that asked. */
const rpcInput = z.object({
  kind: z.enum(["query", "mutation", "action"]),
  name: z.string().max(200),
  args: z.unknown(),
  origin: z.string().max(200).nullable(),
});

const INTERNAL: BoardErrorData = {
  code: "internal",
  message: "Something went wrong on the board.",
  status: 500,
};

/** When the request started (`performance.now()`) and what it ran, for Server-Timing. */
type Timing = { startedAt: number; desc: string };

function answer(result: RpcResult, timing: Timing, setCookies: string[] = []): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  // A session due for extending comes back with a new cookie: pass it on to the browser.
  for (const cookie of setCookies) headers.append("set-cookie", cookie);
  if (!result.ok && result.error.retryAfter !== undefined) {
    headers.set("retry-after", String(result.error.retryAfter));
  }
  const response = Response.json(result, {
    status: result.ok ? 200 : result.error.status,
    headers,
  });
  response.headers.set("server-timing", serverTiming(timing.startedAt, timing.desc));
  return response;
}

function refused(code: string, message: string, status: number, timing: Timing): Response {
  return answer({ ok: false, error: { code, message, status } }, timing);
}

/**
 * Runs one public function. Board errors come back with their code, message and status; anything
 * else is logged and answered as internal.
 */
export async function handleRpc(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const unnamed: Timing = { startedAt, desc: "rpc" };
  if (isCrossSite(request.headers)) {
    return refused("unauthorized", "Requests from other sites are not allowed.", 401, unnamed);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refused("invalid_request", "The request is not valid.", 400, unnamed);
  }
  const input = rpcInput.safeParse(body);
  if (!input.success) {
    return refused("invalid_request", "The request is not valid.", 400, unnamed);
  }
  const { kind, name, args, origin } = input.data;
  const build = request.headers.get(BUILD_HEADER);
  if (isStaleBuild(build) && !OLD_BUILD_ALLOWED.has(name)) {
    const error = { code: STALE_CLIENT, message: STALE_CLIENT_MESSAGE, status: 409 };
    return answer({ ok: false, error, build: BUILD_ID }, unnamed);
  }
  const fn = publicFunction(name);
  if (!fn) {
    const error = { code: "not_found", message: `No function named ${name}.`, status: 404 };
    return answer(build ? { ok: false, error } : { ok: false, error, stale: true }, unnamed);
  }
  const named: Timing = { startedAt, desc: name };
  if (fn.kind !== kind) {
    return refused("invalid_request", `${name} is a ${fn.kind}, not a ${kind}.`, 400, named);
  }
  let setCookies: string[] = [];
  try {
    const session = await sessionFromHeaders(request.headers);
    setCookies = session.setCookies;
    // Rate limits count an IPv6 client by its /64 network; the audit log keeps the whole address.
    const sender = requestInfo(request.headers);
    const refused = await chargeViewer({
      identity: session.identity,
      ip: clientIp(request.headers),
      kind: kind === "query" ? "read" : "write",
      name,
    });
    if (refused) return answer({ ok: false, error: refused.data }, named, setCookies);
    const value = await runFunction(fn, args, {
      identity: session.identity,
      origin,
      request: sender,
    });
    return answer({ ok: true, value }, named, setCookies);
  } catch (error) {
    if (isBoardError(error)) return answer({ ok: false, error: error.data }, named, setCookies);
    console.error(`rpc ${kind} ${name} failed`, error);
    return answer({ ok: false, error: INTERNAL }, named, setCookies);
  }
}
