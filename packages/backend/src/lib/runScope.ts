// The run scope (D150, docs/plans/board/04-tasks.md, "What the run may do"): what a task run's
// token may do on the board. A task token acts as its sender's reserved `task-run` profile
// (user:<sender>+task-run) and only on its own task: it reads the task and the roots linked to it
// that every member can read, replies in the task, edits and deletes its own replies there,
// uploads and attaches its own files, moves the task between In Progress and In Review, and asks
// a person. Everything else answers 403 run_scope. Three checks enforce it, each on its own: the
// HTTP API's route allowlist (http.ts), the function allowlist (lib/functions.ts runScope) and
// the root checks in the handlers (this file's helpers). A run's post, question, file name or
// uploaded file that holds a secret is refused (holdsSecret).
import type { Board } from "../db/rows";
import { type Db, sql } from "../db/sql";
import { isTaskScope } from "./scope";
import { prefixes } from "./access";
import type { Caller } from "./caller";
import { fail } from "./errors";

/** The reserved profile of every task run: no other caller may name it (lib/validate.ts). */
export const TASK_RUN_PROFILE = "task-run";
/** Task tokens start with this; person tokens with fpt_ and service keys with fsk_. */
export const TASK_TOKEN_PREFIX = "ftt_";
/** Most linked roots a run may read besides its task. */
export const RUN_LINKED_MAX = 100;

/** A task run's own place on the board, from its token (lib/caller.ts tokenCaller). */
export interface RunScope {
  boardId: string;
  /** The task's root number. */
  n: number;
  runId: string;
  /**
   * The roots the run may read: its task, and the linked roots every member can read. Worked
   * out once per call, when the caller is built for the board (lib/caller.ts withAccess).
   */
  roots?: ReadonlySet<number>;
}

/** Does this token text name a task token? Only the prefix: the backend checks the token itself. */
export function isTaskToken(token: string): boolean {
  return token.startsWith(TASK_TOKEN_PREFIX);
}

/** The run's actor for a sender's principal. */
export function runActor(sender: string): string {
  return `${sender}+${TASK_RUN_PROFILE}`;
}

/** The message every refusal of the run scope carries. */
export function runScopeMessage(scope: Pick<RunScope, "n">): string {
  return `This run may work only on task #${scope.n}.`;
}

/** 403 run_scope for a task run's caller. */
export function refuseRun(scope: Pick<RunScope, "n">): never {
  fail("run_scope", runScopeMessage(scope));
}

/** Refuses a task run's caller outright: for what a run may never do. */
export function noRuns(caller: Caller): void {
  if (caller.onlyTask) refuseRun(caller.onlyTask);
}

/** Refuses a task run's caller on any task but its own. */
export function ownTaskOnly(caller: Caller, n: number): void {
  if (caller.onlyTask && caller.onlyTask.n !== n) refuseRun(caller.onlyTask);
}

/** May this caller read this root? Every caller but a task run's, as far as the run scope goes. */
export function runMayRead(caller: Caller, n: number): boolean {
  const scope = caller.onlyTask;
  if (!scope) return true;
  return scope.n === n || (scope.roots?.has(n) ?? false);
}

/**
 * The roots a run may read: its task, and the roots linked to it (related threads and tasks,
 * blocked by, blocking) that are live and in no private channel, since what the run reads it
 * can post into the task, which every member reads. A direct board never has a task.
 */
export async function runRoots(db: Db, board: Pick<Board, "id">, n: number): Promise<Set<number>> {
  const linked = await db.many<{ n: number; channel: string }>(
    sql`select m.n, m.channel from (
          select case when l.a = ${n}::bigint then l.b else l.a end as n from links l
          where l.board_id = ${board.id} and (l.a = ${n}::bigint or l.b = ${n}::bigint)
          union
          select tn.need as n from task_needs tn
          where tn.board_id = ${board.id} and tn.task = ${n}::bigint
          union
          select tn.task as n from task_needs tn
          where tn.board_id = ${board.id} and tn.need = ${n}::bigint
        ) r
        join messages m on m.board_id = ${board.id} and m.n = r.n
        where m.re is null and not m.deleted
        order by m.n limit ${RUN_LINKED_MAX}`,
  );
  const paths = new Set<string>();
  for (const root of linked) {
    if (!isTaskScope(root.channel)) for (const p of prefixes(root.channel)) paths.add(p);
  }
  const hidden =
    paths.size === 0
      ? new Set<string>()
      : new Set(
          (
            await db.many<{ path: string }>(
              sql`select path from channels where board_id = ${board.id}
                  and visibility = 'private' and path = any(${[...paths]}::text[])`,
            )
          ).map((c) => c.path),
        );
  const roots = new Set<number>([n]);
  for (const root of linked) {
    const open = isTaskScope(root.channel) || prefixes(root.channel).every((p) => !hidden.has(p));
    if (open) roots.add(root.n);
  }
  return roots;
}

/** Anthropic's API key prefix: any key of the kind, not only the server's. */
const SECRET_PATTERNS: readonly RegExp[] = [/sk-ant-[A-Za-z0-9_-]{8,}/];

/**
 * The server's own secrets a task run's text may not hold, by the start of each value (never
 * logged, never sent anywhere): the main Upstash Redis token, which every runner on a machine
 * holds today, the model provider's API key and the server's own signing secrets.
 */
const SECRET_ENV = [
  "UPSTASH_REDIS_REST_TOKEN",
  "ANTHROPIC_API_KEY",
  "BETTER_AUTH_SECRET",
  "MACHINE_ROOT_SECRET",
  "CRON_SECRET",
] as const;
/** How much of a secret's start is matched: enough never to match by chance. */
const SECRET_START = 20;

function serverSecretStarts(): string[] {
  const starts: string[] = [];
  for (const name of SECRET_ENV) {
    const value = process.env[name];
    if (value && value.length >= 12) starts.push(value.slice(0, SECRET_START));
  }
  return starts;
}

/** Runs of Base64 (or Base64url) at least this long are decoded and checked too. */
const BASE64_RUN = /[A-Za-z0-9+/_-]{24,}={0,2}/g;
/** Most Base64 runs one text gets decoded: enough for any reply, cheap for a large file. */
const BASE64_RUNS_MAX = 2000;

/** Does this plain text hold a key with Anthropic's prefix, or the start of a server secret? */
function holdsSecretAsIs(text: string, starts: readonly string[]): boolean {
  return SECRET_PATTERNS.some((p) => p.test(text)) || starts.some((s) => text.includes(s));
}

/**
 * Does this text hold a secret: a key with Anthropic's prefix, or the start of one of the
 * server's own secrets, as it is or Base64-encoded (from each of the four offsets, so a secret in
 * the middle of an encoded text is found too)? Cheap, and not a full defence: another encoding, a
 * split string or a compressed file gets past it (the run scope and the hosts are the defence).
 */
export function holdsSecret(text: string): boolean {
  const starts = serverSecretStarts();
  if (holdsSecretAsIs(text, starts)) return true;
  let runs = 0;
  for (const match of text.matchAll(BASE64_RUN)) {
    runs += 1;
    if (runs > BASE64_RUNS_MAX) break;
    const run = match[0].replace(/=+$/, "");
    for (let offset = 0; offset < 4; offset += 1) {
      const decoded = Buffer.from(run.slice(offset), "base64").toString("latin1");
      if (holdsSecretAsIs(decoded, starts)) return true;
    }
  }
  return false;
}

/** 400 secret_in_text when a task run's text holds a secret (holdsSecret). */
export function refuseSecrets(caller: Caller, text: string | undefined): void {
  if (!caller.onlyTask || text === undefined) return;
  if (holdsSecret(text)) {
    fail(
      "secret_in_text",
      "This text looks like it holds a secret key, so it was not posted. Leave the key out.",
    );
  }
}

/** 400 secret_in_text when a task run's file name holds a secret (holdsSecret). */
export function refuseSecretName(caller: Caller, name: string): void {
  if (caller.onlyTask && holdsSecret(name)) {
    fail(
      "secret_in_text",
      "This file name looks like it holds a secret key, so the upload was not started.",
    );
  }
}

/** The message of a task run's upload whose bytes hold a secret (files.ts finishFile). */
export const SECRET_IN_FILE =
  "This file looks like it holds a secret key, so it was not uploaded. Leave the key out.";
