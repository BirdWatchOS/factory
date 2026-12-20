// Every server function by module. For example, "board.thread" is api.board.thread. The web app's
// POST /api/rpc (apps/factory/src/server/rpc.ts) uses publicFunction to find public functions.
// Tests and server code can import the functions directly.
import type { AnyFunction } from "./functions";
import * as board from "./board";
import * as files from "./files";
import * as harnessSessions from "./harnessSessions";
import * as invites from "./invites";
import * as machines from "./machines";
import * as people from "./people";

export const api = { board, files, harnessSessions, invites, machines, people };
export type Api = typeof api;

/** A public function by its name ("board.thread"), or null when there is none. */
export function publicFunction(name: string): AnyFunction | null {
  const [module, fn, extra] = name.split(".");
  if (!module || !fn || extra !== undefined || !Object.hasOwn(api, module)) return null;
  const exports = api[module as keyof Api] as Record<string, unknown>;
  if (!Object.hasOwn(exports, fn)) return null;
  const found = exports[fn] as Partial<AnyFunction> | undefined;
  return found && typeof found === "object" && found.visibility === "public" && found.kind
    ? (found as AnyFunction)
    : null;
}
