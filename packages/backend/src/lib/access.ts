// Channel access: which private channels hide what from whom (docs/plans/board/05-identity-access.md#channels-and-members).
//
// A private channel hides itself and every channel under it from everyone who is not its
// member, board owners included. To see eng/db/x, a caller must be a member of every private
// channel among eng, eng/db and eng/db/x. A service key also needs a grant that covers the path
// (lib/caller.ts grantsAllow).
//
// The rule has two forms, built from the same facts:
//
// - The list form, readableSql: a SQL condition on a column. Every list and count puts it in its
//   WHERE clause before its LIMIT, so hidden rows never use up a page. readableChannelsSql is the
//   same rule as a set of channel paths, for "channel in (...)".
// - The point form, can() in lib/caller.ts: synchronous, over a per-call cache of the private
//   channels on the paths in question (ChannelAccess). loadPaths fills the cache with one query;
//   readRoot reads one root and loads its path. can(), need() and hidden() throw for a path that
//   was not loaded, so a forgotten load fails loudly and never counts as public. The system
//   caller (the board's own writes, such as deleting a task root's relations) sees everything and loads nothing.
//
// Later clauses go into both forms, and into the equivalence test in access.test.ts:
// direct messages and agent tokens (wave 3, "Never miss what needs you"), and guests and private
// boards (wave 10, "Enterprise admin and trust").
import type { Board, ChannelMember, Message } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { isTaskScope } from "./scope";
import { can, type Caller, type GrantEntry, implies, type Perm } from "./caller";

export interface ChannelAccess {
  boardId: string;
  principal: string;
  /** The board's own writes: nothing is hidden, and nothing needs loading. */
  system: boolean;
  /**
   * Each loaded prefix of a path: null when it is not a private channel, else whether the
   * caller is its member. A path is loaded when every prefix of it is here.
   */
  prefixes: Map<string, boolean | null>;
}

/** No private channel hides anything: for the board's own writes, which no person makes. */
export function systemAccess(): ChannelAccess {
  return { boardId: "", principal: "board", system: true, prefixes: new Map() };
}

/** An empty cache for this principal on this board: nothing loaded yet. */
export function emptyAccess(boardId: string, principal: string): ChannelAccess {
  return { boardId, principal, system: false, prefixes: new Map() };
}

/** "a/b/c" -> ["a", "a/b", "a/b/c"]. */
export function prefixes(path: string): string[] {
  const parts = path.split("/");
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

/**
 * The private channels on a path, outermost first, the channel itself included. The task scope
 * has none. Throws for a path whose prefixes were not loaded (loadPaths).
 */
export function privateOnPath(access: ChannelAccess, path: string): string[] {
  if (access.system || isTaskScope(path)) return [];
  const found: string[] = [];
  for (const p of prefixes(path)) {
    const member = access.prefixes.get(p);
    if (member === undefined) throw new Error(`Channel access for #${path} was not loaded`);
    if (member !== null) found.push(p);
  }
  return found;
}

/** The first private channel on the path that the caller is not in, or null when none hides it. */
export function hiddenBy(access: ChannelAccess, path: string): string | null {
  for (const p of privateOnPath(access, path)) if (access.prefixes.get(p) === false) return p;
  return null;
}

/** The nearest private channel above this one (not the channel itself), or null. */
export function openTo(access: ChannelAccess, path: string): string | null {
  const above = privateOnPath(access, path).filter((p) => p !== path);
  return above.at(-1) ?? null;
}

/**
 * Loads these paths into the cache: the private channels among their prefixes and whether the
 * caller is in each, in one query. Paths already loaded, and the task scope, cost nothing.
 */
export async function loadPaths(
  db: Db,
  access: ChannelAccess,
  paths: Iterable<string | null>,
): Promise<void> {
  if (access.system) return;
  const wanted = new Set<string>();
  for (const path of paths) {
    if (path === null || isTaskScope(path)) continue;
    for (const p of prefixes(path)) if (!access.prefixes.has(p)) wanted.add(p);
  }
  if (wanted.size === 0) return;
  const rows = await db.many<{ path: string; member: boolean }>(
    sql`select c.path, exists (
          select 1 from channel_members m
          where m.board_id = c.board_id and m.channel = c.path and m.principal = ${access.principal}
        ) as member
        from channels c
        where c.board_id = ${access.boardId} and c.visibility = 'private'
          and c.path = any(${[...wanted]}::text[])`,
  );
  for (const p of wanted) access.prefixes.set(p, null);
  for (const r of rows) access.prefixes.set(r.path, r.member);
}

/** Records in the cache that a loaded channel is now private, and whether the caller is in it. */
export function markPrivate(access: ChannelAccess, path: string, member: boolean): void {
  if (!access.system) access.prefixes.set(path, member);
}

/** Records in the cache that a channel is now public. */
export function markPublic(access: ChannelAccess, path: string): void {
  if (!access.system) access.prefixes.set(path, null);
}

/** Records in the cache that the caller left these channels: the private ones now hide. */
export function markLeft(access: ChannelAccess, paths: Iterable<string>): void {
  for (const p of paths)
    if (typeof access.prefixes.get(p) === "boolean") access.prefixes.set(p, false);
}

/**
 * The one-root point check: the message, or its root when it is a reply, with the root's path
 * loaded. null when either is missing or the caller cannot read the root.
 */
export async function readRoot(
  db: Db,
  board: Board,
  caller: Caller,
  n: number,
): Promise<Message | null> {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const found = await db.maybe<Message>(
    sql`select * from messages where board_id = ${board.id} and n = ${n}::bigint`,
  );
  if (!found) return null;
  const root =
    found.re === null
      ? found
      : await db.maybe<Message>(
          sql`select * from messages where board_id = ${board.id} and n = ${found.re}::bigint`,
        );
  if (!root) return null;
  if (caller.access) await loadPaths(db, caller.access, [root.channel]);
  return can(caller, root.channel, "read") ? root : null;
}

// ---------- the list form ----------

/** The private channels on the board that this principal is not in. */
function hiddenRootsSql(boardId: string, principal: string): SqlQuery {
  return sql`select hp.path from channels hp
    where hp.board_id = ${boardId} and hp.visibility = 'private'
      and not exists (
        select 1 from channel_members hm
        where hm.board_id = ${boardId} and hm.channel = hp.path and hm.principal = ${principal}
      )`;
}

/**
 * No prefix of the column is a private channel the principal is not in. Written inline, because
 * a SQL function holding a sub-select is not inlined and would run once per row. The check runs
 * once per row: Postgres (17, on PGlite) plans it as a semi join that, for each prefix of the
 * path, probes channels (board_id, path) and then, memoized, channel_members for the principal.
 * That is a few microseconds a row, so a list bounds how many rows it checks (lib/reads.ts).
 */
function notHiddenSql(boardId: string, principal: string, column: SqlQuery): SqlQuery {
  return sql`not exists (
    select 1 from generate_series(1, cardinality(string_to_array(${column}, '/'))) as on_path(i)
    where array_to_string((string_to_array(${column}, '/'))[1:on_path.i], '/')
      in (${hiddenRootsSql(boardId, principal)})
  )`;
}

/**
 * The service grants that give this permission, as a condition on the column: "*" is every
 * path, "x/" is x and everything below it, any other entry is that path only (so "~tasks" is
 * the task scope). starts_with, never LIKE: "_" is a valid character in a path.
 */
function grantsSql(grants: readonly GrantEntry[], column: SqlQuery, perm: Perm): SqlQuery {
  const entries = grants.filter((g) => g.can.some((p) => implies(p, perm))).map((g) => g.channel);
  if (entries.includes("*")) return sql`true`;
  if (entries.length === 0) return sql`false`;
  const parts = entries.map((entry) => {
    if (!entry.endsWith("/")) return sql`${column} = ${entry}::text`;
    const base = entry.slice(0, -1);
    return sql`(${column} = ${base}::text or starts_with(${column}, ${`${base}/`}::text))`;
  });
  return sql`(${sql.join(parts, " or ")})`;
}

/**
 * The access rule as a row condition on a channel column: true where the caller may do `perm`
 * there, the same answer as can() (access.test.ts checks this), except for a NULL column. A NULL
 * column (an event with no channel) is board-wide, so it always passes. can(caller, null) means
 * "on every channel" instead, which a service passes only with a "*" grant. So use this only on
 * columns where NULL means board-wide.
 *
 * The system caller passes everything. A person passes where no private channel hides the path;
 * `manage` needs an owner. A service also needs a grant on the path. Direct messages and agent
 * tokens (wave 3) and guests (wave 10) add their clauses here and in can().
 */
export function readableSql(
  caller: Caller,
  boardId: string,
  column: SqlQuery,
  perm: Perm = "read",
): SqlQuery {
  if (caller.access?.system) return sql`true`;
  const notHidden = notHiddenSql(boardId, caller.principal, column);
  let rule: SqlQuery;
  if (caller.kind === "person") {
    rule = perm === "manage" && caller.role !== "owner" ? sql`false` : notHidden;
  } else {
    rule = sql`(${grantsSql(caller.grants, column, perm)} and ${notHidden})`;
  }
  return sql`(${column} is null or ${rule})`;
}

/**
 * The same rule as a set: every channel path on the board the caller may do `perm` in, plus the
 * task scope (which has no channels row) when the caller may. For "channel in (...)", so the
 * planner reads the board's channels once instead of checking each row.
 */
export function readableChannelsSql(
  caller: Caller,
  boardId: string,
  perm: Perm = "read",
): SqlQuery {
  const tasks = sql.raw("'~tasks'::text");
  return sql`select c.path from channels c
    where c.board_id = ${boardId} and ${readableSql(caller, boardId, sql.raw("c.path"), perm)}
    union all
    select ${tasks} where ${readableSql(caller, boardId, tasks, perm)}`;
}

// ---------- member rows ----------

/** One member row, or null. */
export async function memberRow(
  db: Db,
  boardId: string,
  channel: string,
  principal: string,
): Promise<ChannelMember | null> {
  return await db.maybe<ChannelMember>(
    sql`select * from channel_members
        where board_id = ${boardId} and channel = ${channel} and principal = ${principal}`,
  );
}

/**
 * Can this principal get past every private channel on the path? One read per private channel
 * on it, so checking many principals (mentions) stays cheap. `access` is the writer's, with the
 * path loaded.
 */
export async function principalPasses(
  db: Db,
  boardId: string,
  access: ChannelAccess,
  path: string,
  principal: string,
): Promise<boolean> {
  for (const p of privateOnPath(access, path)) {
    if (!(await memberRow(db, boardId, p, principal))) return false;
  }
  return true;
}
