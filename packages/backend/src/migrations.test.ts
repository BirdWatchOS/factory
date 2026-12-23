// The task status conversion (migrations/0008_task_status.sql) on PGlite: a database at 0007 with
// tasks in every old state, claim and hold, then 0008 over it. Each guard is broken on purpose and
// rolls the whole migration back. The trigger keeps status right while the old build still writes
// state, and a task written with only the new columns reads back with their defaults. The task
// runs' migration (0011_task_runs.sql) is additive: old rows keep working. The old columns, the
// trigger and the last claim hashes go in 0012_drop_task_claims.sql, which keeps the assignee a
// person with a check.
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, test } from "vitest";

import { api } from "./api";
import { loadMigrations, migrate } from "./db/migrate";
import { sql } from "./db/sql";
import { addBoard, addPerson, newTest } from "./test/setup";

const parsers = { 20: (value: string) => Number(value) };
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const LIVE = 9_999_999_999_999;
const LAPSED = 1_000;
/** Board a's log: generic events up to GENERIC, then each case's own task events. */
const GENERIC = 49;
const NEXT_SEQ = 100;

interface OldTask {
  n: number;
  state: string | null;
  owner?: string;
  assignee?: string | null;
  assigneePrincipal?: string | null;
  claim?: unknown;
  hold?: unknown;
  needs?: number[];
  result?: string;
  reason?: string;
  /** Its task events in the old log, oldest first: [type, actor]. */
  log?: Array<[string, string | null]>;
  /** What 0008 makes of it. */
  status: string;
  to: string | null;
}

/** Every old case of the conversion (the build design, section 1.6), on board a. */
const CASES: OldTask[] = [
  { n: 1, state: "waiting", needs: [], status: "todo", to: null },
  {
    n: 2,
    state: "ready",
    assignee: "user:ana+claude",
    assigneePrincipal: "user:ana",
    status: "todo",
    to: "user:ana",
  },
  {
    n: 3,
    state: "claimed",
    claim: { actor: "user:bo+claude", principal: "user:bo", until: LIVE, epoch: 1 },
    status: "in_progress",
    to: "user:bo",
  },
  // A lapsed claim's holder is not used.
  {
    n: 4,
    state: "claimed",
    claim: { actor: "user:bo+claude", principal: "user:bo", until: LAPSED, epoch: 1 },
    status: "todo",
    to: null,
  },
  { n: 5, state: "claimed", claim: null, status: "todo", to: null },
  { n: 6, state: "claimed", claim: { principal: "user:bo" }, status: "todo", to: null },
  // A ready task with a claim left on it: only a claimed task's claim counts.
  {
    n: 7,
    state: "ready",
    claim: { principal: "user:bo", until: LIVE },
    status: "todo",
    to: null,
  },
  {
    n: 8,
    state: "blocked",
    hold: { kind: "awaiting_approval", by: "user:ana", reason: "Ship it?" },
    status: "in_review",
    to: "user:ana",
  },
  // Held by the claimant (an agent of another person): it was being worked on.
  {
    n: 9,
    state: "blocked",
    hold: { kind: "needs_input", by: "user:bo+claude", reason: "Which region?" },
    log: [
      ["task.claimed", "user:bo+claude"],
      ["task.blocked", "user:bo+claude"],
    ],
    status: "in_progress",
    to: "user:bo",
  },
  // Held by the owner, with no claim before it: parked.
  {
    n: 10,
    state: "blocked",
    hold: { kind: "needs_input", by: "user:ana", reason: "Later" },
    status: "todo",
    to: null,
  },
  {
    n: 11,
    state: "blocked",
    hold: { kind: "edited", by: "user:ana+claude" },
    status: "todo",
    to: null,
  },
  // A person's own claim and hold; and a kind no code writes, after a renewal.
  {
    n: 12,
    state: "blocked",
    hold: { kind: "question", by: "user:bo" },
    log: [
      ["task.claimed", "user:bo"],
      ["task.blocked", "user:bo"],
    ],
    status: "in_progress",
    to: "user:bo",
  },
  {
    n: 13,
    state: "blocked",
    hold: { kind: "mystery.kind", by: "user:cy+codex" },
    log: [
      ["task.claimed", "user:cy+codex"],
      ["task.renewed", "user:cy+codex"],
      ["task.blocked", "user:cy+codex"],
    ],
    status: "in_progress",
    to: "user:cy",
  },
  { n: 14, state: "blocked", hold: null, status: "todo", to: null },
  { n: 15, state: "blocked", hold: { kind: "needs_input" }, status: "todo", to: null },
  // Held by a service: worked on, but a service is never an assignee.
  {
    n: 16,
    state: "blocked",
    hold: { kind: "needs_input", by: "service:ci" },
    log: [
      ["task.claimed", "service:ci"],
      ["task.blocked", "service:ci"],
    ],
    status: "in_progress",
    to: null,
  },
  { n: 17, state: "completed", result: "PR 9", status: "done", to: null },
  { n: 18, state: "failed", reason: "The build broke.", status: "todo", to: null },
  { n: 19, state: "canceled", reason: "Not needed.", status: "canceled", to: null },
  {
    n: 20,
    state: "ready",
    assignee: "service:ci",
    assigneePrincipal: "service:ci",
    status: "todo",
    to: null,
  },
  {
    n: 21,
    state: "claimed",
    claim: { actor: "service:ci", principal: "service:ci", until: LIVE, epoch: 2 },
    status: "in_progress",
    to: null,
  },
  // Blockers in both directions: 22 is blocked by 1, and blocks 23.
  { n: 22, state: "waiting", needs: [1], status: "todo", to: null },
  { n: 23, state: "waiting", needs: [22], status: "todo", to: null },
  // A state no code writes, and no state at all (the check and not null dropped first).
  { n: 24, state: "someday", status: "todo", to: null },
  { n: 25, state: null, status: "todo", to: null },
  // The listed assignee wins over the hold's person.
  {
    n: 26,
    state: "blocked",
    hold: { kind: "awaiting_approval", by: "user:bo+claude" },
    assignee: "user:cy",
    assigneePrincipal: "user:cy",
    status: "in_review",
    to: "user:cy",
  },
  // Another person edited the brief of a claimed task: parked, and the editor is not assigned.
  {
    n: 27,
    state: "blocked",
    hold: { kind: "edited", by: "user:bo" },
    log: [
      ["task.claimed", "user:cy+claude"],
      ["task.blocked", "user:bo"],
    ],
    status: "todo",
    to: null,
  },
  // A board owner with manage held it after the claim was released: parked.
  {
    n: 28,
    state: "blocked",
    hold: { kind: "needs_input", by: "user:owner" },
    log: [
      ["task.claimed", "user:bo+claude"],
      ["task.released", "user:bo+claude"],
      ["task.blocked", "user:owner"],
    ],
    status: "todo",
    to: null,
  },
  // The owner's own agent claimed it and held it: it was being worked on.
  {
    n: 29,
    state: "blocked",
    hold: { kind: "needs_input", by: "user:ana+claude" },
    log: [
      ["task.claimed", "user:ana+claude"],
      ["task.blocked", "user:ana+claude"],
    ],
    status: "in_progress",
    to: "user:ana",
  },
  // The hold's author once claimed it, but the claim had expired: the owner's hold, parked.
  {
    n: 30,
    state: "blocked",
    owner: "user:cy",
    hold: { kind: "needs_input", by: "user:cy+claude" },
    log: [
      ["task.claimed", "user:cy+claude"],
      ["task.expired", null],
      ["task.blocked", "user:cy+claude"],
    ],
    status: "todo",
    to: null,
  },
  // Held by someone other than the live claimant: not the claimant's hold.
  {
    n: 31,
    state: "blocked",
    hold: { kind: "needs_input", by: "user:bo+claude" },
    log: [
      ["task.claimed", "user:cy+claude"],
      ["task.blocked", "user:bo+claude"],
    ],
    status: "todo",
    to: null,
  },
];

const OPEN = CASES.filter((c) => c.state !== "completed" && c.state !== "canceled");

const lit = (value: unknown) =>
  value === null || value === undefined
    ? "null"
    : `'${(typeof value === "string" ? value : JSON.stringify(value)).replaceAll("'", "''")}'`;

/** A database at 0007, and the migrations after it. */
async function oldDatabase() {
  const db = new PGlite({ parsers });
  const notices: string[] = [];
  const target = {
    exec: async (text: string) => {
      await db.exec(text, { onNotice: (notice) => notices.push(notice.message ?? "") });
    },
    rows: async (text: string) => (await db.query<Record<string, unknown>>(text)).rows,
  };
  const all = await loadMigrations();
  await migrate(
    target,
    all.filter((m) => m.name < "0008_"),
  );
  const upTo8 = all.filter((m) => m.name <= "0008_task_status.sql");
  return { db, target, notices, upTo8 };
}

async function seed(db: PGlite) {
  // Data no code writes: the state check and not null dropped, as drift would.
  await db.exec(`alter table tasks drop constraint tasks_state_check;
    alter table tasks alter column state drop not null;`);
  await db.exec(`insert into boards (id, name, key, next_message, next_seq, created_at, created_by)
    values ('${A}', 'a', 'a', 100, ${NEXT_SEQ}, 1, 'user:ana'),
           ('${B}', 'b', 'b', 1000, 1, 1, 'user:ana'),
           ('${C}', 'c', 'c', 1000, 1, 1, 'user:ana')`);
  const message = (board: string, n: number) =>
    `('${board}', ${n}, '~tasks', 'Task ${n}', 'brief', '{"actor":"user:ana","principal":"user:ana","profile":null}',
      '[]', '[]', '[]', 1, false, 1, 1, 0, ${n}, 1, true)`;
  const messageColumns = `(board_id, n, channel, title, text, author, labels, reactions, mentions,
    created_at, deleted, revision, version, reply_count, last_post_n, last_activity_at, is_task)`;
  await db.exec(
    `insert into messages ${messageColumns} values ${CASES.map((c) => message(A, c.n)).join(", ")}`,
  );
  for (const c of CASES) {
    await db.exec(`insert into tasks (board_id, n, channel, state, owner, created_by, assignee,
        assignee_principal, needs, epoch, claim, hold, result, reason, created_at, updated_at)
      values ('${A}', ${c.n}, '~tasks', ${lit(c.state)}, ${lit(c.owner ?? "user:ana")},
        'user:ana', ${lit(c.assignee)}, ${lit(c.assigneePrincipal)}, ${lit(c.needs ?? [])},
        1, ${lit(c.claim)}, ${lit(c.hold)}, ${lit(c.result)}, ${lit(c.reason)}, 1, ${1_000 + c.n})`);
    for (const need of c.needs ?? []) {
      await db.exec(
        `insert into task_needs (board_id, task, need) values ('${A}', ${c.n}, ${need})`,
      );
    }
  }
  // Board a's log: claim events with token hashes, and others.
  await db.exec(`insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
    select '${A}', g, case when g % 3 = 0 then 'task.claimed' else 'message.posted' end, g, null,
      1 + g % 26, '~tasks',
      case when g % 3 = 0 then '{"epoch":1,"tokenSha256":"abc","lease":900}'::jsonb else '{}'::jsonb end,
      null
    from generate_series(1, ${GENERIC}) g`);
  // Then each case's own task events, as the old build wrote them.
  let seq = GENERIC + 1;
  for (const c of CASES) {
    for (const [type, actor] of c.log ?? []) {
      const by = actor === null ? null : { actor, principal: actor.split("+")[0] };
      const payload =
        type === "task.claimed" ? { epoch: 1, actor, until: LIVE, tokenSha256: "abc" } : {};
      await db.exec(`insert into events (board_id, seq, type, at, by, subject, channel, payload)
        values ('${A}', ${seq}, '${type}', ${seq}, ${lit(by)}, ${c.n}, '~tasks', ${lit(payload)})`);
      seq += 1;
    }
  }
  if (seq > NEXT_SEQ) throw new Error("Board a's log runs past its next_seq.");
  await db.exec(`insert into idempotency (board_id, actor, key, request_hash, response, created_at)
    values ('${A}', 'user:ana', 'k1', 'h', '{"task":{"id":"1"},"claim":{"epoch":1}}', 1),
           ('${A}', 'user:ana', 'k2', 'h', '{"tasks":[]}', 1),
           ('${A}', 'user:ana', 'k3', 'h', '{"message":{"id":"2"}}', 1)`);
  // Boards b and c: hundreds of tasks in every state and thousands of events each.
  for (const board of [B, C]) {
    await db.exec(`insert into messages ${messageColumns}
      select '${board}', n, '~tasks', 'T', '', '{"actor":"user:ana","principal":"user:ana","profile":null}',
        '[]', '[]', '[]', 1, false, 1, 1, 0, n, 1, true
      from generate_series(1, 300) n`);
    await db.exec(`insert into tasks (board_id, n, channel, state, owner, created_by, assignee,
        assignee_principal, needs, epoch, claim, hold, created_at, updated_at)
      select '${board}', n, '~tasks',
        (array['waiting','ready','claimed','blocked','completed','failed','canceled'])[1 + n % 7],
        'user:ana', 'user:ana',
        case when n % 5 = 0 then 'user:bo+claude' end,
        case when n % 5 = 0 then 'user:bo' end,
        '[]', 1,
        case when n % 7 = 2 then jsonb_build_object('principal', 'user:bo',
          'until', case when n % 2 = 0 then ${LIVE} else ${LAPSED} end) end,
        case when n % 7 = 3 then jsonb_build_object('kind', 'needs_input', 'by', 'user:bo') end,
        1, n
      from generate_series(1, 300) n`);
    await db.exec(`insert into events (board_id, seq, type, at, by, subject, channel, payload, cause)
      select '${board}', g, 'message.posted', g, null, 1 + g % 300, '~tasks', '{}', null
      from generate_series(1, 2500) g`);
    await db.exec(`update boards set next_seq = 2501 where id = '${board}'`);
  }
}

async function counts(db: PGlite) {
  const one = async (text: string) => Number((await db.query<{ n: number }>(text)).rows[0]!.n);
  return {
    tasks: await one("select count(*)::int as n from tasks"),
    events: await one("select count(*)::int as n from events"),
    idempotency: await one("select count(*)::int as n from idempotency"),
    nextSeq: await one(`select next_seq as n from boards where id = '${A}'`),
    hashes: await one("select count(*)::int as n from events where payload ? 'tokenSha256'"),
    applied: await one("select count(*)::int as n from schema_migrations"),
  };
}

const statusColumn = async (db: PGlite) =>
  (
    await db.query(
      "select 1 from information_schema.columns where table_name = 'tasks' and column_name = 'status'",
    )
  ).rows.length > 0;

describe("0008_task_status.sql", () => {
  test("converts every old case, writes its history, and logs its counts", async () => {
    const { db, target, notices, upTo8 } = await oldDatabase();
    await seed(db);
    const before = await counts(db);
    expect(before.hashes).toBeGreaterThan(0);
    expect(await migrate(target, upTo8)).toEqual(["0008_task_status.sql"]);

    const rows = (
      await db.query<{
        n: number;
        status: string;
        assignee: string | null;
        priority: number;
        statusChangedAt: number;
        completedAt: number | null;
        canceledAt: number | null;
        needs: number[];
      }>(
        `select n, status, assignee, priority, status_changed_at as "statusChangedAt",
           completed_at as "completedAt", canceled_at as "canceledAt", needs
         from tasks where board_id = '${A}' order by n`,
      )
    ).rows;
    expect(rows.map((r) => ({ n: r.n, status: r.status, to: r.assignee }))).toEqual(
      CASES.map((c) => ({ n: c.n, status: c.status, to: c.to })),
    );
    for (const r of rows) {
      expect(r.priority).toBe(0);
      expect(r.statusChangedAt).toBe(1_000 + r.n);
      expect(r.completedAt).toBe(r.status === "done" ? 1_000 + r.n : null);
      expect(r.canceledAt).toBe(r.status === "canceled" ? 1_000 + r.n : null);
    }
    // Blockers are unchanged, both ways.
    expect(rows.find((r) => r.n === 22)?.needs).toEqual([1]);
    expect(rows.find((r) => r.n === 23)?.needs).toEqual([22]);
    expect((await db.query("select task, need from task_needs order by task")).rows).toEqual([
      { task: 22, need: 1 },
      { task: 23, need: 22 },
    ]);

    // One converted event per open task, numbered from next_seq in task order, saying what it was.
    const events = (
      await db.query<{
        seq: number;
        subject: number;
        by: unknown;
        payload: Record<string, unknown>;
      }>(
        `select seq, subject, by, payload from events
         where board_id = '${A}' and cause = 'converted' order by seq`,
      )
    ).rows;
    expect(events.map((e) => [e.seq, e.subject])).toEqual(OPEN.map((c, i) => [NEXT_SEQ + i, c.n]));
    const blocked = events.find((e) => e.subject === 9)!;
    expect(blocked.by).toBeNull();
    expect(blocked.payload).toEqual({
      from: null,
      to: "in_progress",
      was: {
        state: "blocked",
        hold: { kind: "needs_input", by: "user:bo+claude", reason: "Which region?" },
        reason: null,
        assignee: null,
      },
    });
    expect(events.find((e) => e.subject === 18)!.payload.was).toMatchObject({
      state: "failed",
      reason: "The build broke.",
    });
    const after = await counts(db);
    expect(after.nextSeq).toBe(NEXT_SEQ + OPEN.length);
    // Each open root's version is its converted event; finished roots keep theirs.
    const versions = (
      await db.query<{ n: number; version: number }>(
        `select n, version from messages where board_id = '${A}' order by n`,
      )
    ).rows;
    for (const v of versions) {
      const seq = events.find((e) => e.subject === v.n)?.seq;
      expect(v.version).toBe(seq ?? 1);
    }
    // Token hashes are gone from the log; stored answers stay (a replay answers the task now).
    expect(after.hashes).toBe(0);
    expect(
      (await db.query<{ key: string }>("select key from idempotency order by key")).rows,
    ).toEqual([{ key: "k1" }, { key: "k2" }, { key: "k3" }]);

    // Boards b and c: every task converted, one event per open task, next_seq above the log.
    for (const board of [B, C]) {
      const open = Number(
        (
          await db.query<{ n: number }>(
            `select count(*)::int as n from tasks where board_id = '${board}'
             and n % 7 not in (4, 6)`,
          )
        ).rows[0]!.n,
      );
      const converted = Number(
        (
          await db.query<{ n: number; max: number }>(
            `select count(*)::int as n from events where board_id = '${board}' and cause = 'converted'`,
          )
        ).rows[0]!.n,
      );
      expect(converted).toBe(open);
      const seqs = (
        await db.query<{ next: number; max: number }>(
          `select b.next_seq as next, (select max(seq) from events e where e.board_id = b.id) as max
           from boards b where b.id = '${board}'`,
        )
      ).rows[0]!;
      expect(seqs.next).toBe(seqs.max + 1);
      expect(seqs.next).toBe(2501 + open);
      const agents = await db.query(
        `select 1 from tasks where board_id = '${board}' and assignee like '%+%'`,
      );
      expect(agents.rows).toEqual([]);
    }

    // The build log: the cleanup, a line per old case, and the total.
    expect(notices).toContain(`0008: ${before.hashes} claim events cleaned`);
    expect(notices).toContain(
      "0008: state blocked claim - hold awaiting_approval -> in_review: 2 tasks",
    );
    expect(notices).toContain("0008: state (none) claim - hold - -> todo: 1 tasks");
    expect(notices).toContain("0008: state someday claim - hold - -> todo: 1 tasks");
    // Claims: on board a, 2 live and 3 lapsed (an old until, no claim, no until); on boards b
    // and c, 22 live and 21 lapsed each.
    expect(notices).toContain("0008: state claimed claim live hold - -> in_progress: 46 tasks");
    expect(notices).toContain("0008: state claimed claim lapsed hold - -> todo: 45 tasks");
    // Boards b and c each have 214 open tasks of 300 (completed and canceled are 86).
    const open = OPEN.length + 2 * 214;
    expect(notices).toContain(`0008: ${open} converted events for ${open} open tasks`);
    await db.close();
  }, 120_000);

  async function breaks(setUp: (db: PGlite) => Promise<void>, message: RegExp) {
    const { db, target, upTo8 } = await oldDatabase();
    await seed(db);
    await setUp(db);
    const before = await counts(db);
    const tasksBefore = (await db.query("select * from tasks order by board_id, n")).rows;
    await expect(migrate(target, upTo8)).rejects.toThrow(message);
    expect(await counts(db)).toEqual(before);
    expect(await statusColumn(db)).toBe(false);
    expect((await db.query("select * from tasks order by board_id, n")).rows).toEqual(tasksBefore);
    expect(
      (await db.query("select 1 from pg_proc where proname = 'tasks_status_from_state'")).rows,
    ).toEqual([]);
    await db.close();
  }

  test("rolls back when the converted events do not match the open tasks", async () => {
    await breaks(
      (db) =>
        db
          .exec(`insert into events (board_id, seq, type, at, subject, channel, payload, cause)
            values ('${B}', 9000, 'task.status_changed', 1, 1, '~tasks', '{}', 'converted');
            update boards set next_seq = 9001 where id = '${B}';`)
          .then(() => undefined),
      /converted events, expected/,
    );
  }, 120_000);

  test("rolls back when an assignee would not be a person", async () => {
    await breaks(
      (db) =>
        db
          .exec(`update tasks set assignee_principal = 'user:bo+claude'
            where board_id = '${A}' and n = 1`)
          .then(() => undefined),
      /a task assignee is not a person/,
    );
  }, 120_000);

  test("rolls back when a board's next_seq is not above its events", async () => {
    await breaks(
      (db) =>
        db
          .exec(`insert into boards (id, name, key, next_message, next_seq, created_at, created_by)
            values ('00000000-0000-4000-8000-00000000000d', 'd', 'd', 1, 3, 1, 'user:ana');
            insert into events (board_id, seq, type, at, payload)
            values ('00000000-0000-4000-8000-00000000000d', 7, 'message.posted', 1, '{}');`)
          .then(() => undefined),
      /next_seq is not above its events/,
    );
  }, 120_000);

  test("the trigger keeps status and assignee right while the old build writes state", async () => {
    const { db, target, upTo8 } = await oldDatabase();
    await seed(db);
    await migrate(target, upTo8);
    const task = async (n: number) =>
      (
        await db.query<{ status: string; assignee: string | null }>(
          `select status, assignee from tasks where board_id = '${A}' and n = ${n}`,
        )
      ).rows[0]!;
    const times = async (n: number) =>
      (
        await db.query<{
          updatedAt: number;
          statusChangedAt: number | null;
          completedAt: number | null;
          canceledAt: number | null;
        }>(
          `select updated_at as "updatedAt", status_changed_at as "statusChangedAt",
             completed_at as "completedAt", canceled_at as "canceledAt"
           from tasks where board_id = '${A}' and n = ${n}`,
        )
      ).rows[0]!;
    // The old build claims, completes, holds for approval and cancels, and each move sets the
    // times the new build sets.
    await db.exec(`update tasks set state = 'claimed', updated_at = 7001,
      claim = '{"actor":"user:bo+claude","principal":"user:bo","until":${LIVE}}'
      where board_id = '${A}' and n = 1`);
    expect(await task(1)).toEqual({ status: "in_progress", assignee: null });
    expect(await times(1)).toEqual({
      updatedAt: 7001,
      statusChangedAt: 7001,
      completedAt: null,
      canceledAt: null,
    });
    // The claimant's own hold keeps it In Progress.
    await db.exec(`update tasks set state = 'blocked', claim = null, updated_at = 7002,
      hold = '{"kind":"needs_input","by":"user:bo+claude"}' where board_id = '${A}' and n = 1`);
    expect((await task(1)).status).toBe("in_progress");
    expect((await times(1)).statusChangedAt).toBe(7001);
    await db.exec(`update tasks set state = 'completed', hold = null, updated_at = 7003
      where board_id = '${A}' and n = 1`);
    expect((await task(1)).status).toBe("done");
    expect(await times(1)).toEqual({
      updatedAt: 7003,
      statusChangedAt: 7003,
      completedAt: 7003,
      canceledAt: null,
    });
    await db.exec(`update tasks set state = 'blocked',
      hold = '{"kind":"awaiting_approval","by":"user:bo"}' where board_id = '${A}' and n = 2`);
    expect((await task(2)).status).toBe("in_review");
    // An owner's hold, a hold with no author and an edited brief park it.
    await db.exec(`update tasks set state = 'blocked', hold = '{"kind":"needs_input"}'
      where board_id = '${A}' and n = 18`);
    expect((await task(18)).status).toBe("todo");
    await db.exec(`update tasks set state = 'blocked', hold = '{"kind":"later","by":"user:ana"}'
      where board_id = '${A}' and n = 22`);
    expect((await task(22)).status).toBe("todo");
    await db.exec(`update tasks set state = 'claimed',
      claim = '{"actor":"user:cy+claude","principal":"user:cy","until":${LIVE}}'
      where board_id = '${A}' and n = 23`);
    await db.exec(`update tasks set state = 'blocked', claim = null,
      hold = '{"kind":"edited","by":"user:bo"}' where board_id = '${A}' and n = 23`);
    expect((await task(23)).status).toBe("todo");
    await db.exec(`update tasks set state = 'canceled', updated_at = 7004
      where board_id = '${A}' and n = 3`);
    expect((await task(3)).status).toBe("canceled");
    expect((await times(3)).canceledAt).toBe(7004);
    await db.exec(`update tasks set state = 'ready', updated_at = 7005
      where board_id = '${A}' and n = 3`);
    expect((await task(3)).status).toBe("todo");
    expect(await times(3)).toEqual({
      updatedAt: 7005,
      statusChangedAt: 7005,
      completedAt: null,
      canceledAt: null,
    });
    // The old build assigns to an agent profile, or to a service.
    await db.exec(`update tasks set assignee = 'user:cy+codex', assignee_principal = 'user:cy'
      where board_id = '${A}' and n = 4`);
    expect((await task(4)).assignee).toBe("user:cy");
    await db.exec(`update tasks set assignee = 'service:ci' where board_id = '${A}' and n = 4`);
    expect((await task(4)).assignee).toBeNull();
    // A write that leaves state alone keeps the new build's status.
    await db.exec(`update tasks set status = 'in_review' where board_id = '${A}' and n = 5`);
    await db.exec(`update tasks set updated_at = 5 where board_id = '${A}' and n = 5`);
    expect((await task(5)).status).toBe("in_review");
    // The old build inserts a task with its columns.
    await db.exec(`insert into tasks (board_id, n, channel, state, owner, created_by, assignee,
        assignee_principal, needs, epoch, claim, created_at, updated_at)
      values ('${A}', 90, '~tasks', 'claimed', 'user:ana', 'user:ana', 'user:ana+claude',
        'user:ana', '[]', 1, '{"principal":"user:ana","until":${LIVE}}', 1, 1)`);
    expect(await task(90)).toEqual({ status: "in_progress", assignee: "user:ana" });
    // The new build inserts with only the new columns: the old ones take their defaults.
    await db.exec(`insert into tasks (board_id, n, channel, status, priority, owner, created_by,
        needs, created_at, updated_at)
      values ('${A}', 91, '~tasks', 'backlog', 2, 'user:ana', 'user:ana', '[]', 1, 1)`);
    expect(
      (
        await db.query(
          `select state, epoch, status, priority, assignee from tasks
           where board_id = '${A}' and n = 91`,
        )
      ).rows,
    ).toEqual([{ state: null, epoch: 0, status: "backlog", priority: 2, assignee: null }]);
    await db.close();
  }, 120_000);

  test("migrating again changes nothing", async () => {
    const { db, target, upTo8 } = await oldDatabase();
    await seed(db);
    await migrate(target, upTo8);
    const before = await counts(db);
    expect(await migrate(target, upTo8)).toEqual([]);
    expect(await counts(db)).toEqual(before);
    await db.close();
  }, 120_000);
});

test("a task the new build creates reads back with its status, priority and history", async () => {
  const t = await newTest();
  await addBoard(t);
  const ana = await addPerson(t, "ana");
  const { task } = await ana.mutation(api.board.createTask, {
    board: "main",
    title: "Fresh",
    status: "backlog",
    priority: "high",
  });
  expect(task.task).toMatchObject({ status: "backlog", priority: "high", assignee: null });
  const row = await t.run((db) =>
    db.one<{ status: string; assignee: string | null }>(
      sql`select status, assignee from tasks where n = ${Number(task.id)}`,
    ),
  );
  expect(row).toEqual({ status: "backlog", assignee: null });
});

describe("0011_task_runs.sql", () => {
  /** A database migrated up to 0010, with a /chat session and a person token, then 0011. */
  async function at0010() {
    const db = new PGlite({ parsers });
    const target = {
      exec: async (text: string) => {
        await db.exec(text, { onNotice: () => undefined });
      },
      rows: async (text: string) => (await db.query<Record<string, unknown>>(text)).rows,
    };
    const all = await loadMigrations();
    const upTo = all.findIndex((m) => m.name.startsWith("0011_"));
    expect(upTo).toBeGreaterThan(0);
    await migrate(target, all.slice(0, upTo));
    // The constraint 0011 drops by name is the default one Postgres gave 0001's check.
    const named = await db.query<{ conname: string }>(
      `select conname from pg_constraint where conname = 'tokens_kind_check'`,
    );
    expect(named.rows).toHaveLength(1);
    await db.exec(`
      insert into harness_sessions (session_id, owner, title, sandbox_name, conversation_id,
        created_at, last_turn_at, continue_limit, host, harness, model_provider, auth_method)
      values ('${A}', 'user:ana', 'Old chat', 'factory-chat-${A}', '${A}', 1, 1, 3, 'sandbox',
        'claude-code', 'anthropic', 'api_key');
      insert into tokens (kind, name, principal, hash, hint, created_by, created_at)
      values ('person', 'laptop', 'user:ana', 'h1', 'abcd', 'user:ana', 1);
    `);
    await migrate(target, all.slice(upTo));
    return db;
  }

  test("is additive: old rows keep working and read their defaults", async () => {
    const db = await at0010();
    const session = await db.query<{ kind: string }>(`select kind from harness_sessions`);
    expect(session.rows).toEqual([{ kind: "chat" }]);
    const token = await db.query<{ board_id: string | null; expires_at: number | null }>(
      `select board_id, expires_at from tokens`,
    );
    expect(token.rows).toEqual([{ board_id: null, expires_at: null }]);
    const added = await db.query<{ table_name: string; column_name: string; is_nullable: string }>(
      `select table_name, column_name, is_nullable from information_schema.columns
       where (table_name = 'files' and column_name = 'run_id')
          or (table_name = 'task_runs' and column_name in ('turn_id', 'turn_started_at'))
       order by table_name, column_name`,
    );
    expect(added.rows).toEqual([
      { table_name: "files", column_name: "run_id", is_nullable: "YES" },
      { table_name: "task_runs", column_name: "turn_id", is_nullable: "YES" },
      { table_name: "task_runs", column_name: "turn_started_at", is_nullable: "YES" },
    ]);
    await db.close();
  });

  test("task tokens are allowed, and one open run per task", async () => {
    const db = await at0010();
    await db.exec(`
      insert into boards (id, name, key, next_message, next_seq, created_at, created_by)
      values ('${B}', 'main', 'main', 2, 1, 1, 'user:ana');
      insert into machines (machine_id, owner, name, machine_provider, instance, zone,
        created_by, created_at)
      values ('${A}', 'user:ana', 'Box', 'google-cloud', 'factory-${A}', 'us-central1-a',
        'user:ana', 1);
      insert into harness_sessions (session_id, owner, title, conversation_id, created_at,
        last_turn_at, continue_limit, host, machine_id, harness, model_provider, auth_method, kind)
      values ('${C}', 'user:ana', '#1 Task', '${C}', 1, 1, 1, 'machine', '${A}', 'claude-code',
        'anthropic', 'subscription', 'task');
    `);
    const run = (fields = "") =>
      db.exec(`
        insert into task_runs (board_id, task_n, session_id, sent_by, actor, host, model,
          auth_method, prompt, state${fields ? ", ended_at" : ""})
        values ('${B}', 1, '${C}', 'user:ana', 'user:ana+task-run', 'machine', 'default',
          'subscription', 'Work on #1.', 'starting'${fields})
      `);
    await run(", 5");
    await run();
    await expect(run()).rejects.toThrow(/task_runs_one_open/);
    const id = (await db.query<{ id: string }>(`select id from task_runs where ended_at is null`))
      .rows[0]!.id;
    await db.exec(`
      insert into tokens (kind, name, principal, hash, hint, created_by, created_at, board_id,
        task_n, run_id, expires_at)
      values ('task', 'Task run on #1', 'user:ana', 'h2', 'wxyz', 'user:ana', 1, '${B}', 1,
        '${id}', 99)
    `);
    await expect(
      db.exec(`
        insert into tokens (kind, name, principal, hash, hint, created_by, created_at)
        values ('robot', 'x', 'user:ana', 'h3', 'x', 'user:ana', 1)
      `),
    ).rejects.toThrow(/tokens_kind_check/);
    await expect(
      db.exec(`update harness_sessions set kind = 'other' where session_id = '${C}'`),
    ).rejects.toThrow();
    await db.close();
  });
});

describe("0012_drop_task_claims.sql", () => {
  test("drops the old columns and the trigger, cleans the claim hashes, and keeps assignees people", async () => {
    const db = new PGlite({ parsers });
    const notices: string[] = [];
    const target = {
      exec: async (text: string) => {
        await db.exec(text, { onNotice: (notice) => notices.push(notice.message ?? "") });
      },
      rows: async (text: string) => (await db.query<Record<string, unknown>>(text)).rows,
    };
    const all = await loadMigrations();
    await migrate(
      target,
      all.filter((m) => m.name < "0012_"),
    );
    await db.exec(`insert into boards (id, name, key, next_message, next_seq, created_at, created_by)
      values ('${A}', 'a', 'a', 10, 10, 1, 'user:ana')`);
    await db.exec(`insert into messages (board_id, n, channel, title, text, author, labels,
        reactions, mentions, created_at, deleted, revision, version, reply_count, last_post_n,
        last_activity_at, is_task)
      values ('${A}', 1, '~tasks', 'Task 1', 'brief',
        '{"actor":"user:ana","principal":"user:ana","profile":null}', '[]', '[]', '[]', 1, false,
        1, 1, 0, 1, 1, true)`);
    // The older build, still serving during the deploy, claims the task: the trigger makes it In
    // Progress and its assignee the person behind the agent.
    await db.exec(`insert into tasks (board_id, n, channel, state, owner, created_by, assignee,
        needs, claim, created_at, updated_at)
      values ('${A}', 1, '~tasks', 'claimed', 'user:ana', 'user:ana', 'user:bo+claude', '[]',
        '{"principal":"user:bo","until":${LIVE}}', 1, 2)`);
    await db.exec(`insert into events (board_id, seq, type, at, by, subject, channel, payload)
      values ('${A}', 1, 'task.claimed', 1, null, 1, '~tasks', '{"epoch":1,"tokenSha256":"abc"}'),
             ('${A}', 2, 'task.claimed', 2, null, 1, '~tasks', '{"epoch":2,"tokenSha256":"def"}'),
             ('${A}', 3, 'message.posted', 3, null, 1, '~tasks', '{"tokenSha256":"kept"}')`);

    expect(await migrate(target, all)).toContain("0012_drop_task_claims.sql");
    expect(notices).toContain("0012: 2 claim events cleaned");

    const columns = (
      await target.rows(
        `select column_name from information_schema.columns where table_name = 'tasks'`,
      )
    ).map((row) => row.column_name);
    for (const old of [
      "state",
      "epoch",
      "claim",
      "hold",
      "result",
      "reason",
      "assignee_principal",
    ]) {
      expect(columns).not.toContain(old);
    }
    expect(columns).toContain("status");
    expect(
      await target.rows(`select 1 from pg_trigger where tgname = 'tasks_status_from_state'`),
    ).toEqual([]);
    expect(
      await target.rows(`select 1 from pg_proc where proname = 'tasks_status_from_state'`),
    ).toEqual([]);

    expect(await target.rows(`select status, assignee from tasks`)).toEqual([
      { status: "in_progress", assignee: "user:bo" },
    ]);
    expect(
      (await target.rows(`select payload from events order by seq`)).map((row) => row.payload),
    ).toEqual([{ epoch: 1 }, { epoch: 2 }, { tokenSha256: "kept" }]);

    // The check keeps the assignee a person, as every write since 0008 does.
    for (const bad of ["user:bo+claude", "service:ci"]) {
      await expect(db.exec(`update tasks set assignee = '${bad}'`)).rejects.toThrow(
        /tasks_assignee_person/,
      );
    }
    await db.exec(`update tasks set assignee = 'user:ana'`);
    await db.exec(`update tasks set assignee = null`);
    // A task written with only the new columns still works.
    await db.exec(`update tasks set status = 'done', completed_at = 3, updated_at = 3`);
    expect(await target.rows(`select status from tasks`)).toEqual([{ status: "done" }]);
    await db.close();
  });
});
