// Factory's server functions: queries, mutations and actions with checked arguments.
//
// - A query reads in a read-only snapshot.
// - A mutation writes in one serializable transaction (board writes: read committed behind the
//   board's row lock). Postgres may run it again on a conflict, so it must not do anything
//   outside the database: emails and other work go in ctx.after, which runs once, after the
//   commit. ctx.changed(channel) publishes a live update after commit.
// - An action does outside work (email, Better Auth) and calls queries and mutations, each in
//   its own transaction.
//
// The web app calls public functions by name (src/api.ts). The HTTP API, the auth hooks, the
// jobs and the tests import functions and run them with runQuery, runMutation and runAction.
import * as z from "zod";

import type { Isolation } from "./db/database";
import type { Db } from "./db/sql";
import { fail } from "./lib/errors";
import type { RequestInfo } from "./lib/request";
import { getRuntime } from "./runtime";

export type { RequestInfo };

/** Who is signed in: subject is the Better Auth user ID. null when signed out. */
export type Identity = { subject: string } | null;

export interface QueryCtx {
  db: Db;
  identity: Identity;
}

export interface MutationCtx extends QueryCtx {
  /** Runs once after the transaction commits (never on a rollback). Failures are logged. */
  after(task: () => Promise<unknown>): void;
  /** Publishes a live update on this channel after the transaction commits. */
  changed(channel: string): void;
  /** The IP address and browser of the request this call serves, for the audit log. */
  request: RequestInfo | null;
}

export interface ActionCtx {
  identity: Identity;
  runQuery<F extends FunctionDef<"query">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
  runMutation<F extends FunctionDef<"mutation">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
  runAction<F extends FunctionDef<"action">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
}

export type Kind = "query" | "mutation" | "action";
export type Visibility = "public" | "internal";

export type CtxFor<K extends Kind> = K extends "query"
  ? QueryCtx
  : K extends "mutation"
    ? MutationCtx
    : ActionCtx;

export interface FunctionDef<
  K extends Kind = Kind,
  V extends Visibility = Visibility,
  In = any,
  Out = any,
  R = any,
> {
  readonly kind: K;
  readonly visibility: V;
  readonly args: z.ZodType<Out, In>;
  /** What the function returns. Checked in tests, typed everywhere. */
  readonly returns?: z.ZodType;
  /** A mutation's transaction isolation: serializable unless it says otherwise. */
  readonly isolation?: Isolation;
  readonly handler: (ctx: CtxFor<K>, args: Out) => Promise<R>;
}

export type AnyFunction = FunctionDef<Kind, Visibility, any, any, any>;
/** The arguments a caller passes. */
export type ArgsOf<F> = F extends FunctionDef<any, any, infer In, any, any> ? In : never;
/** What the function returns. */
export type ResultOf<F> = F extends FunctionDef<any, any, any, any, infer R> ? R : never;

/** Arguments as named validators: { board: z.string(), limit: z.number().optional() }. */
export type Shape = Record<string, z.ZodType>;
export type ArgsIn<S extends Shape> = z.input<z.ZodObject<S>>;
export type ArgsOut<S extends Shape> = z.output<z.ZodObject<S>>;

export interface Definition<K extends Kind, S extends Shape, R> {
  args?: S;
  returns?: z.ZodType<R>;
  isolation?: Isolation;
  handler: (ctx: CtxFor<K>, args: ArgsOut<S>) => Promise<R>;
}

function builder<K extends Kind, V extends Visibility>(kind: K, visibility: V) {
  return <S extends Shape = {}, R = unknown>(
    def: Definition<K, S, R>,
  ): FunctionDef<K, V, ArgsIn<S>, ArgsOut<S>, R> => ({
    kind,
    visibility,
    // Unknown fields are refused.
    args: z.strictObject(def.args ?? ({} as S)) as unknown as z.ZodType<ArgsOut<S>, ArgsIn<S>>,
    ...(def.returns ? { returns: def.returns } : {}),
    ...(def.isolation ? { isolation: def.isolation } : {}),
    handler: def.handler,
  });
}

/** A query the web app may call. */
export const query = builder("query", "public");
/** A mutation the web app may call. */
export const mutation = builder("mutation", "public");
/** An action the web app may call. */
export const action = builder("action", "public");
export const internalQuery = builder("query", "internal");
export const internalMutation = builder("mutation", "internal");
export const internalAction = builder("action", "internal");

export interface CallOptions {
  identity?: Identity;
  /** The browser tab that asked, so its own live update echo can be skipped. */
  origin?: string | null;
  /**
   * The IP address and browser of the request this call serves (lib/request.ts requestInfo).
   * Mutations record them in the audit log; an action passes them to the calls it makes.
   */
  request?: RequestInfo | null;
}

function describe(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "The request is not valid.";
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/**
 * In tests, a result that does not match the function's returns schema fails the test, so a
 * port that returns null where a field should be left out shows up there, not in the browser.
 */
function checkResult<T>(fn: AnyFunction, result: T): T {
  if (fn.returns && process.env.VITEST) {
    const checked = fn.returns.safeParse(result);
    if (!checked.success) {
      throw new Error(`The result does not match its returns schema: ${describe(checked.error)}`);
    }
  }
  return result;
}

function parseArgs<F extends AnyFunction>(fn: F, args: unknown): unknown {
  const result = fn.args.safeParse(args ?? {});
  if (!result.success) fail("invalid_request", describe(result.error));
  return result.data;
}

export async function runQuery<F extends FunctionDef<"query">>(
  fn: F,
  args: ArgsOf<F>,
  options: CallOptions = {},
): Promise<ResultOf<F>> {
  const parsed = parseArgs(fn, args);
  const identity = options.identity ?? null;
  return checkResult(
    fn,
    await getRuntime().database.read((db) => fn.handler({ db, identity }, parsed)),
  );
}

export async function runMutation<F extends FunctionDef<"mutation">>(
  fn: F,
  args: ArgsOf<F>,
  options: CallOptions = {},
): Promise<ResultOf<F>> {
  const parsed = parseArgs(fn, args);
  const identity = options.identity ?? null;
  const runtime = getRuntime();
  let after: Array<() => Promise<unknown>> = [];
  let channels = new Set<string>();
  const result = await runtime.database.write(async (db) => {
    // A retry starts over: nothing from a rolled-back attempt runs.
    after = [];
    channels = new Set();
    return await fn.handler(
      {
        db,
        identity,
        after: (task) => after.push(task),
        changed: (channel) => channels.add(channel),
        request: options.request ?? null,
      },
      parsed,
    );
  }, fn.isolation);
  checkResult(fn, result);
  if (channels.size > 0) runtime.waitUntil(runtime.publish([...channels], options.origin ?? null));
  for (const task of after) {
    runtime.waitUntil(
      task().catch((error: unknown) => {
        console.error("after-commit task failed", error);
      }),
    );
  }
  return result;
}

export async function runAction<F extends FunctionDef<"action">>(
  fn: F,
  args: ArgsOf<F>,
  options: CallOptions = {},
): Promise<ResultOf<F>> {
  const parsed = parseArgs(fn, args);
  const identity = options.identity ?? null;
  const inner: CallOptions = {
    identity,
    origin: options.origin ?? null,
    request: options.request ?? null,
  };
  const ctx: ActionCtx = {
    identity,
    runQuery: (f, a) => runQuery(f, a, inner),
    runMutation: (f, a) => runMutation(f, a, inner),
    runAction: (f, a) => runAction(f, a, inner),
  };
  return checkResult(fn, await fn.handler(ctx, parsed));
}

/** Runs any function by its kind. */
export async function runFunction(
  fn: AnyFunction,
  args: unknown,
  options: CallOptions = {},
): Promise<unknown> {
  switch (fn.kind) {
    case "query":
      return await runQuery(fn as FunctionDef<"query">, args, options);
    case "mutation":
      return await runMutation(fn as FunctionDef<"mutation">, args, options);
    case "action":
      return await runAction(fn as FunctionDef<"action">, args, options);
  }
}
