// Who is asking, and what they may do. A caller is a principal (user:<handle> or
// service:<name>) and an optional profile; the actor is principal or principal+profile.
//
// Access in v1 follows the plan's starting grants (P70) without a grants editor:
// owners may do everything, every person may read, post, react and label everywhere,
// and a service key may do only what its key lists. On top of that, a private channel hides
// itself and everything under it from everyone who is not its member (lib/access.ts).
//
// can(), need() and hidden() are the point form of the access rule: synchronous checks over the
// caller's per-call cache (Caller.access). Load a path first (lib/access.ts loadPaths, readRoot,
// BoardWrite.see); for a path that was not loaded they throw, unless the caller is the system
// caller. Lists use the SQL form instead (lib/access.ts readableSql), which gives the same answer.
import type { Board, Person, Token } from "../db/rows";
import { type Db, sql } from "../db/sql";
import type { Identity } from "../functions";
import { isTaskScope } from "./scope";
import { type ChannelAccess, emptyAccess, hiddenBy, loadPaths } from "./access";
import { fail } from "./errors";
import { sha256Hex } from "./hash";
import { type RunScope, refuseRun, runRoots, TASK_RUN_PROFILE } from "./runScope";
import { profileName } from "./validate";

export type Perm = "read" | "post" | "react" | "label" | "manage";
export interface GrantEntry {
  channel: string;
  can: Perm[];
}

export interface Caller {
  principal: string;
  profile: string | null;
  actor: string;
  kind: "person" | "service";
  role: "owner" | "member" | null;
  /** For services only: what the key may do. */
  grants: GrantEntry[];
  /**
   * For service keys only: when the key was made (tokens.created_at). The key counts as the
   * uploader only of files started since then (lib/files.ts isUploader).
   */
  keySince?: number;
  handle: string;
  /** For people: when they joined (people.createdAt). With no read mark, older is read. */
  since?: number;
  /**
   * For load-test people (people.load_board_id): their own board, the only board they may
   * call (onlyOwnBoard). null or missing for everyone else.
   */
  loadBoardId?: string | null;
  /**
   * True only for the signed-in person in the web app (viewerCaller), never for a token. Direct
   * messages are open to these callers only (withAccess).
   */
  viewer?: boolean;
  /**
   * For a task run's token only (D150): the run's board, task and run, and once the caller is
   * built for that board, the roots it may read. Everything else answers 403 run_scope
   * (lib/runScope.ts).
   */
  onlyTask?: RunScope;
  /**
   * The per-call cache of the private channels on the paths this call checks, and the caller's
   * memberships in them (lib/access.ts). Made empty once the board is found (withAccess); can()
   * refuses to answer without it, or for a path not loaded into it.
   */
  access?: ChannelAccess;
}

/**
 * Refuses a load-test person on any board but their own, as if the board did not exist. They
 * are listed only there (lib/people.ts listedOn), so they may not read or act anywhere else.
 */
export function onlyOwnBoard(caller: Caller, board: Pick<Board, "id" | "name">): void {
  if (caller.loadBoardId && caller.loadBoardId !== board.id) {
    fail("board_not_found", `No board named ${board.name}.`);
  }
}

/**
 * The gate of a direct board (a direct message conversation, D152): only a person in the web app
 * (viewerCaller) who is one of its members passes. Everyone else, owners and every token
 * included, gets board_not_found, as if the board did not exist. Nobody has owner rights there:
 * the caller comes back as a member, so each person edits and deletes only their own messages.
 */
export async function directGate<C extends Caller>(
  db: Reader,
  board: Pick<Board, "id" | "name">,
  caller: C,
): Promise<C> {
  const member =
    caller.viewer === true && caller.kind === "person" && caller.profile === null
      ? await db.maybe<{ principal: string }>(
          sql`select principal from direct_members
              where board_id = ${board.id}::uuid and principal = ${caller.principal}`,
        )
      : null;
  if (!member) fail("board_not_found", `No board named ${board.name}.`);
  return { ...caller, role: "member" };
}

/**
 * The caller with an empty channel access cache for this board, and these paths loaded into it.
 * It reads nothing else: no list of the board's private channels. Load-test people only on their
 * board, and a direct board only for its members (directGate).
 */
export async function withAccess(
  db: Reader,
  board: Board,
  caller: Caller,
  paths: readonly string[] = [],
): Promise<Caller & { access: ChannelAccess }> {
  onlyOwnBoard(caller, board);
  const gated = board.kind === "direct" ? await directGate(db, board, caller) : caller;
  const access = emptyAccess(board.id, caller.principal);
  await loadPaths(db, access, paths);
  const scope = gated.onlyTask;
  if (scope) {
    // A task run works on its own board only, and reads only its task and its open linked roots.
    if (scope.boardId !== board.id) refuseRun(scope);
    return { ...gated, access, onlyTask: { ...scope, roots: await runRoots(db, board, scope.n) } };
  }
  return { ...gated, access };
}

/**
 * Is this channel hidden from the caller by a private channel they are not in? Throws when the
 * path was not loaded into the caller's access cache.
 */
export function hidden(caller: Caller, channel: string): boolean {
  if (!caller.access) throw new Error("Channel access was not loaded for this caller.");
  return hiddenBy(caller.access, channel) !== null;
}

type Reader = Db;
type Writer = Db;

export function actorId(principal: string, profile: string | null): string {
  return profile ? `${principal}+${profile}` : principal;
}

export function principalOf(actor: string): string {
  return actor.split("+", 1)[0]!;
}

export function personCaller(person: Person, profile: string | null): Caller {
  const principal = `user:${person.handle}`;
  return {
    principal,
    profile,
    actor: actorId(principal, profile),
    kind: "person",
    role: person.role,
    grants: [],
    handle: person.handle,
    since: person.createdAt,
    loadBoardId: person.loadBoardId,
  };
}

/** The person row for a Better Auth user, or null. */
export async function personByAuthUser(db: Reader, authUserId: string): Promise<Person | null> {
  return await db.maybe<Person>(sql`select * from people where auth_user_id = ${authUserId}`);
}

/** The signed-in person in the viewer. */
export async function viewerCaller(ctx: { db: Reader; identity: Identity }): Promise<Caller> {
  const identity = ctx.identity;
  if (!identity) fail("unauthorized", "Sign in first.");
  const person = await personByAuthUser(ctx.db, identity.subject);
  if (!person || person.disabledAt !== null) {
    fail("unauthorized", "This account has no access to Factory.");
  }
  return { ...personCaller(person, null), viewer: true };
}

export async function viewerPerson(ctx: {
  db: Reader;
  identity: Identity;
}): Promise<Person | null> {
  if (!ctx.identity) return null;
  const person = await personByAuthUser(ctx.db, ctx.identity.subject);
  return person && person.disabledAt === null ? person : null;
}

/** Why a task run's token no longer works (401 run_ended). */
const RUN_ENDED = "This task run has ended, so its token no longer works.";

/**
 * A task run's caller (D150): the sender as the reserved task-run profile, on the run's task only.
 * Its X-Board-Profile header is ignored. Refused with 401 when the token expired or was revoked,
 * when the sender is disabled, and (run_ended) when the run ended or its task is finished or
 * deleted.
 */
async function taskCaller(db: Reader, token: Token): Promise<Caller> {
  if (token.revokedAt !== null || (token.expiresAt ?? 0) <= Date.now())
    fail("run_ended", RUN_ENDED);
  const run = await db.maybe<{ endedAt: number | null; taskN: number; boardId: string }>(
    sql`select ended_at, task_n, board_id from task_runs where id = ${token.runId ?? null}::uuid`,
  );
  if (!run || run.endedAt !== null || !token.boardId || token.taskN == null) {
    fail("run_ended", RUN_ENDED);
  }
  const task = await db.maybe<{ status: string; deleted: boolean }>(
    sql`select t.status, m.deleted from tasks t
        join messages m on m.board_id = t.board_id and m.n = t.n
        where t.board_id = ${token.boardId}::uuid and t.n = ${token.taskN}::bigint`,
  );
  if (!task || task.deleted || task.status === "done" || task.status === "canceled") {
    fail("run_ended", RUN_ENDED);
  }
  const handle = token.principal.slice("user:".length);
  const person = await db.maybe<Person>(sql`select * from people where handle = ${handle}`);
  if (!person || person.disabledAt !== null) {
    fail("unauthorized", "The token's person has no access.");
  }
  return {
    ...personCaller(person, TASK_RUN_PROFILE),
    onlyTask: { boardId: token.boardId, n: token.taskN, runId: token.runId! },
  };
}

/** A caller from an API token (Authorization: Bearer) and an optional X-Board-Profile. */
export async function tokenCaller(
  db: Reader,
  auth: { token: string; profile?: string | null },
): Promise<{ caller: Caller; token: Token }> {
  const token = await db.maybe<Token>(
    sql`select * from tokens where hash = ${sha256Hex(auth.token)}`,
  );
  if (token?.kind === "task") return { caller: await taskCaller(db, token), token };
  if (!token || token.revokedAt !== null) {
    fail("unauthorized", "The token is not valid or was revoked.");
  }
  const profile = profileName(auth.profile);
  if (token.kind === "person") {
    const handle = token.principal.slice("user:".length);
    const person = await db.maybe<Person>(sql`select * from people where handle = ${handle}`);
    if (!person || person.disabledAt !== null) {
      fail("unauthorized", "The token's person has no access.");
    }
    return { caller: personCaller(person, profile), token };
  }
  const handle = token.principal.slice("service:".length);
  return {
    caller: {
      principal: token.principal,
      profile,
      actor: actorId(token.principal, profile),
      kind: "service",
      role: null,
      grants: token.can ?? [],
      keySince: token.createdAt,
      handle,
    },
    token,
  };
}

function entryMatches(entry: string, channel: string): boolean {
  if (entry === "*") return true;
  if (entry.endsWith("/")) {
    const base = entry.slice(0, -1);
    return channel === base || channel.startsWith(`${base}/`);
  }
  return entry === channel;
}

/** Does a granted permission give the wanted one? read is implied by react, label and manage. */
export function implies(granted: Perm, wanted: Perm): boolean {
  if (granted === wanted || granted === "manage") return true;
  return wanted === "read" && (granted === "react" || granted === "label");
}

/** Do these service grants allow this on this channel? A null channel means "every channel". */
export function grantsAllow(grants: GrantEntry[], channel: string | null, perm: Perm): boolean {
  return grants.some(
    (g) =>
      (channel === null ? g.channel === "*" : entryMatches(g.channel, channel)) &&
      g.can.some((p) => implies(p, perm)),
  );
}

/**
 * May the caller do this on this channel? A null channel means "on every channel". A channel
 * hidden by a private channel the caller is not in allows nothing, even for owners. The point
 * form of lib/access.ts readableSql: the channel's path must be loaded.
 */
export function can(caller: Caller, channel: string | null, perm: Perm): boolean {
  // The system caller (the board's own writes) may do everything, as readableSql says.
  if (caller.access?.system) return true;
  if (channel !== null && hidden(caller, channel)) return false;
  if (caller.kind === "person") {
    if (caller.role === "owner") return true;
    return perm !== "manage";
  }
  return grantsAllow(caller.grants, channel, perm);
}

/** Fails unless the caller may do this: channel_not_found when the channel is hidden, else forbidden. */
export function need(caller: Caller, channel: string, perm: Perm): void {
  if (!can(caller, channel, perm)) {
    if (hidden(caller, channel)) fail("channel_not_found", `No channel #${channel}.`);
    fail("forbidden", `You need ${perm} on ${isTaskScope(channel) ? "tasks" : channel}.`);
  }
}

/** Most agent profiles one principal may have (user:toan+claude, user:toan+codex, ...). */
export const PROFILES_PER_PRINCIPAL = 20;

/**
 * Records that an actor acted. Updates lastSeenAt at most once a minute. A new agent profile
 * may not take a person's handle as its name (every @name would then be ambiguous), and one
 * principal has at most PROFILES_PER_PRINCIPAL of them. Profiles that already exist stay.
 */
export async function touchActor(db: Writer, caller: Caller, now: number): Promise<void> {
  const existing = await db.maybe<{ id: string; lastSeenAt: number }>(
    sql`select id, last_seen_at from actors where actor = ${caller.actor}`,
  );
  if (existing) {
    if (now - existing.lastSeenAt > 60_000) {
      await db.patch("actors", existing.id, { lastSeenAt: now });
    }
    return;
  }
  if (caller.profile !== null) {
    const name = caller.profile.toLowerCase();
    const person = await db.maybe<Person>(sql`select * from people where handle = ${name}`);
    if (person) {
      fail(
        "conflict",
        `The profile name ${caller.profile} is a person's handle (@${person.handle}). Pick another profile name.`,
      );
    }
    const rows = await db.many<{ profile: string | null }>(
      sql`select profile from actors where principal = ${caller.principal}
          limit ${PROFILES_PER_PRINCIPAL + 2}`,
    );
    if (rows.filter((a) => a.profile !== null).length >= PROFILES_PER_PRINCIPAL) {
      fail(
        "too_large",
        `${caller.principal} already has ${PROFILES_PER_PRINCIPAL} agent profiles, the most allowed. Use one of them.`,
      );
    }
  }
  await db.insert("actors", {
    actor: caller.actor,
    principal: caller.principal,
    profile: caller.profile,
    handle: (caller.profile ?? caller.handle).toLowerCase(),
    kind: caller.profile ? "agent" : caller.kind,
    firstSeenAt: now,
    lastSeenAt: now,
  });
}
