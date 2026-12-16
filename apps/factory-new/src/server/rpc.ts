import { publicFunction } from "@birdwatch/factory-backend/api";
import { sessionFromHeaders } from "@birdwatch/factory-backend/auth";
import { type Kind, runFunction } from "@birdwatch/factory-backend/functions";
import { type BoardErrorData, isBoardError } from "@birdwatch/factory-backend/lib/errors";
import * as z from "zod";

import { isCrossSite } from "~/harness/chat-request";

// POST /api/rpc, behind every board read and write in the web app (src/data/call.ts). It runs a
// public backend function (packages/backend/src/api.ts) by name, as the person whose Better Auth
// session the request's cookies carry, and answers JSON: { ok: true, value } or
// { ok: false, error } with the board error's code, message and status.

export interface RpcInput {
  kind: Kind;
  /** The function's name, such as "board.thread". */
  name: string;
  args: unknown;
  /** The browser tab that asked, so its own live update echo can be skipped. */
  origin: string | null;
}

export type RpcResult = { ok: true; value: unknown } | { ok: false; error: BoardErrorData };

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

function answer(result: RpcResult, setCookies: string[] = []): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  // A session due for extending comes back with a new cookie: pass it on to the browser.
  for (const cookie of setCookies) headers.append("set-cookie", cookie);
  return Response.json(result, { status: result.ok ? 200 : result.error.status, headers });
}

function refused(code: string, message: string, status: number): Response {
  return answer({ ok: false, error: { code, message, status } });
}

/**
 * Runs one public function. Board errors come back with their code, message and status; anything
 * else is logged and answered as internal.
 */
export async function handleRpc(request: Request): Promise<Response> {
  if (isCrossSite(request.headers)) {
    return refused("unauthorized", "Requests from other sites are not allowed.", 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refused("invalid_request", "The request is not valid.", 400);
  }
  const input = rpcInput.safeParse(body);
  if (!input.success) return refused("invalid_request", "The request is not valid.", 400);
  const { kind, name, args, origin } = input.data;
  const fn = publicFunction(name);
  if (!fn) return refused("not_found", `No function named ${name}.`, 404);
  if (fn.kind !== kind) {
    return refused("invalid_request", `${name} is a ${fn.kind}, not a ${kind}.`, 400);
  }
  let setCookies: string[] = [];
  try {
    const session = await sessionFromHeaders(request.headers);
    setCookies = session.setCookies;
    const value = await runFunction(fn, args, { identity: session.identity, origin });
    return answer({ ok: true, value }, setCookies);
  } catch (error) {
    if (isBoardError(error)) return answer({ ok: false, error: error.data }, setCookies);
    console.error(`rpc ${kind} ${name} failed`, error);
    return answer({ ok: false, error: INTERNAL }, setCookies);
  }
}
