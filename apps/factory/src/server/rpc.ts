import { publicFunction } from "@birdwatch/factory-backend/api";
import { sessionFromHeaders } from "@birdwatch/factory-backend/auth";
import { type Kind, runFunction } from "@birdwatch/factory-backend/functions";
import { type BoardErrorData, isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import * as z from "zod";

// The one server function behind every board read and write in the web app (src/data/call.ts).
// It runs a public backend function (packages/backend/src/api.ts) by name, as the person whose
// Better Auth session the request's cookies carry. From the browser it is a POST to this app;
// during server rendering it runs in the same process with the request's cookies.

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

function refused(code: string, message: string, status: number): RpcResult {
  return { ok: false, error: { code, message, status } };
}

/**
 * Runs one public function. Board errors come back as { ok: false, error } with their code,
 * message and status; anything else is logged and answered as internal.
 */
// The value is whatever the function returns: plain JSON-like data, which TanStack Start sends
// as it is. Its type is the function's own (src/lib/api.ts), so the output check is off here.
export const callFunction = createServerFn({ method: "POST", strict: { output: false } })
  .validator((input: RpcInput) => input)
  .handler(async ({ data }): Promise<RpcResult> => {
    const input = rpcInput.safeParse(data);
    if (!input.success) return refused("invalid_request", "The request is not valid.", 400);
    const { kind, name, args, origin } = input.data;
    const fn = publicFunction(name);
    if (!fn) return refused("not_found", `No function named ${name}.`, 404);
    if (fn.kind !== kind) {
      return refused("invalid_request", `${name} is a ${fn.kind}, not a ${kind}.`, 400);
    }
    try {
      const { identity, setCookies } = await sessionFromHeaders(getRequest().headers);
      // A session due for extending comes back with a new cookie: pass it on to the browser.
      if (setCookies.length > 0) setResponseHeader("set-cookie", setCookies);
      const value = await runFunction(fn, args, { identity, origin });
      return { ok: true, value };
    } catch (error) {
      if (isBoardError(error)) return { ok: false, error: error.data };
      console.error(`rpc ${kind} ${name} failed`, error);
      return { ok: false, error: INTERNAL };
    }
  });
