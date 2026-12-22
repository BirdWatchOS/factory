// Calls to the backend's public functions. Each call is one POST to the app's API at /api/rpc
// (server/rpc.ts): the server reads the session from the request's cookies, runs the function by
// name and answers with its result or its board error, which is thrown here as a BoardError.
// A call that never reached the server (offline, a dropped connection) throws a BoardError with
// the code network, whose message says so.
//
// Writes (mutations and actions) go out one at a time, in the order they were made, so a later
// write never overtakes an earlier one. Their optimistic changes do not wait (data/writes.ts).
// callNow is the exception: the upload start, upload finish and discarding go out at once, so a
// long upload never waits in the line of writes or holds it up (features/files/upload-store.ts).
//
// Every call carries the tab's build (lib/build.ts). A tab of an older build is answered 409
// stale_client, or 404 with stale: true for a function this build no longer has; it is then out of
// date (lib/new-version.ts), and its later writes are refused here at once without a request, as
// the server would refuse them. Queries and callNow still go out; of the callNow calls, the server
// still takes only the message box's upload calls (OLD_BUILD_ALLOWED in lib/build.ts), so a
// profile photo's upload start is refused too.
import type { Kind } from "@birdwatch/factory-backend/functions";
import { BoardError } from "@birdwatch/factory-backend/lib/errors";

import type { FunctionArgs, FunctionReference, FunctionReturnType } from "~/lib/api";
import { BUILD_HEADER, BUILD_ID, STALE_CLIENT, STALE_CLIENT_MESSAGE } from "~/lib/build";
import { newVersion } from "~/lib/new-version";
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

/** The code of a call that never reached the server (offline, or the connection dropped). */
export const NETWORK = "network";

/**
 * What a call fails with when fetch could not send it: the browser is offline or the connection
 * dropped. Status 503, so callers that try a failed server again try this again too.
 */
function networkError(): BoardError {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return new BoardError({
    code: NETWORK,
    message: offline
      ? "You're offline. Try again when you're back online."
      : "Couldn't reach the server. Try again.",
    status: 503,
  });
}

/** What a call from an out-of-date tab fails with. */
const STALE = { code: STALE_CLIENT, message: STALE_CLIENT_MESSAGE, status: 409 };

/** Every call's headers: JSON, and the tab's build. */
const HEADERS = { "content-type": "application/json", [BUILD_HEADER]: BUILD_ID };

async function send(kind: Kind, name: string, args: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch("/api/rpc", {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ kind, name, args, origin: tabOrigin }),
    });
  } catch {
    throw networkError();
  }
  let result: RpcResult;
  try {
    result = (await response.json()) as RpcResult;
  } catch {
    throw new BoardError({ ...NO_ANSWER, status: response.status || NO_ANSWER.status });
  }
  if (result.ok) return result.value;
  if (result.stale || result.error.code === STALE_CLIENT) {
    newVersion.note(result.build ?? null);
    throw new BoardError(STALE);
  }
  throw new BoardError(result.error);
}

/**
 * Sends a write, unless the tab is out of date: then it is refused at once, so its optimistic
 * change is undone and a send's text goes back to its message box.
 */
function sendWrite(kind: Kind, name: string, args: unknown): Promise<unknown> {
  if (newVersion.isReady()) return Promise.reject(new BoardError(STALE));
  return send(kind, name, args);
}

/** Runs a public function and returns its result, or throws its BoardError. */
export function call<K extends Kind, Ref extends FunctionReference<K>>(
  kind: K,
  ref: Ref,
  args: FunctionArgs<Ref>,
): Promise<FunctionReturnType<Ref>> {
  if (kind === "query") return send(kind, ref.name, args) as Promise<FunctionReturnType<Ref>>;
  const result = lastWrite.then(() => sendWrite(kind, ref.name, args));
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
    headers: HEADERS,
    body: JSON.stringify({ kind, name: ref.name, args, origin: tabOrigin }),
    keepalive: true,
  }).catch(() => {});
}
