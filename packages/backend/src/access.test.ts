// The access rule's two forms (lib/access.ts): the SQL condition every list uses and the loaded-path
// check point reads use give the same answers; nothing caps private channels; and hidden rows
// never use up a list's page.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import type { Board, Person } from "./db/rows";
import { type Db, sql, type SqlQuery } from "./db/sql";
import type { MutationCtx } from "./functions";
import { loadPaths, readableChannelsSql, readableSql, readRoot, systemAccess } from "./lib/access";
import { BoardWrite, lockBoard, readableNeeds } from "./lib/board";
import {
  can,
  type Caller,
  type GrantEntry,
  type Perm,
  personCaller,
  withAccess,
} from "./lib/caller";
import { leaveChannel, updateChannel } from "./lib/channels";
import { postMessage } from "./lib/content";
import { EVENT_SCAN, THREAD_WINDOW } from "./lib/reads";
import { searchMessages } from "./lib/search";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, legacyTask, newTest, type Test } from "./test/setup";

const board = "main";
const PERMS: Perm[] = ["read", "post", "react", "label", "manage"];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + 24 * 60 * 60 * 1000);
});
afterEach(() => {
  vi.useRealTimers();
});

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return (error.data as { code: string }).code;
    throw error;
  }
}

async function boardOf(db: Db): Promise<Board> {
  return await db.one<Board>(sql`select * from boards where key = 'main'`);
}

/** Adds a channel row. members makes a members-only channel; visibility "private" hides it. */
async function addChannel(
  t: Test,
  path: string,
  opts: { visibility?: "public" | "private"; members?: string[] } = {},
): Promise<void> {
  await t.run(async (db) => {
    const b = await boardOf(db);
    const members = opts.members;
    await db.insert("channels", {
      boardId: b.id,
      path,
      createdAt: Date.now(),
      createdBy: members?.[0] ?? "user:toan",
      threadCount: 0,
      lastActivityAt: Date.now(),
      visibility: members ? (opts.visibility ?? "public") : null,
      memberCount: members ? members.length : null,
      topic: null,
      description: null,
      updatedAt: null,
    });
    for (const principal of members ?? []) {
      await db.insert("channel_members", {
        boardId: b.id,
        channel: path,
        principal,
        addedBy: "user:toan",
        addedAt: Date.now(),
      });
    }
  });
}

/** Adds `count` private channels `<prefix>/0001`... in one statement, each with these members. */
async function addPrivateChannels(
  t: Test,
  prefix: string,
  count: number,
  members: string[],
): Promise<void> {
  await t.run(async (db) => {
    const b = await boardOf(db);
    const now = Date.now();
    await db.exec(
      sql`insert into channels (board_id, path, created_at, created_by, thread_count,
            last_activity_at, visibility, member_count)
          select ${b.id}::uuid, ${prefix}::text || '/' || lpad(g::text, 4, '0'), ${now}::bigint,
            'user:toan', 0, ${now}::bigint, 'private', ${members.length}::int
          from generate_series(1, ${count}::int) g`,
    );
    await db.exec(
      sql`insert into channel_members (board_id, channel, principal, added_by, added_at)
          select ${b.id}::uuid, ${prefix}::text || '/' || lpad(g::text, 4, '0'), p, 'user:toan',
            ${now}::bigint
          from generate_series(1, ${count}::int) g, unnest(${members}::text[]) as p`,
    );
  });
}

/**
 * Inserts `count` roots in a channel in one statement, each newer than the last and newer than
 * anything posted so far. Returns the first one's number.
 */
async function insertRoots(
  t: Test,
  channel: string,
  count: number,
  author = "user:bo",
  words = "hidden",
) {
  return await t.run(async (db) => {
    const b = await boardOf(db);
    const first = b.nextMessage;
    const at = Date.now();
    const by = sql.json({ actor: author, principal: author, profile: null });
    await db.exec(
      sql`insert into messages (board_id, n, channel, re, reply_to, title, text, author, labels,
            reactions, mentions, created_at, edited_at, deleted, deleted_by, revision, version,
            reply_count, last_reply_n, last_post_n, last_activity_at, is_task, reply_actors,
            client_key)
          select ${b.id}::uuid, ${first}::bigint + g - 1, ${channel}::text, null, null,
            ${words}::text || ' ' || g, ${words}::text || ' root ' || g, ${by}::jsonb,
            '[]'::jsonb, '[]'::jsonb,
            '[]'::jsonb, ${at}::bigint + g, null, false, null, 1, 1, 0, null,
            ${first}::bigint + g - 1, ${at}::bigint + g, false, null, null
          from generate_series(1, ${count}::int) g`,
    );
    await db.patch("boards", b.id, { nextMessage: first + count });
    return first;
  });
}

async function addToken(t: Test, principal: string, grants?: GrantEntry[]): Promise<string> {
  const service = principal.startsWith("service:");
  const token = (service ? "fsk_" : "fpt_") + principal.replace(/\W/g, "_");
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name: principal.slice(principal.indexOf(":") + 1),
      principal,
      hash: sha256Hex(token),
      hint: "test",
      can: service ? (grants ?? []) : null,
      createdBy: "user:toan",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

function person(handle: string, role: "owner" | "member" = "member", profile?: string): Caller {
  const principal = `user:${handle}`;
  return {
    principal,
    profile: profile ?? null,
    actor: profile ? `${principal}+${profile}` : principal,
    kind: "person",
    role,
    grants: [],
    handle,
  };
}

function service(name: string, grants: GrantEntry[]): Caller {
  const principal = `service:${name}`;
  return {
    principal,
    profile: null,
    actor: principal,
    kind: "service",
    role: null,
    grants,
    handle: name,
  };
}

const systemCaller: Caller = {
  principal: "board",
  profile: null,
  actor: "board",
  kind: "service",
  role: null,
  grants: [],
  handle: "board",
  access: systemAccess(),
};

/** A Db that records how many rows each many() returned. */
function counting(db: Db): { db: Db; calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    db: {
      ...db,
      many: async <T>(q: SqlQuery): Promise<T[]> => {
        const rows = await db.many<T>(q);
        calls.push(rows.length);
        return rows;
      },
    },
  };
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  const bo = await addPerson(t, "bo", "member", "Bo");
  return { t, toan, ana, bo };
}

/** A board with `general` (everyone) and `vault` (private: bo only). */
async function vaultBoard() {
  const x = await setup();
  await x.toan.mutation(api.board.createChannel, { board, path: "general" });
  await addChannel(x.t, "vault", { visibility: "private", members: ["user:bo"] });
  return x;
}

describe("the two forms agree", () => {
  // eng: private (ana, bo, service:ci). eng/db: public members-only (ana). eng/sec and
  // eng/sec/x: private (bo, plus cy and service:deep, who are not in eng). ops and eng_x:
  // everyone channels. Paths with no row: ops/sub, eng/norow, eng/db/x, eng/sec/x/deep, engine,
  // engyx/a and an eight-segment path.
  async function ruleBoard() {
    const x = await setup();
    await addChannel(x.t, "ops");
    await addChannel(x.t, "eng_x");
    await addChannel(x.t, "eng", {
      visibility: "private",
      members: ["user:ana", "user:bo", "service:ci"],
    });
    await addChannel(x.t, "eng/db", { members: ["user:ana"] });
    const inner = ["user:bo", "user:cy", "service:deep"];
    await addChannel(x.t, "eng/sec", { visibility: "private", members: inner });
    await addChannel(x.t, "eng/sec/x", { visibility: "private", members: inner });
    await legacyTask(x.t, "user:bo", "eng/sec", "a task in a private channel");
    return x;
  }

  const PATHS: Array<string | null> = [
    "ops",
    "ops/sub",
    "eng",
    "eng/db",
    "eng/db/x",
    "eng/sec",
    "eng/sec/x",
    "eng/sec/x/deep",
    "eng/norow",
    "eng_x",
    "engine",
    "engyx/a",
    "a/b/c/d/e/f/g/h",
    "~tasks",
    null,
  ];

  const CALLERS: Record<string, Caller> = {
    "a member of eng only": person("ana"),
    "a member of eng and eng/sec": person("bo"),
    "an owner in neither": person("toan", "owner"),
    "a member of eng/sec and eng/sec/x but not eng": person("cy"),
    "an agent profile of the first": person("ana", "member", "claude"),
    "a service with eng/ read, in eng": service("ci", [{ channel: "eng/", can: ["read"] }]),
    "a service with eng/ read, in eng/sec but not eng": service("deep", [
      { channel: "eng/", can: ["read"] },
    ]),
    "a service with * post": service("poster", [{ channel: "*", can: ["post"] }]),
    "a service with ~tasks label": service("tasker", [{ channel: "~tasks", can: ["label"] }]),
    "a service with exact and underscore grants": service("exact", [
      { channel: "eng/db", can: ["react"] },
      { channel: "eng_x/", can: ["manage"] },
      { channel: "ops", can: ["label"] },
    ]),
    "a service with no grants": service("none", []),
    "the system caller": systemCaller,
  };

  test("readableSql gives can()'s answer for every caller, path and permission", async () => {
    const { t } = await ruleBoard();
    const mismatches: string[] = [];
    const nullDenied: string[] = [];
    await t.run(async (db) => {
      const b = await boardOf(db);
      for (const [name, raw] of Object.entries(CALLERS)) {
        const caller = raw.access ? raw : await withAccess(db, b, raw);
        for (const perm of PERMS) {
          const rows = await db.many<{ path: string | null; ok: boolean }>(
            sql`select p.path, ${readableSql(caller, b.id, sql.raw("p.path"), perm)} as ok
                from unnest(${PATHS}::text[]) as p(path)`,
          );
          for (const row of rows) {
            // The NULL row is the one deliberate difference, checked on its own below.
            if (row.path === null) {
              if (!row.ok) nullDenied.push(`${name} ${perm}`);
              continue;
            }
            await loadPaths(db, caller.access!, [row.path]);
            const expected = can(caller, row.path, perm);
            if (row.ok !== expected) {
              mismatches.push(`${name} ${perm} ${row.path}: SQL ${row.ok}, can() ${expected}`);
            }
          }
        }
      }
    });
    expect(mismatches).toEqual([]);
    // A NULL column (an event with no channel) is board-wide: it passes for every caller.
    expect(nullDenied).toEqual([]);
  });

  test("a NULL column passes readableSql, where can(null) needs a grant on every channel", async () => {
    const { t } = await ruleBoard();
    await t.run(async (db) => {
      const b = await boardOf(db);
      const narrow = await withAccess(
        db,
        b,
        service("narrow", [{ channel: "ops/", can: ["read"] }]),
      );
      const row = await db.one<{ ok: boolean }>(
        sql`select ${readableSql(narrow, b.id, sql.raw("p.path"))} as ok
            from (select null::text as path) as p`,
      );
      expect(row.ok).toBe(true);
      expect(can(narrow, null, "read")).toBe(false);
    });
  });

  test("readableChannelsSql is the channels (and the task scope) can() allows", async () => {
    const { t } = await ruleBoard();
    await t.run(async (db) => {
      const b = await boardOf(db);
      const channels = (
        await db.many<{ path: string }>(sql`select path from channels where board_id = ${b.id}`)
      ).map((c) => c.path);
      for (const [name, raw] of Object.entries(CALLERS)) {
        const caller = raw.access ? raw : await withAccess(db, b, raw);
        await loadPaths(db, caller.access!, channels);
        for (const perm of PERMS) {
          const got = (
            await db.many<{ path: string }>(
              sql`select r.path from (${readableChannelsSql(caller, b.id, perm)}) as r(path)`,
            )
          )
            .map((r) => r.path)
            .sort();
          const expected = [...channels, "~tasks"].filter((p) => can(caller, p, perm)).sort();
          expect({ name, perm, paths: got }).toEqual({ name, perm, paths: expected });
        }
      }
    });
  });

  test("can() throws for a path that was not loaded, and never answers true", async () => {
    const { t } = await ruleBoard();
    await t.run(async (db) => {
      const b = await boardOf(db);
      const ana = await withAccess(db, b, person("ana"));
      expect(() => can(ana, "eng", "read")).toThrow("Channel access for #eng was not loaded");
      await loadPaths(db, ana.access, ["eng/db"]);
      expect(can(ana, "eng", "read")).toBe(true);
      expect(can(ana, "eng/db", "read")).toBe(true);
      expect(() => can(ana, "eng/sec", "read")).toThrow("was not loaded");
      // The task scope has no channels row, and the system caller loads nothing.
      expect(can(ana, "~tasks", "read")).toBe(true);
      expect(can(systemCaller, "eng/sec", "read")).toBe(true);
    });
  });

  test("readRoot loads the root's path and answers null when it is hidden", async () => {
    const { t } = await ruleBoard();
    const n = await insertRoots(t, "eng/sec", 1);
    await t.run(async (db) => {
      const b = await boardOf(db);
      expect(await readRoot(db, b, await withAccess(db, b, person("toan", "owner")), n)).toBeNull();
      const bo = await withAccess(db, b, person("bo"));
      expect((await readRoot(db, b, bo, n))?.n).toBe(n);
      expect(can(bo, "eng/sec", "post")).toBe(true);
      expect(await readRoot(db, b, bo, n + 1000)).toBeNull();
    });
  });

  test("loadPaths reads only the private channels on the path, in one query", async () => {
    const { t } = await setup();
    await addPrivateChannels(t, "bulk", 1_500, ["user:bo"]);
    const segments = ["a", "b", "c", "d", "e", "f", "g", "h"];
    for (let i = 1; i <= segments.length; i++) {
      await addChannel(t, segments.slice(0, i).join("/"), {
        visibility: "private",
        members: ["user:ana"],
      });
    }
    await t.run(async (db) => {
      const b = await boardOf(db);
      const ana = await withAccess(db, b, person("ana"));
      const counted = counting(db);
      await loadPaths(counted.db, ana.access, [segments.join("/")]);
      expect(counted.calls).toEqual([8]);
      await loadPaths(counted.db, ana.access, ["bulk/0007"]);
      expect(counted.calls).toEqual([8, 1]);
      // Loaded paths cost nothing.
      await loadPaths(counted.db, ana.access, ["a/b/c", "bulk/0007"]);
      expect(counted.calls).toHaveLength(2);
      expect(can(ana, segments.join("/"), "read")).toBe(true);
      expect(can(ana, "bulk/0007", "read")).toBe(false);
    });
  });
});

describe("no cap on private channels", () => {
  // 1,001 private channels (bo in all, ana in the first 10), then nested ones: ana and bo are
  // in priv/0001/inner, only bo in priv/0002/inner, and priv/0001/open is an everyone channel.
  async function crowdedBoard() {
    const x = await setup();
    await x.toan.mutation(api.board.createChannel, { board, path: "general" });
    await addPrivateChannels(x.t, "priv", 1_001, ["user:bo"]);
    await x.t.run(async (db) => {
      const b = await boardOf(db);
      await db.exec(
        sql`insert into channel_members (board_id, channel, principal, added_by, added_at)
            select ${b.id}::uuid, 'priv/' || lpad(g::text, 4, '0'), 'user:ana', 'user:toan', 0
            from generate_series(1, 10) g`,
      );
    });
    await addChannel(x.t, "priv/0001/inner", {
      visibility: "private",
      members: ["user:ana", "user:bo"],
    });
    await addChannel(x.t, "priv/0002/inner", { visibility: "private", members: ["user:bo"] });
    await addChannel(x.t, "priv/0001/open");
    return x;
  }

  test("every read and write works past 1,000 private channels", async () => {
    const { ana, bo } = await crowdedBoard();
    const sidebar = await ana.query(api.board.sidebar, { board });
    const paths = sidebar.channels.map((c) => c.path);
    expect(paths).toContain("priv/0001/inner");
    expect(paths).toContain("priv/0010");
    expect(paths).not.toContain("priv/0011");
    expect(paths).not.toContain("priv/0002/inner");
    expect(paths).toHaveLength(1 + 10 + 2);
    const openTo = Object.fromEntries(sidebar.channels.map((c) => [c.path, c.openTo]));
    expect(openTo["priv/0001/inner"]).toBe("priv/0001");
    expect(openTo["priv/0001/open"]).toBe("priv/0001");
    expect(openTo["priv/0001"]).toBeNull();

    const browse = await ana.query(api.board.browseChannels, { board });
    expect(browse.channels.map((c) => c.path)).toEqual(paths);
    expect(browse.channels.find((c) => c.path === "priv/0001/open")?.memberCount).toBe(2);

    const posted = await ana.mutation(api.board.post, {
      board,
      channel: "priv/0001/inner",
      text: "inside",
    });
    expect((await ana.query(api.board.threads, { board })).threads).toHaveLength(1);
    expect((await ana.query(api.board.thread, { board, id: posted.message.id }))?.root.text).toBe(
      "inside",
    );
    expect((await bo.query(api.board.channelInfo, { board, path: "priv/0001" }))?.subChannels).toBe(
      2,
    );
    expect(await ana.query(api.board.channelInfo, { board, path: "priv/0011" })).toBeNull();

    // Private channel number 1,002 and 1,003.
    await ana.mutation(api.board.createChannel, { board, path: "mine", visibility: "private" });
    await ana.mutation(api.board.createChannel, { board, path: "club", members: ["user:bo"] });
    const club = await ana.mutation(api.board.updateChannel, {
      board,
      path: "club",
      visibility: "private",
    });
    expect(club.membership.visibility).toBe("private");
    expect(await ana.query(api.board.channelInfo, { board, path: "mine" })).not.toBeNull();
  });
});

describe("hidden rows never use up a page", () => {
  test("a thread list skips 2,100 newer roots in a private channel", async () => {
    const { t, ana } = await vaultBoard();
    const posted = await ana.mutation(api.board.post, { board, channel: "general", text: "seen" });
    await insertRoots(t, "vault", 2_100);
    const viewer = await ana.query(api.board.threads, { board, limit: 20 });
    expect(viewer.threads.map((x) => x.root.id)).toEqual([posted.message.id]);
    const token = await addToken(t, "user:ana");
    const api1 = await t.query(boardApi.threads, { auth: { token, profile: null }, board });
    expect(api1.threads.map((x) => x.root.id)).toEqual([posted.message.id]);
    const posts = await ana.query(api.board.threads, { board, order: "posted", limit: 20 });
    expect(posts.threads.map((x) => x.root.id)).toEqual([posted.message.id]);
  });

  test("tasks in a private channel stay out of every task list for non-members", async () => {
    const { t, ana, bo } = await vaultBoard();
    const mine = await ana.mutation(api.board.createTask, { board, title: "public task" });
    const forAna = await legacyTask(t, "user:ana", "vault", "ana's hidden task");
    const forBo = await legacyTask(t, "user:bo", "vault", "bo's hidden task");
    await t.run(async (db) => {
      await db.exec(
        sql`update tasks set status = 'in_progress', assignee = owner
            where n = any(${[Number(forAna.id), Number(forBo.id)]}::bigint[])`,
      );
    });

    const anaTasks = await ana.query(api.board.tasks, { board, status: "all" });
    expect(anaTasks.tasks.map((x) => x.root.id)).toEqual([mine.task.id]);
    expect(anaTasks.counts.all).toBe(1);
    const anaSidebar = await ana.query(api.board.sidebar, { board });
    expect(anaSidebar.openTasks).toEqual({ assignedToMe: 0, active: 1 });
    const anaInbox = await ana.query(api.board.inbox, { board });
    expect(anaInbox.assigned).toEqual([]);

    const boTasks = await bo.query(api.board.tasks, { board, status: "all" });
    expect(boTasks.tasks.map((x) => x.root.id).sort()).toEqual(
      [mine.task.id, forAna.id, forBo.id].sort(),
    );
    expect(boTasks.counts.all).toBe(3);
    expect(boTasks.counts.in_progress).toBe(2);
    const boSidebar = await bo.query(api.board.sidebar, { board });
    expect(boSidebar.openTasks).toEqual({ assignedToMe: 1, active: 3 });
    const boInbox = await bo.query(api.board.inbox, { board });
    expect(boInbox.assigned.map((x) => x.root.id)).toEqual([forBo.id]);

    // A service key reaches tasks only with a grant on * or ~tasks.
    const narrow = await addToken(t, "service:narrow", [{ channel: "general/", can: ["read"] }]);
    const narrowTasks = await t.query(boardApi.tasks, {
      auth: { token: narrow, profile: null },
      board,
      status: "all",
    });
    expect(narrowTasks.tasks).toEqual([]);
    expect(narrowTasks.counts.all).toBe(0);
    const tasker = await addToken(t, "service:tasker", [{ channel: "~tasks", can: ["read"] }]);
    const taskerTasks = await t.query(boardApi.tasks, {
      auth: { token: tasker, profile: null },
      board,
      status: "all",
    });
    expect(taskerTasks.tasks.map((x) => x.root.id)).toEqual([mine.task.id]);
  });

  test("the event cursor moves past 30 hidden events", async () => {
    const { t, ana, bo } = await vaultBoard();
    const token = await addToken(t, "user:ana");
    const auth = { token, profile: null };
    const start = (await t.query(boardApi.events, { auth, board, limit: 200 })).cursor;
    for (let i = 0; i < 30; i++) {
      await bo.mutation(api.board.post, { board, channel: "vault", text: `hidden ${i}` });
    }
    await ana.mutation(api.board.post, { board, channel: "general", text: "one" });
    await ana.mutation(api.board.post, { board, channel: "general", text: "two" });
    const page = await t.query(boardApi.events, { auth, board, after: start, limit: 5 });
    expect(page.events.map((e) => e.channel)).toEqual(["general", "general"]);
    // A short page ends at the board's newest event: past all 32.
    const now = await ana.query(api.board.threads, { board });
    expect(page.cursor).toBe(now.cursor);
    const next = await t.query(boardApi.events, { auth, board, after: page.cursor, limit: 5 });
    expect(next.events).toEqual([]);
    expect(next.cursor).toBe(page.cursor);

    const activity = await ana.query(api.board.activity, { board, limit: 2 });
    expect(activity.rows.map((r) => r.event.channel)).toEqual(["general", "general"]);
    expect(activity.older).not.toBeNull();
  });

  test("a full page ending before hidden link events does not skip what follows", async () => {
    const { t, ana, bo } = await vaultBoard();
    const token = await addToken(t, "user:ana");
    const auth = { token, profile: null };
    const secret = await bo.mutation(api.board.post, { board, channel: "vault", text: "secret" });
    const start = (await t.query(boardApi.events, { auth, board, limit: 200 })).cursor;
    const roots = [];
    for (let i = 0; i < 5; i++) {
      roots.push(await ana.mutation(api.board.post, { board, channel: "general", text: `r${i}` }));
    }
    // Links from readable roots to a hidden one: events in general, with a hidden end.
    for (const root of roots.slice(0, 3)) {
      await bo.mutation(api.board.link, { board, from: root.message.id, to: secret.message.id });
    }
    const last = await ana.mutation(api.board.post, { board, channel: "general", text: "after" });
    const first = await t.query(boardApi.events, { auth, board, after: start, limit: 5 });
    expect(first.events.map((e) => e.subject)).toEqual(roots.map((r) => r.message.id));
    const second = await t.query(boardApi.events, { auth, board, after: first.cursor, limit: 5 });
    expect(second.events.map((e) => e.subject)).toEqual([last.message.id]);
    expect(second.events.some((e) => e.type === "link.added")).toBe(false);
    const activity = await ana.query(api.board.activity, { board, limit: 50 });
    expect(activity.rows.some((r) => r.event.type === "link.added")).toBe(false);
    // bo sees the links.
    const boActivity = await bo.query(api.board.activity, { board, limit: 50 });
    expect(boActivity.rows.filter((r) => r.event.type === "link.added")).toHaveLength(3);
  });

  test("paging activity and threads to the end skips and repeats nothing", async () => {
    const { ana, bo } = await vaultBoard();
    // Readable and hidden roots, interleaved, with replies that move them in activity order.
    const roots: string[] = [];
    for (let i = 0; i < 12; i++) {
      const open = await ana.mutation(api.board.post, { board, channel: "general", text: `o${i}` });
      roots.push(open.message.id);
      for (let j = 0; j < 2; j++) {
        await bo.mutation(api.board.post, { board, channel: "vault", text: `h${i}.${j}` });
      }
      if (i % 3 === 0) {
        await bo.mutation(api.board.post, { board, re: roots[0], text: "x" });
      }
    }

    const allEvents = (await ana.query(api.board.activity, { board, limit: 200 })).rows;
    expect(allEvents.some((r) => r.event.channel === "vault")).toBe(false);
    const seqs: number[] = [];
    let before: number | undefined;
    for (;;) {
      const page = await ana.query(api.board.activity, {
        board,
        limit: 3,
        ...(before === undefined ? {} : { before }),
      });
      seqs.push(...page.rows.map((r) => r.event.seq));
      if (page.older === null) break;
      before = page.older;
    }
    expect(seqs).toEqual(allEvents.map((r) => r.event.seq));

    for (const order of ["activity", "posted"] as const) {
      const all = (await ana.query(api.board.threads, { board, order, limit: 100 })).threads;
      expect(all.map((x) => x.root.id).sort()).toEqual([...roots].sort());
      const ids: string[] = [];
      let older: string | undefined;
      for (;;) {
        const page = await ana.query(api.board.threads, {
          board,
          order,
          limit: 5,
          ...(older === undefined ? {} : { before: older }),
        });
        ids.push(...page.threads.map((x) => x.root.id));
        if (page.older === null) break;
        older = page.older;
      }
      expect({ order, ids }).toEqual({ order, ids: all.map((x) => x.root.id) });
    }
  });

  test("a window full of hidden roots gives a short page that pages on", async () => {
    const { t, ana } = await vaultBoard();
    const posted = await ana.mutation(api.board.post, { board, channel: "general", text: "seen" });
    await insertRoots(t, "vault", THREAD_WINDOW + 10);
    for (const order of ["activity", "posted"] as const) {
      const first = await ana.query(api.board.threads, { board, order, limit: 20 });
      expect(first.threads).toEqual([]);
      expect(first.older).not.toBeNull();
      const next = await ana.query(api.board.threads, {
        board,
        order,
        limit: 20,
        before: first.older!,
      });
      expect(next.threads.map((x) => x.root.id)).toEqual([posted.message.id]);
      expect(next.older).toBeNull();
    }
  });

  test("a scan full of hidden events gives a short page that pages on", async () => {
    const { t, ana } = await vaultBoard();
    const token = await addToken(t, "user:ana");
    const auth = { token, profile: null };
    const start = (await t.query(boardApi.events, { auth, board, limit: 200 })).cursor;
    const posted = await ana.mutation(api.board.post, { board, channel: "general", text: "seen" });
    const seenSeq = (await ana.query(api.board.activity, { board, limit: 1 })).rows[0]!.event.seq;
    // More hidden events than one call checks, all newer than the readable one.
    await t.run(async (db) => {
      const b = await boardOf(db);
      await db.exec(
        sql`insert into events (board_id, seq, type, at, by, subject, channel, payload)
            select ${b.id}::uuid, ${b.nextSeq}::bigint + g - 1, 'message.posted', ${Date.now()}::bigint,
              null, null, 'vault', '{}'::jsonb
            from generate_series(1, ${EVENT_SCAN + 10}::int) g`,
      );
      await db.patch("boards", b.id, { nextSeq: b.nextSeq + EVENT_SCAN + 10 });
    });

    const first = await ana.query(api.board.activity, { board, limit: 5 });
    expect(first.rows).toEqual([]);
    expect(first.older).not.toBeNull();
    const next = await ana.query(api.board.activity, { board, limit: 5, before: first.older! });
    expect(next.rows.map((r) => r.event.seq)).toContain(seenSeq);
    expect(next.rows.find((r) => r.event.seq === seenSeq)?.event.subject).toBe(posted.message.id);

    // The feed from before the post: the post, on a short page that stops where its scan
    // stopped; then an empty page whose cursor is the board's newest event.
    const now = await ana.query(api.board.threads, { board, limit: 1 });
    const feed1 = await t.query(boardApi.events, { auth, board, after: start, limit: 50 });
    expect(feed1.events.map((e) => e.channel)).toContain("general");
    expect(feed1.cursor).not.toBe(now.cursor);
    const feed2 = await t.query(boardApi.events, { auth, board, after: feed1.cursor, limit: 50 });
    expect(feed2.events).toEqual([]);
    expect(feed2.cursor).toBe(now.cursor);
  });

  test("the inbox skips 250 newer mentions in a private channel", async () => {
    const { t, ana, bo } = await vaultBoard();
    const seen = await bo.mutation(api.board.post, { board, channel: "general", text: "@ana hi" });
    const legacySeen = await bo.mutation(api.board.post, {
      board,
      channel: "general",
      text: "old style",
    });
    const hiddenFirst = await insertRoots(t, "vault", 250);
    await t.run(async (db) => {
      const b = await boardOf(db);
      const at = Date.now();
      // 250 mention rows in vault, newer than the readable one; then two rows from before
      // mention rows kept their channel: one whose root is hidden, one whose root is readable.
      await db.exec(
        sql`insert into mentions (board_id, n, root, actor, principal, by, at, channel)
            select ${b.id}::uuid, ${hiddenFirst}::bigint + g - 1, ${hiddenFirst}::bigint + g - 1,
              'user:ana', 'user:ana', 'user:bo', ${at}::bigint + 10 + g, 'vault'
            from generate_series(1, 250) g`,
      );
      for (const [n, offset] of [
        [hiddenFirst, 1_000],
        [Number(legacySeen.message.id), 1],
      ] as const) {
        await db.insert("mentions", {
          boardId: b.id,
          n,
          root: n,
          actor: "user:ana",
          principal: "user:ana",
          by: "user:bo",
          at: at + offset,
          channel: null,
        });
      }
    });
    const inbox = await ana.query(api.board.inbox, { board });
    expect(inbox.mentions.map((m) => m.thread.root.id)).toEqual([
      legacySeen.message.id,
      seen.message.id,
    ]);
    expect(inbox.unreadCount).toBe(2);
    expect((await ana.query(api.board.sidebar, { board })).unreadMentions).toBe(2);
    await ana.mutation(api.board.markInboxRead, { board });
    expect((await ana.query(api.board.sidebar, { board })).unreadMentions).toBe(0);
    expect((await ana.query(api.board.inbox, { board })).unreadCount).toBe(0);
  });

  test("needs, dependents and links leave hidden tasks and threads out", async () => {
    const { t, ana, bo } = await vaultBoard();
    const target = await ana.mutation(api.board.createTask, { board, title: "the target" });
    const hiddenNeed = await legacyTask(t, "user:bo", "vault", "a hidden need");
    // 100 hidden dependents first, then a readable one.
    const hidden: Array<{ id: string }> = [];
    for (let i = 0; i < 100; i++) {
      hidden.push(await legacyTask(t, "user:bo", "vault", `hidden dependent ${i}`));
    }
    await t.run(async (db) => {
      const b = await boardOf(db);
      await db.exec(
        sql`insert into task_needs (board_id, task, need)
            select ${b.id}::uuid, d, ${Number(target.task.id)}::bigint
            from unnest(${hidden.map((h) => Number(h.id))}::bigint[]) as d`,
      );
    });
    const dependent = await ana.mutation(api.board.createTask, {
      board,
      title: "readable dependent",
      blockedBy: [target.task.id],
    });
    const thread = await ana.query(api.board.thread, { board, id: target.task.id });
    expect(thread?.dependents.map((d) => d.id)).toEqual([dependent.task.id]);
    expect(
      (await bo.query(api.board.thread, { board, id: target.task.id }))?.dependents,
    ).toHaveLength(100);

    // The target blocks 101 tasks; ana's count leaves the 100 hidden ones out.
    expect(
      (await ana.query(api.board.thread, { board, id: target.task.id }))?.root.task?.blocking,
    ).toBe(1);
    expect(
      (await bo.query(api.board.thread, { board, id: target.task.id }))?.root.task?.blocking,
    ).toBe(101);
    // bo gives a task a hidden blocker; ana's view leaves it out, in one query.
    const both = await bo.mutation(api.board.createTask, {
      board,
      title: "blocked by both",
      blockedBy: [target.task.id, hiddenNeed.id],
    });
    expect(
      (await ana.query(api.board.thread, { board, id: both.task.id }))?.root.task?.blockedBy,
    ).toEqual([{ id: target.task.id, status: "todo" }]);
    await t.run(async (db) => {
      const b = await boardOf(db);
      const caller = await withAccess(db, b, person("ana"));
      const counted = counting(db);
      const needs = [target.task.id, hiddenNeed.id, "999999", "abc"];
      expect(await readableNeeds(counted.db, b, caller, needs)).toEqual([target.task.id]);
      expect(counted.calls).toHaveLength(1);
    });

    // A link to a thread ana cannot read shows only as private.
    const open = await ana.mutation(api.board.post, { board, channel: "general", text: "open" });
    const secret = await bo.mutation(api.board.post, { board, channel: "vault", text: "secret" });
    await bo.mutation(api.board.link, { board, from: open.message.id, to: secret.message.id });
    const links = (await ana.query(api.board.thread, { board, id: open.message.id }))?.links;
    expect(links).toEqual([{ kind: "thread", private: true }]);
  });
});

describe("search", () => {
  test("hits the caller cannot read never show, and never crowd out readable ones", async () => {
    const { t, toan, ana } = await vaultBoard();
    const seen = await ana.mutation(api.board.post, {
      board,
      channel: "general",
      text: "a quasar",
    });
    await insertRoots(t, "vault", 60, "user:bo", "quasar quasar quasar");
    await insertRoots(t, "ci/build", 1, "user:bo", "quasar");
    await addChannel(t, "ci/build");
    for (const who of [ana, toan]) {
      const hits = await who.query(api.board.search, { board, q: "quasar", limit: 20 });
      expect(hits.map((h) => h.channel)).not.toContain("vault");
      expect(hits.map((h) => h.id)).toContain(seen.message.id);
    }
    await t.run(async (db) => {
      const b = await boardOf(db);
      const ci = await withAccess(db, b, service("ci", [{ channel: "ci/", can: ["read"] }]));
      const hits = await searchMessages(db, b, ci, { q: "quasar" });
      expect(hits.results.map((h) => h.channel)).toEqual(["ci/build"]);
      expect(await searchMessages(db, b, ci, { q: "quasar", channel: "vault" })).toEqual({
        results: [],
        next: null,
      });
    });
  });

  test("60 strong private hits never hide 250 readable ones, and next pages through them all", async () => {
    const { t, ana, toan } = await vaultBoard();
    await insertRoots(t, "vault", 60, "user:bo", "quasar quasar quasar quasar");
    // A public channel under a private one is hidden with it.
    await addChannel(t, "vault/open");
    await insertRoots(t, "vault/open", 5, "user:bo", "quasar quasar quasar quasar");
    const first = await insertRoots(t, "general", 250, "user:toan", "quasar");
    const readable = Array.from({ length: 250 }, (_, i) => String(first + i));
    for (const who of [ana, toan]) {
      const top = await who.query(api.board.search, { board, q: "quasar", limit: 50 });
      expect(top).toHaveLength(50);
      expect(top.every((h) => h.channel === "general")).toBe(true);
    }
    const seen: string[] = [];
    await t.run(async (db) => {
      const b = await boardOf(db);
      const caller = await withAccess(db, b, person("ana"));
      let next: string | undefined;
      for (let page = 0; page < 10; page++) {
        const found = await searchMessages(db, b, caller, {
          q: "quasar",
          limit: 50,
          ...(next ? { next } : {}),
        });
        seen.push(...found.results.map((h) => h.id));
        if (found.next === null) break;
        next = found.next;
      }
    });
    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
    expect(seen.toSorted()).toEqual(readable.toSorted());
  });

  test("a service key limited to ci/ finds nothing outside ci/, nor tasks without a grant", async () => {
    const { t, toan } = await vaultBoard();
    for (const path of ["ci", "ci/build", "cid", "ops"]) {
      await addChannel(t, path);
      await insertRoots(t, path, 2, "user:bo", "nebula");
    }
    await toan.mutation(api.board.createTask, { board, title: "A nebula task" });
    await t.run(async (db) => {
      const b = await boardOf(db);
      const search = async (grants: GrantEntry[], channel?: string) => {
        const caller = await withAccess(db, b, service("ci", grants));
        const found = await searchMessages(db, b, caller, {
          q: "nebula",
          limit: 50,
          ...(channel ? { channel } : {}),
        });
        return [...new Set(found.results.map((h) => h.channel ?? "~tasks"))].toSorted();
      };
      const ci: GrantEntry = { channel: "ci/", can: ["read"] };
      expect(await search([ci])).toEqual(["ci", "ci/build"]);
      expect(await search([ci], "ci/build")).toEqual(["ci/build"]);
      expect(await search([ci], "ci/")).toEqual(["ci", "ci/build"]);
      expect(await search([ci], "ops")).toEqual([]);
      expect(await search([ci, { channel: "~tasks", can: ["read"] }])).toEqual(
        ["~tasks", "ci", "ci/build"].toSorted(),
      );
      expect(await search([{ channel: "*", can: ["read"] }])).toEqual(
        ["~tasks", "ci", "ci/build", "cid", "ops"].toSorted(),
      );
    });
  });
});

describe("point reads", () => {
  test("hidden things answer not found, owners included", async () => {
    const { t, toan, bo } = await vaultBoard();
    const secret = await bo.mutation(api.board.post, { board, channel: "vault", text: "secret" });
    const open = await toan.mutation(api.board.post, { board, channel: "general", text: "open" });
    const task = await legacyTask(t, "user:bo", "vault", "hidden task");
    expect(await toan.query(api.board.thread, { board, id: secret.message.id })).toBeNull();
    expect(
      await codeOf(toan.mutation(api.board.updateTask, { board, id: task.id, status: "done" })),
    ).toBe("message_not_found");
    expect(
      await codeOf(toan.mutation(api.board.setBlockers, { board, id: task.id, add: ["1"] })),
    ).toBe("message_not_found");
    expect(
      await codeOf(
        toan.mutation(api.board.link, { board, from: open.message.id, to: secret.message.id }),
      ),
    ).toBe("message_not_found");
    expect(
      await codeOf(
        toan.mutation(api.board.markThreadRead, {
          board,
          root: secret.message.id,
          through: secret.message.id,
        }),
      ),
    ).toBe("message_not_found");
  });

  test("a replay of a post into a channel made private since answers not found", async () => {
    const { ana, bo } = await vaultBoard();
    await bo.mutation(api.board.createChannel, { board, path: "club", members: ["user:ana"] });
    const args = { board, channel: "club", text: "before", idempotencyKey: "k1" };
    await ana.mutation(api.board.post, args);
    // A public members-only channel: anyone may post. Then bo makes it private without ana.
    await bo.mutation(api.board.removeMember, { board, path: "club", member: "user:ana" });
    await bo.mutation(api.board.updateChannel, { board, path: "club", visibility: "private" });
    expect(await codeOf(ana.mutation(api.board.post, args))).toBe("message_not_found");
  });
});

describe("the access cache inside one write", () => {
  async function inWrite<T>(t: Test, handle: string, fn: (w: BoardWrite) => Promise<T>) {
    return await t.run(async (db) => {
      const b = await lockBoard(db, board);
      const who = await db.one<Person>(sql`select * from people where handle = ${handle}`);
      const ctx: MutationCtx = {
        db,
        identity: null,
        after: () => {},
        changed: () => {},
        request: null,
      };
      const w = new BoardWrite(ctx, b, await withAccess(db, b, personCaller(who, null)));
      const out = await fn(w);
      await w.commit();
      return out;
    });
  }

  test("a channel made private, then posted in, in the same write", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.board.createChannel, { board, path: "club", members: ["user:bo"] });
    const posted = await inWrite(t, "ana", async (w) => {
      await updateChannel(w, { path: "club", visibility: "private" });
      expect(w.caller.access!.prefixes.get("club")).toBe(true);
      return await postMessage(w, { channel: "club", text: "inside" });
    });
    expect(posted.message.channel).toBe("club");
  });

  test("after leaving, the same write treats the channel and those under it as hidden", async () => {
    const { t, ana, bo } = await setup();
    await ana.mutation(api.board.createChannel, {
      board,
      path: "club",
      visibility: "private",
      members: ["user:bo"],
    });
    await ana.mutation(api.board.createChannel, {
      board,
      path: "club/inner",
      visibility: "private",
      members: ["user:bo"],
    });
    const code = await inWrite(t, "ana", async (w) => {
      await w.see("club/inner");
      expect(can(w.caller, "club/inner", "read")).toBe(true);
      await leaveChannel(w, { path: "club" });
      expect(can(w.caller, "club", "read")).toBe(false);
      expect(can(w.caller, "club/inner", "read")).toBe(false);
      return await codeOf(postMessage(w, { channel: "club/inner", text: "no" }));
    });
    expect(code).toBe("channel_not_found");
    expect((await ana.query(api.board.sidebar, { board })).channels).toEqual([]);
    expect((await bo.query(api.board.sidebar, { board })).channels).toHaveLength(2);
  });

  test("a deleted task in a private channel still cancels its dependents' blockers", async () => {
    const { t, bo } = await vaultBoard();
    const task = await legacyTask(t, "user:bo", "vault", "in a hurry, in private");
    const dependent = await bo.mutation(api.board.createTask, {
      board,
      title: "after it",
      blockedBy: [task.id],
    });
    await bo.mutation(api.board.remove, { board, id: task.id });
    const thread = await bo.query(api.board.thread, { board, id: dependent.task.id });
    expect(thread?.root.task?.blockedBy).toEqual([]);
    const gone = await bo.query(api.board.thread, { board, id: task.id });
    expect(gone?.root.task?.status).toBe("canceled");
  });
});
