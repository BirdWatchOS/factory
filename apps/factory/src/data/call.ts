// Calls to the backend's public functions. Each call is one request to the app's server function
// (server/rpc.ts): the server reads the session from the request's cookies, runs the function by
// name and answers with its result or its board error, which is thrown here as a BoardError.
// During server rendering the same server function runs in this process with the request's
// cookies.
//
// Writes (mutations and actions) go out one at a time, in the order they were made, so a later
// write never overtakes an earlier one. Their optimistic changes do not wait (data/writes.ts).
import type { Kind } from "@birdwatch/factory-backend/functions";
import { BoardError } from "@birdwatch/factory-backend/lib/errors";

import type { FunctionArgs, FunctionReference, FunctionReturnType } from "~/lib/api";

/**
 * This browser tab, sent with every call, so the live update a write causes is not fetched
 * again by the tab that made it (data/live-updates.tsx). Null on the server.
 */
export const tabOrigin: string | null = typeof window === "undefined" ? null : crypto.randomUUID();

/** The end of the line of writes: the next write is sent once this one has answered. */
let lastWrite: Promise<unknown> = Promise.resolve();

async function send(kind: Kind, name: string, args: unknown): Promise<unknown> {
  // Loaded on first use: the server function's module is only a small client stub in the
  // browser, and pure code (and its tests) never loads it.
  const { callFunction } = await import("~/server/rpc");
  const result = await callFunction({ data: { kind, name, args, origin: tabOrigin } });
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
