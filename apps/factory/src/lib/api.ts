// References to the backend's public functions, by name: api.board.thread is
// { name: "board.thread" }. Their types come from the backend's function definitions
// (packages/backend/src/api.ts), so arguments and results are checked when the app compiles,
// while the browser loads no backend code. data/call.ts sends a call by its reference's name.
import type { Api } from "@birdwatch/factory-backend/api";
import type { ArgsOf, Kind, ResultOf } from "@birdwatch/factory-backend/functions";

/** A public server function: its name, and its kind, arguments and result as types. */
export interface FunctionReference<K extends Kind = Kind, Args = any, Result = any> {
  /** "board.thread": the module, a dot, then the function. */
  readonly name: string;
  /** Types only: never set at run time. */
  readonly _kind?: K;
  readonly _args?: Args;
  readonly _result?: Result;
}

/** The arguments a function takes. */
export type FunctionArgs<Ref> =
  Ref extends FunctionReference<Kind, infer Args, unknown> ? Args : never;
/** What a function returns. */
export type FunctionReturnType<Ref> =
  Ref extends FunctionReference<Kind, unknown, infer Result> ? Result : never;

type ReferenceTo<F> = F extends { kind: infer K extends Kind; visibility: "public" }
  ? FunctionReference<K, ArgsOf<F>, ResultOf<F>>
  : never;

/** One module's public functions. Internal functions and other exports are left out. */
type PublicFunctions<Module> = {
  [
    Name in keyof Module as Module[Name] extends { kind: Kind; visibility: "public" } ? Name : never
  ]: ReferenceTo<Module[Name]>;
};

export type PublicApi = { [Module in keyof Api]: PublicFunctions<Api[Module]> };

const references = new Map<string, FunctionReference>();
const modules = new Map<string, Record<string, FunctionReference>>();

function reference(name: string): FunctionReference {
  let found = references.get(name);
  if (!found) {
    found = Object.freeze({ name });
    references.set(name, found);
  }
  return found;
}

function moduleOf(module: string): Record<string, FunctionReference> {
  let found = modules.get(module);
  if (!found) {
    found = new Proxy({} as Record<string, FunctionReference>, {
      get: (_target, fn) => (typeof fn === "string" ? reference(`${module}.${fn}`) : undefined),
    });
    modules.set(module, found);
  }
  return found;
}

/** Every public function, by module: api.board.thread. Each reference is one stable object. */
export const api = new Proxy({} as PublicApi, {
  get: (_target, module) => (typeof module === "string" ? moduleOf(module) : undefined),
});

/** The name a reference calls: "board.thread". */
export function getFunctionName(ref: FunctionReference): string {
  return ref.name;
}
