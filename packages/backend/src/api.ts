// Every server function by module, as the web app names them: "board.thread" is
// api.board.thread. The web app calls only the public ones (publicFunction), through its server
// functions (apps/factory/src/server/rpc.ts); tests and server code import them directly.
import type { AnyFunction } from "./functions";
import * as board from "./board";
import * as harnessSessions from "./harnessSessions";
import * as invites from "./invites";
import * as machines from "./machines";
import * as people from "./people";

export const api = { board, harnessSessions, invites, machines, people };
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
