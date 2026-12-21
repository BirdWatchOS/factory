// Shared setup for the tests (*.test.ts): each test gets its own Postgres in memory (PGlite) with
// the migrations applied, and the server functions run against it. Live updates are recorded,
// not published, and work queued with ctx.after waits for finishAfterWork(). Rate limits count
// exactly, in memory, on a clock the test moves (memoryLimiter). Files go to an S3 fake in memory
// (memoryFiles), on Date.now, so vi.setSystemTime moves its clock too.
import { PGlite } from "@electric-sql/pglite";
import type pg from "pg";
import { afterEach } from "vitest";

import { pgliteDatabase } from "../db/database";
import { migrate } from "../db/migrate";
import type { Board } from "../db/rows";
import { type Db, sql } from "../db/sql";
import {
  type ArgsOf,
  type FunctionDef,
  type Identity,
  type ResultOf,
  runAction,
  runMutation,
  runQuery,
} from "../functions";
import { type Bucket, LIMITS, type Limiter, type Limits } from "../lib/limiter";
import type { LiveHint } from "../realtime-channels";
import { setRuntime } from "../runtime";
import { type MemoryFiles, memoryFiles } from "./memoryFiles";

/** bigint columns are milliseconds and counts: plain numbers, as in production (db/database.ts). */
const parsers = { 20: (value: string) => Number(value) };

let template: Promise<PGlite> | undefined;

/** Each test's database, closed after the test so a file's memory stays flat. */
const finishers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const finish of finishers.splice(0)) await finish();
});

/** One migrated database per test file; each test starts from a copy of it. */
async function migratedTemplate(): Promise<PGlite> {
  template ??= (async () => {
    const db = new PGlite({ parsers });
    await migrate({
      exec: async (text) => {
        // A migration's counts (raise notice) are for the build log, not the test output.
        await db.exec(text, { onNotice: () => undefined });
      },
      rows: async (text) => (await db.query<Record<string, unknown>>(text)).rows,
    });
    return db;
  })();
  return await template;
}

/**
 * A pg pool stand-in over PGlite for Better Auth (src/auth.ts), which talks to Postgres through
 * Kysely's pg dialect: connect() and a client whose query() answers like pg's.
 */
function pglitePool(db: PGlite): pg.Pool {
  const client = {
    query: async (text: string, values?: unknown[]) => {
      const result = await db.query<Record<string, unknown>>(text, values as unknown[], {
        parsers,
      });
      const command = (/^\s*(\w+)/.exec(text)?.[1] ?? "").toUpperCase();
      return {
        rows: result.rows,
        rowCount: result.affectedRows ?? result.rows.length,
        command,
        fields: result.fields,
      };
    },
    release: () => undefined,
  };
  return {
    connect: async () => client,
    query: client.query,
    end: async () => undefined,
    on: () => undefined,
  } as unknown as pg.Pool;
}

export interface TestClient {
  query<F extends FunctionDef<"query">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
  mutation<F extends FunctionDef<"mutation">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
  action<F extends FunctionDef<"action">>(fn: F, args: ArgsOf<F>): Promise<ResultOf<F>>;
}

export interface Test extends TestClient {
  /** Runs fn in one write transaction: for fixtures and for checking rows. */
  run<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** The client signed in as this Better Auth user (subject). */
  withIdentity(identity: { subject: string; name?: string }): TestClient;
  /** Every live update published so far, one entry per write. */
  published: Array<{ channels: string[]; origin: string | null }>;
  /** Every light hint sent so far (runtime.publishHint), once the after-commit work ran. */
  hints: Array<{ channel: string; hint: LiveHint }>;
  /** Waits until the work queued with ctx.after (emails and the like) has finished. */
  finishAfterWork(): Promise<void>;
  /** The database itself. */
  pglite: PGlite;
  /** The rate limit counts. */
  limiter: MemoryLimiter;
  /** The file store (an S3 fake). With newTest({ files: null }) the runtime has none. */
  files: MemoryFiles;
}

export interface MemoryLimiter extends Limiter {
  /** Moves the limiter's clock forward. */
  advance(ms: number): void;
  /** How many times take was called for key in bucket so far, refused calls included. */
  taken(bucket: Bucket, key: string): number;
  /** Every key counted in a bucket. */
  keys(bucket: Bucket): string[];
  /** How much of key's limit in bucket the current window holds, after refunds. */
  used(bucket: Bucket, key: string): number;
}

/** Exact sliding windows of 60 seconds, in memory, on a clock of its own. */
export function memoryLimiter(overrides: Partial<Limits> = {}): MemoryLimiter {
  const limits: Limits = { ...LIMITS, ...overrides };
  let now = 0;
  const passed = new Map<string, number[]>();
  const counted = new Map<string, number>();
  const id = (bucket: Bucket, key: string) => `${bucket}\n${key}`;
  return {
    limits,
    take: async (bucket, key, cost = 1) => {
      const k = id(bucket, key);
      counted.set(k, (counted.get(k) ?? 0) + 1);
      const times = (passed.get(k) ?? []).filter((t) => t > now - 60_000);
      passed.set(k, times);
      const refusal = () => ({
        ok: false as const,
        retryAfter: Math.max(1, Math.ceil((times[0]! + 60_000 - now) / 1000)),
      });
      // As in @upstash/ratelimit: a key at its limit counts nothing more; a cost that does not
      // fit is counted, then refused.
      if (times.length >= limits[bucket]) return refusal();
      for (let i = 0; i < cost; i++) times.push(now);
      return times.length > limits[bucket] ? refusal() : { ok: true };
    },
    refund: async (bucket, key, cost) => {
      passed.get(id(bucket, key))?.splice(-cost, cost);
    },
    advance: (ms) => {
      now += ms;
    },
    taken: (bucket, key) => counted.get(id(bucket, key)) ?? 0,
    keys: (bucket) =>
      [...counted.keys()]
        .filter((k) => k.startsWith(`${bucket}\n`))
        .map((k) => k.slice(bucket.length + 1)),
    used: (bucket, key) =>
      (passed.get(id(bucket, key)) ?? []).filter((t) => t > now - 60_000).length,
  };
}

function clientFor(identity: Identity): TestClient {
  return {
    query: (fn, args) => runQuery(fn, args, { identity }),
    mutation: (fn, args) => runMutation(fn, args, { identity }),
    action: (fn, args) => runAction(fn, args, { identity }),
  };
}

/**
 * A fresh database for one test, with the runtime pointed at it. limits replaces some rate
 * limits, so a test can reach them with a few requests. files replaces the S3 fake; null leaves
 * the runtime without a file store, as a local run without the AWS settings.
 */
export async function newTest(
  options: { limits?: Partial<Limits>; files?: MemoryFiles | null } = {},
): Promise<Test> {
  const pglite = (await (await migratedTemplate()).clone()) as PGlite;
  const database = pgliteDatabase(pglite);
  const published: Test["published"] = [];
  const hints: Test["hints"] = [];
  const pending = new Set<Promise<unknown>>();
  const limiter = memoryLimiter(options.limits);
  const files = options.files ?? memoryFiles();
  finishers.push(async () => {
    while (pending.size > 0) await Promise.allSettled(pending);
    await pglite.close();
  });
  setRuntime({
    database,
    authPool: pglitePool(pglite),
    publish: async (channels, origin) => {
      published.push({ channels, origin });
    },
    publishHint: async (channel, hint) => {
      hints.push({ channel, hint });
    },
    waitUntil: (work) => {
      const tracked = work.finally(() => pending.delete(tracked));
      pending.add(tracked);
    },
    limiter,
    files: options.files === null ? null : files,
  });
  return {
    ...clientFor(null),
    run: (fn) => database.write(fn),
    withIdentity: (identity) => clientFor({ subject: identity.subject }),
    published,
    hints,
    finishAfterWork: async () => {
      while (pending.size > 0) await Promise.allSettled(pending);
    },
    pglite,
    limiter,
    files,
  };
}

/** Adds a board (the main board by default). */
export async function addBoard(t: Test, name = "main"): Promise<void> {
  await t.run(async (db) => {
    await db.insert("boards", {
      name,
      key: name.toLowerCase(),
      nextMessage: 1,
      nextSeq: 1,
      createdAt: Date.now(),
      createdBy: "user:seed",
    });
  });
}

/**
 * Adds a person who may sign in, and returns the test client signed in as them. They joined a
 * minute ago, so what is posted from now on is new to them.
 */
export async function addPerson(
  t: Test,
  handle: string,
  role: "owner" | "member" = "member",
  name = handle,
): Promise<TestClient> {
  const authUserId = `auth_${handle}`;
  await t.run(async (db) => {
    const now = Date.now();
    await db.insert("people", {
      authUserId,
      email: `${handle}@example.com`,
      name,
      handle,
      role,
      createdAt: now - 60_000,
      disabledAt: null,
      loadBoardId: null,
      avatarFile: null,
    });
    await db.insert("actors", {
      actor: `user:${handle}`,
      principal: `user:${handle}`,
      profile: null,
      handle,
      kind: "person",
      firstSeenAt: now,
      lastSeenAt: now,
    });
  });
  return t.withIdentity({ subject: authUserId, name });
}

/** A pre-redesign task fixture, inserted without using the create operation. */
export async function legacyTask(t: Test, principal: string, channel: string, text: string) {
  return await t.run(async (db) => {
    const board = await db.one<Board>(sql`select * from boards where key = 'main'`);
    const n = board.nextMessage;
    const now = Date.now();
    await db.patch("boards", board.id, { nextMessage: n + 1 });
    await db.insert("messages", {
      boardId: board.id,
      n,
      channel,
      re: null,
      replyTo: null,
      title: null,
      text,
      author: { actor: principal, principal, profile: null },
      labels: [],
      reactions: [],
      mentions: [],
      createdAt: now,
      editedAt: null,
      deleted: false,
      deletedBy: null,
      revision: 1,
      version: 1,
      replyCount: 0,
      lastReplyN: null,
      lastPostN: n,
      lastActivityAt: now,
      isTask: true,
      replyActors: null,
      clientKey: null,
    });
    await db.insert("tasks", {
      boardId: board.id,
      n,
      channel,
      status: "todo",
      priority: 0,
      owner: principal,
      createdBy: principal,
      assignee: null,
      needs: [],
      statusChangedAt: now,
      completedAt: null,
      canceledAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return { id: String(n) };
  });
}
