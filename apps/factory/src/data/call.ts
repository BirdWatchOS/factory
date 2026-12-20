// Calls to the backend's public functions. Each call is one POST to the app's API at /api/rpc
// (server/rpc.ts): the server reads the session from the request's cookies, runs the function by
// name and answers with its result or its board error, which is thrown here as a BoardError.
//
// Writes (mutations and actions) go out one at a time, in the order they were made, so a later
// write never overtakes an earlier one. Their optimistic changes do not wait (data/writes.ts).
// callNow is the exception: the upload start, upload finish and discarding go out at once, so a
// long upload never waits in the line of writes or holds it up (features/files/upload-store.ts).
import type { Kind } from "@birdwatch/factory-backend/functions";
import { BoardError } from "@birdwatch/factory-backend/lib/errors";

import type { FunctionArgs, FunctionReference, FunctionReturnType } from "~/lib/api";
import type { RpcResult } from "~/server/rpc";

/**
 * This browser tab, sent with every call, so the live update a write causes is not fetched
 * again by the tab that made it (data/live-updates.tsx). Null outside the browser.
 */
export const tabOrigin: string | null = typeof window === "undefined" ? null : crypto.randomUUID();

/** The end of the line of writes: the next write is sent once this one has answered. */
let lastWrite: Promise<unknown> = Promise.resolve();

/** What a call fails with when the server's answer is not the API's JSON (a proxy's error page). */
const NO_ANSWER = {
  code: "internal",
  message: "The board did not answer. Try again.",
  status: 502,
};

async function send(kind: Kind, name: string, args: unknown): Promise<unknown> {
  const response = await fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, name, args, origin: tabOrigin }),
  });
  let result: RpcResult;
  try {
    result = (await response.json()) as RpcResult;
  } catch {
    throw new BoardError({ ...NO_ANSWER, status: response.status || NO_ANSWER.status });
  }
  if (!result.ok) throw new BoardError(result.error);
  return result.value;
}

/** Runs a public function and returns its result, or throws its BoardError. */
export function call<K extends Kind, Ref extends FunctionReference<K>>(
  kind: K,
  ref: Ref,
  args: FunctionArgs<Ref>,
): Promise<FunctionReturnType<Ref>> {
  if (kind === "query") return send(kind, ref.name, args) as Promise<FunctionReturnType<Ref>>;
  const result = lastWrite.then(() => send(kind, ref.name, args));
  lastWrite = result.catch(() => undefined);
  return result as Promise<FunctionReturnType<Ref>>;
}

/**
 * Runs a public function at once, outside the line of writes: for the upload start, finish and
 * discards, whose order does not matter to other writes. Never wrapped in runWrite either, so
 * live updates keep coming while files upload.
 */
export function callNow<K extends Kind, Ref extends FunctionReference<K>>(
  kind: K,
  ref: Ref,
  args: FunctionArgs<Ref>,
): Promise<FunctionReturnType<Ref>> {
  return send(kind, ref.name, args) as Promise<FunctionReturnType<Ref>>;
}

/**
 * Sends a public function's call as the page goes away, with fetch's `keepalive`, so the browser
 * finishes it after the tab is gone. Best effort: nothing waits for the answer. For discarding
 * the uploads a closing tab leaves unfinished (shell/upload-status.tsx).
 */
export function callOnLeave<K extends Kind, Ref extends FunctionReference<K>>(
  kind: K,
  ref: Ref,
  args: FunctionArgs<Ref>,
): void {
  if (typeof fetch !== "function") return;
  void fetch("/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, name: ref.name, args, origin: tabOrigin }),
    keepalive: true,
  }).catch(() => {});
}
