// Copies a Convex snapshot export (unzipped: one folder per table with documents.jsonl, Better
// Auth's tables under _components/betterAuth/) into Factory's Postgres tables. Used once per
// deployment when Factory moved off Convex (scripts/import-convex.ts).
//
// Better Auth rows keep their IDs, so people.auth_user_id and every session stay valid. Board
// IDs are new UUIDs, and the rows that point at a board follow them. Every other row gets a new
// ID: nothing else refers to Convex IDs.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Queryable } from "./sql";

type Doc = Record<string, unknown>;

/** The app's tables and Better Auth's, children before parents for the clear step. */
const TABLES = [
  "harness_sessions",
  "idempotency",
  "auth_limits",
  "invites",
  "thread_reads",
  "channel_reads",
  "mentions",
  "events",
  "task_needs",
  "tasks",
  "links",
  "messages",
  "channel_members",
  "channels",
  "boards",
  "actors",
  "tokens",
  "people",
  "auth_rate_limit",
  "auth_verification",
  "auth_account",
  "auth_session",
  "auth_user",
];

/**
 * One table's rows. A Convex export has a folder for every table, empty ones too, so a missing
 * file means the folder is not an export (or not all of one): the import stops before it
 * changes anything.
 */
async function readTable(dir: string, path: string): Promise<Doc[]> {
  let text: string;
  try {
    text = await readFile(join(dir, path, "documents.jsonl"), "utf8");
  } catch (error) {
    throw new Error(
      `${join(dir, path)} has no documents.jsonl: is ${dir} an unzipped Convex export?`,
      {
        cause: error,
      },
    );
  }
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Doc);
}

const orNull = (value: unknown) => (value === undefined ? null : value);
const date = (ms: unknown) => (typeof ms === "number" ? new Date(ms) : null);

function snake(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/** Inserts rows in batches with one multi-row insert each. Objects and arrays go in as jsonb. */
async function insertRows(db: Queryable, table: string, rows: Doc[]): Promise<void> {
  if (rows.length === 0) return;
  const keys = Object.keys(rows[0]!);
  const columns = keys.map(snake).join(", ");
  for (let start = 0; start < rows.length; start += 200) {
    const batch = rows.slice(start, start + 200);
    const values: unknown[] = [];
    const tuples = batch.map((row) => {
      const slots = keys.map((key) => {
        const value = row[key];
        values.push(
          value !== null && typeof value === "object" && !(value instanceof Date)
            ? JSON.stringify(value)
            : value,
        );
        return `$${values.length}`;
      });
      return `(${slots.join(", ")})`;
    });
    await db.query(`insert into ${table} (${columns}) values ${tuples.join(", ")}`, values);
  }
}

export interface ImportResult {
  counts: Record<string, number>;
}

/**
 * Imports the export in one transaction. With replace, every table is emptied first; without
 * it, the import refuses to run when the database already has people or boards.
 */
export async function importConvexExport(
  db: Queryable,
  dir: string,
  { replace = false }: { replace?: boolean } = {},
): Promise<ImportResult> {
  const read = (path: string) => readTable(dir, path);
  const [
    users,
    sessions,
    accounts,
    verifications,
    people,
    tokens,
    actors,
    boards,
    channels,
    channelMembers,
    messages,
    links,
    tasks,
    taskNeeds,
    events,
    mentions,
    channelReads,
    threadReads,
    invites,
    authLimits,
    idempotency,
    harnessSessions,
  ] = await Promise.all([
    read("_components/betterAuth/user"),
    read("_components/betterAuth/session"),
    read("_components/betterAuth/account"),
    read("_components/betterAuth/verification"),
    read("people"),
    read("tokens"),
    read("actors"),
    read("boards"),
    read("channels"),
    read("channelMembers"),
    read("messages"),
    read("links"),
    read("tasks"),
    read("taskNeeds"),
    read("events"),
    read("mentions"),
    read("channelReads"),
    read("threadReads"),
    read("invites"),
    read("authLimits"),
    read("idempotency"),
    read("harnessSessions"),
  ]);

  const boardIds = new Map<string, string>();
  for (const b of boards) boardIds.set(String(b._id), crypto.randomUUID());
  const boardId = (doc: Doc) => {
    const id = boardIds.get(String(doc.boardId));
    if (!id)
      throw new Error(`A row points at a board that is not in the export: ${String(doc.boardId)}`);
    return id;
  };
  const now = Date.now();

  const plan: Array<[string, Doc[]]> = [
    [
      "auth_user",
      users.map((u) => ({
        id: u._id,
        name: u.name,
        email: u.email,
        emailVerified: u.emailVerified ?? false,
        image: orNull(u.image),
        createdAt: date(u.createdAt),
        updatedAt: date(u.updatedAt),
      })),
    ],
    [
      "auth_session",
      sessions
        .filter((s) => typeof s.expiresAt === "number" && s.expiresAt > now)
        .map((s) => ({
          id: s._id,
          expiresAt: date(s.expiresAt),
          token: s.token,
          createdAt: date(s.createdAt),
          updatedAt: date(s.updatedAt),
          ipAddress: orNull(s.ipAddress),
          userAgent: orNull(s.userAgent),
          userId: s.userId,
        })),
    ],
    [
      "auth_account",
      accounts.map((a) => ({
        id: a._id,
        accountId: a.accountId,
        providerId: a.providerId,
        userId: a.userId,
        accessToken: orNull(a.accessToken),
        refreshToken: orNull(a.refreshToken),
        idToken: orNull(a.idToken),
        accessTokenExpiresAt: date(a.accessTokenExpiresAt),
        refreshTokenExpiresAt: date(a.refreshTokenExpiresAt),
        scope: orNull(a.scope),
        password: orNull(a.password),
        createdAt: date(a.createdAt),
        updatedAt: date(a.updatedAt),
      })),
    ],
    [
      "auth_verification",
      verifications
        .filter((v) => typeof v.expiresAt === "number" && v.expiresAt > now)
        .map((v) => ({
          id: v._id,
          identifier: v.identifier,
          value: v.value,
          expiresAt: date(v.expiresAt),
          createdAt: date(v.createdAt),
          updatedAt: date(v.updatedAt),
        })),
    ],
    [
      "people",
      people.map((p) => ({
        authUserId: p.authUserId,
        email: p.email,
        name: p.name,
        handle: p.handle,
        role: p.role,
        createdAt: p.createdAt,
        disabledAt: orNull(p.disabledAt),
      })),
    ],
    [
      "tokens",
      tokens.map((t) => ({
        kind: t.kind,
        name: t.name,
        principal: t.principal,
        hash: t.hash,
        hint: t.hint,
        can: orNull(t.can),
        createdBy: t.createdBy,
        createdAt: t.createdAt,
        lastUsedAt: orNull(t.lastUsedAt),
        revokedAt: orNull(t.revokedAt),
      })),
    ],
    [
      "actors",
      actors.map((a) => ({
        actor: a.actor,
        principal: a.principal,
        profile: orNull(a.profile),
        handle: a.handle,
        kind: a.kind,
        firstSeenAt: a.firstSeenAt,
        lastSeenAt: a.lastSeenAt,
      })),
    ],
    [
      "boards",
      boards.map((b) => ({
        id: boardIds.get(String(b._id)),
        name: b.name,
        key: b.key,
        nextMessage: b.nextMessage,
        nextSeq: b.nextSeq,
        createdAt: b.createdAt,
        createdBy: b.createdBy,
      })),
    ],
    [
      "channels",
      channels.map((c) => ({
        boardId: boardId(c),
        path: c.path,
        createdAt: c.createdAt,
        createdBy: c.createdBy,
        threadCount: c.threadCount,
        lastActivityAt: c.lastActivityAt,
        visibility: orNull(c.visibility),
        memberCount: orNull(c.memberCount),
        topic: orNull(c.topic),
        description: orNull(c.description),
        updatedAt: orNull(c.updatedAt),
      })),
    ],
    [
      "channel_members",
      channelMembers.map((m) => ({
        boardId: boardId(m),
        channel: m.channel,
        principal: m.principal,
        addedBy: m.addedBy,
        addedAt: m.addedAt,
      })),
    ],
    [
      "messages",
      messages.map((m) => ({
        boardId: boardId(m),
        n: m.n,
        channel: m.channel,
        re: orNull(m.re),
        replyTo: orNull(m.replyTo),
        title: orNull(m.title),
        text: m.text,
        author: m.author,
        labels: m.labels,
        reactions: m.reactions,
        mentions: m.mentions,
        createdAt: m.createdAt,
        editedAt: orNull(m.editedAt),
        deleted: m.deleted,
        deletedBy: orNull(m.deletedBy),
        revision: m.revision,
        version: m.version,
        replyCount: m.replyCount,
        lastReplyN: orNull(m.lastReplyN),
        lastPostN: m.lastPostN,
        lastActivityAt: m.lastActivityAt,
        isTask: m.isTask,
        replyActors: orNull(m.replyActors),
        clientKey: orNull(m.clientKey),
      })),
    ],
    ["links", links.map((l) => ({ boardId: boardId(l), a: l.a, b: l.b, by: l.by, at: l.at }))],
    [
      "tasks",
      tasks.map((t) => {
        // Convex kept the expiry job's ID on the claim; the claim sweep needs no job.
        const claim =
          t.claim && typeof t.claim === "object"
            ? Object.fromEntries(Object.entries(t.claim).filter(([key]) => key !== "job"))
            : null;
        return {
          boardId: boardId(t),
          n: t.n,
          channel: t.channel,
          state: t.state,
          owner: t.owner,
          createdBy: t.createdBy,
          assignee: orNull(t.assignee),
          assigneePrincipal: orNull(t.assigneePrincipal),
          needs: t.needs,
          epoch: t.epoch,
          claim,
          hold: orNull(t.hold),
          result: orNull(t.result),
          reason: orNull(t.reason),
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
        };
      }),
    ],
    ["task_needs", taskNeeds.map((n) => ({ boardId: boardId(n), task: n.task, need: n.need }))],
    [
      "events",
      events.map((e) => ({
        boardId: boardId(e),
        seq: e.seq,
        type: e.type,
        at: e.at,
        by: orNull(e.by),
        subject: orNull(e.subject),
        channel: orNull(e.channel),
        payload: e.payload ?? {},
        cause: orNull(e.cause),
      })),
    ],
    [
      "mentions",
      mentions.map((m) => ({
        boardId: boardId(m),
        n: m.n,
        root: m.root,
        actor: m.actor,
        principal: m.principal,
        by: m.by,
        at: m.at,
        channel: orNull(m.channel),
      })),
    ],
    [
      "channel_reads",
      channelReads.map((r) => ({
        boardId: boardId(r),
        principal: r.principal,
        channel: r.channel,
        readThroughN: r.readThroughN,
        updatedAt: r.updatedAt,
      })),
    ],
    [
      "thread_reads",
      threadReads.map((r) => ({
        boardId: boardId(r),
        principal: r.principal,
        root: r.root,
        readThroughN: r.readThroughN,
        updatedAt: r.updatedAt,
      })),
    ],
    [
      "invites",
      invites.map((i) => ({
        email: i.email,
        role: i.role,
        tokenHash: i.tokenHash,
        invitedBy: i.invitedBy,
        invitedByName: i.invitedByName,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        lastSentAt: i.lastSentAt,
        acceptedAt: orNull(i.acceptedAt),
        revokedAt: orNull(i.revokedAt),
      })),
    ],
    [
      "auth_limits",
      authLimits.map((l) => ({
        key: l.key,
        count: l.count,
        windowStart: l.windowStart,
        updatedAt: l.updatedAt,
      })),
    ],
    [
      "idempotency",
      idempotency.map((i) => ({
        boardId: boardId(i),
        actor: i.actor,
        key: i.key,
        requestHash: i.requestHash,
        response: i.response,
        createdAt: i.createdAt,
      })),
    ],
    [
      "harness_sessions",
      harnessSessions.map((s) => ({
        sessionId: s.sessionId,
        owner: s.owner,
        title: s.title,
        sandboxName: s.sandboxName,
        conversationId: s.conversationId,
        createdAt: s.createdAt,
        lastTurnAt: s.lastTurnAt,
      })),
    ],
  ];

  await db.query("begin");
  try {
    if (replace) {
      await db.query(`truncate ${TABLES.join(", ")}`);
    } else {
      const existing = await db.query(
        "select (select count(*) from people) + (select count(*) from boards) as n",
      );
      if (Number(existing.rows[0]?.n ?? 0) > 0) {
        throw new Error(
          "The database already has people or boards. Pass replace to empty it first.",
        );
      }
    }
    const counts: Record<string, number> = {};
    for (const [table, rows] of plan) {
      await insertRows(db, table, rows);
      counts[table] = rows.length;
    }
    await db.query("commit");
    return { counts };
  } catch (error) {
    await db.query("rollback").catch(() => undefined);
    throw error;
  }
}
