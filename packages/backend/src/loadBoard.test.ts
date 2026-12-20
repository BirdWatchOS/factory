// The load-test board's seed and remove (src/loadBoard.ts), at a small scale on PGlite.
import { expect, test } from "vitest";

import { api } from "./api";
import type { Board } from "./db/rows";
import { sql } from "./db/sql";
import { handleBoardApi } from "./http";
import {
  expectedCounts,
  LOAD_CREATED_BY,
  loadFacts,
  NEEDLE,
  NEEDLE_TOPIC,
  type Phase,
  removeLoadBoard,
  resetViewer,
  SEEDING_MARK,
  seedLoadBoard,
  viewerPlan,
  viewerPrivateCount,
} from "./loadBoard";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

const SCALE = 0.002;
const PRIVATE = 20;

const phaseOf =
  (t: Test): Phase =>
  (_name, work) =>
    t.run(work);

const count = (t: Test, query: ReturnType<typeof sql>) =>
  t.run(async (db) => (await db.one<{ count: number }>(query)).count);

/** A deployment with the main board, a real owner who posted there, and a viewer. */
async function deployment() {
  const t = await newTest();
  await addBoard(t);
  const ada = await addPerson(t, "ada", "owner");
  await addPerson(t, "viewer");
  await ada.mutation(api.board.post, { board: "main", channel: "general", text: "Hello main" });
  return t;
}

async function seeded() {
  const t = await deployment();
  const result = await seedLoadBoard(phaseOf(t), {
    scale: SCALE,
    privateChannels: PRIVATE,
    viewers: ["viewer@example.com"],
  });
  return { t, ...result };
}

test("the seed makes exactly the planned rows, all consistent", async () => {
  const { t, facts, sizes, tokens } = await seeded();
  const want = expectedCounts(sizes);
  const b = facts.boardId;
  const on = (table: string) =>
    count(t, sql`select count(*)::int as count from ${sql.ident(table)} where board_id = ${b}`);

  expect(await on("messages")).toBe(want.messages);
  expect(await on("tasks")).toBe(want.tasks);
  expect(await on("task_needs")).toBe(want.taskNeeds);
  expect(await on("events")).toBe(want.events);
  expect(await on("channels")).toBe(want.channels);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from channels where board_id = ${b} and visibility = 'private'`,
    ),
  ).toBe(want.privateChannels);
  expect(
    await count(t, sql`select count(*)::int as count from people where load_board_id = ${b}`),
  ).toBe(want.people);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from actors a join people p on 'user:' || p.handle = a.principal
          where p.load_board_id = ${b}`,
    ),
  ).toBe(want.actors);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from tokens where created_by = ${LOAD_CREATED_BY}`,
    ),
  ).toBe(want.tokens);
  expect(tokens).toHaveLength(want.tokens);
  expect(facts.messages).toBe(want.messages);

  // Every load-test person has a .invalid address, no password and the board's marker.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from people p
          where starts_with(p.auth_user_id, 'load-test-')
            and (p.load_board_id is distinct from ${b} or p.email not like '%@load.invalid'
              or p.role <> 'member')`,
    ),
  ).toBe(0);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from auth_account where starts_with(user_id, 'load-test-')`,
    ),
  ).toBe(0);

  // Every reply's root is a root in the same channel.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from messages r
          left join messages m on m.board_id = r.board_id and m.n = r.re
          where r.board_id = ${b} and r.re is not null
            and (m.id is null or m.re is not null or m.channel <> r.channel)`,
    ),
  ).toBe(0);

  // Root counters match their replies.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from messages root
          left join lateral (
            select count(*)::int as replies, max(n) as last_n, max(created_at) as last_at
            from messages where board_id = root.board_id and re = root.n) x on true
          where root.board_id = ${b} and root.re is null
            and (root.reply_count <> x.replies
              or root.last_reply_n is distinct from x.last_n
              or root.last_post_n <> coalesce(x.last_n, root.n)
              or root.last_activity_at <> coalesce(x.last_at, root.created_at)
              or (x.replies = 0) <> (root.reply_actors is null))`,
    ),
  ).toBe(0);
  // reply_actors: the newest distinct reply authors, newest first, at most 5.
  const roots = await t.run((db) =>
    db.many<{ n: number; replyActors: string[] | null }>(
      sql`select n, reply_actors from messages where board_id = ${b} and re is null and reply_count > 0`,
    ),
  );
  const replies = await t.run((db) =>
    db.many<{ re: number; actor: string }>(
      sql`select re, author ->> 'actor' as actor from messages
          where board_id = ${b} and re is not null order by n desc`,
    ),
  );
  for (const root of roots) {
    const newest = [...new Set(replies.filter((r) => r.re === root.n).map((r) => r.actor))];
    expect(root.replyActors).toEqual(newest.slice(0, 5));
  }

  // Channel counters match their rows.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from channels c
          where c.board_id = ${b} and (
            c.thread_count <> (select count(*) from messages m
              where m.board_id = c.board_id and m.channel = c.path and m.re is null)
            or c.member_count is distinct from (case when c.member_count is null then null else
              (select count(*)::int from channel_members cm
               where cm.board_id = c.board_id and cm.channel = c.path) end))`,
    ),
  ).toBe(0);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from channels
          where board_id = ${b} and member_count is not null and member_count < 1`,
    ),
  ).toBe(0);

  // Members of eng/secret are all members of eng.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from channel_members s
          where s.board_id = ${b} and s.channel = 'eng/secret' and not exists (
            select 1 from channel_members e
            where e.board_id = s.board_id and e.channel = 'eng' and e.principal = s.principal)`,
    ),
  ).toBe(0);

  // The board's counters are past every message and event.
  const board = await t.run((db) => db.one<Board>(sql`select * from boards where id = ${b}`));
  const maxima = await t.run((db) =>
    db.one<{ n: number; seq: number }>(
      sql`select (select max(n) from messages where board_id = ${b}) as n,
                 (select max(seq) from events where board_id = ${b}) as seq`,
    ),
  );
  expect(board.nextMessage).toBe(maxima.n + 1);
  expect(board.nextSeq).toBe(maxima.seq + 1);
  expect(board.createdBy).toBe(LOAD_CREATED_BY);
  // Each message has its message.posted event at seq = n, and a task root's version is the seq
  // of its newest event.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from messages m
          left join events e on e.board_id = m.board_id and e.seq = m.n and e.type = 'message.posted'
          where m.board_id = ${b} and e.id is null`,
    ),
  ).toBe(0);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from messages m
          where m.board_id = ${b} and m.is_task and m.version <> (
            select max(seq) from events e where e.board_id = m.board_id and e.subject = m.n)`,
    ),
  ).toBe(0);
});

test("the cap cases are planted where the checks expect them", async () => {
  const { t, facts, sizes, tokens } = await seeded();
  const b = facts.boardId;

  // The long thread has its replies; the viewer's mark leaves the last ones unread.
  expect(facts.longThread.replies).toBe(sizes.longReplies);
  const mark = await t.run((db) =>
    db.one<{ readThroughN: number }>(
      sql`select read_through_n from thread_reads
          where board_id = ${b} and principal = 'user:viewer' and root = ${facts.longThread.n}`,
    ),
  );
  expect(
    await count(
      t,
      sql`select count(*)::int as count from messages
          where board_id = ${b} and re = ${facts.longThread.n} and n > ${mark.readThroughN}`,
    ),
  ).toBe(sizes.longUnread);
  expect(facts.viewers).toEqual(["viewer"]);

  // The task many others need is ready and has exactly the planted dependents.
  expect(facts.manyNeed.dependents).toBe(sizes.waitingOnMany);
  const states = await t.run((db) =>
    db.many<{ state: string; count: number }>(
      sql`select state, count(*)::int as count from tasks where board_id = ${b} group by state`,
    ),
  );
  const byState = Object.fromEntries(states.map((r) => [r.state, r.count]));
  expect(byState).toEqual({
    completed: sizes.completed,
    canceled: sizes.canceled,
    failed: sizes.failed,
    blocked: sizes.blocked,
    waiting: sizes.waitingOnMany + sizes.waitingOther,
    ready: sizes.readyUntakable + sizes.readyRest + 2,
  });

  // Every other ready task is older than the takable one, and none is lt-0001's to take.
  expect(
    await count(
      t,
      sql`select count(*)::int as count from tasks
          where board_id = ${b} and state = 'ready' and n <> ${facts.takable.n}
            and (n > ${facts.takable.n} or assignee = ${facts.takable.actor}
              or (assignee is null and owner = 'user:lt-0001'))`,
    ),
  ).toBe(0);
  expect(
    await count(
      t,
      sql`select count(*)::int as count from tasks
          where board_id = ${b} and state = 'ready' and assignee is null
            and owner in (select 'user:lt-' || lpad(g::text, 4, '0') from generate_series(2, 50) g)`,
    ),
  ).toBeGreaterThanOrEqual(sizes.readyUntakable);

  // At this size claim-next sees every ready task, so lt-0001+ltbot-01 takes the one it may.
  const lt1 = tokens.find((x) => x.handle === "lt-0001")!;
  expect(lt1.profile).toBe("ltbot-01");
  const response = await handleBoardApi(
    new Request("https://factory.test/api/v1/boards/load/tasks/claim", {
      method: "POST",
      headers: {
        authorization: `Bearer ${lt1.token}`,
        "x-board-profile": "ltbot-01",
        "content-type": "application/json",
      },
      body: "{}",
    }),
  );
  expect(response.status).toBe(200);
  const claimed = (await response.json()) as { task: { id: string } | null };
  expect(claimed.task?.id).toBe(String(facts.takable.n));

  // The needle's strong hits sit only in channels neither lt-0001 nor the viewer is in, and the
  // readable hits in ci/build and area-02.
  expect(facts.needle.privateHits).toBe(sizes.needleChannels * 10);
  expect(facts.needle.readableHits).toBe(30);
  const hits = await t.run((db) =>
    db.many<{ channel: string; visibility: string | null; topic: string | null }>(
      sql`select m.channel, c.visibility, c.topic from messages m
          join channels c on c.board_id = m.board_id and c.path = m.channel
          where m.board_id = ${b} and m.text like ${`%${NEEDLE}%`}`,
    ),
  );
  expect(hits).toHaveLength(sizes.needleChannels * 10 + 30);
  for (const hit of hits) {
    if (hit.visibility === "private") expect(hit.topic).toBe(NEEDLE_TOPIC);
    else expect(["ci/build", "area-02"]).toContain(hit.channel);
  }
  expect(
    await count(
      t,
      sql`select count(*)::int as count from channel_members m
          join channels c on c.board_id = m.board_id and c.path = m.channel
          where m.board_id = ${b} and c.topic = ${NEEDLE_TOPIC}
            and (m.principal = 'user:viewer'
              or m.principal = any(${tokens.map((k) => `user:${k.handle}`)}::text[]))`,
    ),
  ).toBe(0);

  // The viewer is in one private channel in ten, all p-* channels that hold no needle, and has
  // mention threads.
  const joined = await t.run((db) =>
    db.many<{ channel: string }>(
      sql`select channel from channel_members where board_id = ${b} and principal = 'user:viewer'
          order by channel`,
    ),
  );
  expect(joined).toHaveLength(viewerPrivateCount(PRIVATE));
  expect(viewerPrivateCount(3_000)).toBe(300);
  for (const { channel } of joined) {
    expect(channel).toMatch(/^p-\d{4}$/);
    expect(Number(channel.slice(2))).toBeGreaterThan(sizes.needleChannels);
  }
  expect(
    await count(
      t,
      sql`select count(*)::int as count from mentions where board_id = ${b} and principal = 'user:viewer'`,
    ),
  ).toBe((await t.run((db) => viewerPlan(db, b))).viewerMentions);
});

test("the viewer command gives the same state again", async () => {
  const { t, facts } = await seeded();
  const b = facts.boardId;
  const state = async () =>
    await t.run(async (db) => ({
      members: await db.many(
        sql`select channel from channel_members where board_id = ${b} and principal = 'user:viewer' order by channel`,
      ),
      threads: await db.many(
        sql`select root, read_through_n from thread_reads where board_id = ${b} and principal = 'user:viewer'`,
      ),
      channels: await db.many(
        sql`select channel, read_through_n from channel_reads where board_id = ${b} and principal = 'user:viewer' order by channel`,
      ),
      mentions: await db.many(
        sql`select n from mentions where board_id = ${b} and principal = 'user:viewer' order by n`,
      ),
      texts: await db.one<{ count: number }>(
        sql`select count(*)::int as count from messages
            where board_id = ${b} and text like '%@[user:viewer]%'`,
      ),
    }));
  const before = await state();
  expect(await resetViewer(phaseOf(t), "viewer@example.com")).toEqual({ handle: "viewer" });
  expect(await state()).toEqual(before);
  expect(before.texts.count).toBe(before.mentions.length);
});

test("a second seed is refused unless it replaces the board", async () => {
  const { t, facts } = await seeded();
  await expect(
    seedLoadBoard(phaseOf(t), { scale: SCALE, privateChannels: PRIVATE }),
  ).rejects.toThrow(/exists/);
  const again = await seedLoadBoard(phaseOf(t), {
    scale: SCALE,
    privateChannels: PRIVATE,
    replace: true,
  });
  expect(again.facts.boardId).not.toBe(facts.boardId);
  expect(again.facts.viewers).toEqual([]);
  expect(await count(t, sql`select count(*)::int as count from boards where key = 'load'`)).toBe(1);
});

test("remove deletes the board and its people and leaves main as it was", async () => {
  const t = await deployment();
  const snapshot = async () =>
    await t.run(async (db) => ({
      people: await db.many(sql`select * from people order by handle`),
      actors: await db.many(sql`select * from actors order by actor`),
      boards: await db.many(sql`select * from boards order by key`),
      messages: await db.many(sql`select * from messages order by board_id, n`),
      events: await db.many(sql`select * from events order by board_id, seq`),
      channels: await db.many(sql`select * from channels order by board_id, path`),
      authUsers: await db.many(sql`select id from auth_user order by id`),
    }));
  const before = await snapshot();
  const { facts } = await seedLoadBoard(phaseOf(t), {
    scale: SCALE,
    privateChannels: PRIVATE,
    viewers: ["viewer@example.com"],
  });
  expect(await removeLoadBoard(phaseOf(t))).toEqual({ removed: true });
  expect(await snapshot()).toEqual(before);
  const b = facts.boardId;
  for (const table of [
    "messages",
    "events",
    "tasks",
    "task_needs",
    "channels",
    "channel_members",
    "mentions",
    "channel_reads",
    "thread_reads",
  ]) {
    expect(
      await count(
        t,
        sql`select count(*)::int as count from ${sql.ident(table)} where board_id = ${b}`,
      ),
    ).toBe(0);
  }
  expect(
    await count(
      t,
      sql`select count(*)::int as count from tokens where created_by = ${LOAD_CREATED_BY}`,
    ),
  ).toBe(0);
  expect(await t.run((db) => loadFacts(db))).toBeNull();
  expect(await removeLoadBoard(phaseOf(t))).toEqual({ removed: false });
});

test("posts made while the seed runs keep numbers apart from the seeded rows", async () => {
  const t = await deployment();
  const ada = t.withIdentity({ subject: "auth_ada" });
  const posted: number[] = [];
  // Someone posts in load/general before the channels exist and again between message chunks.
  const phase: Phase = async (name, work) => {
    const out = await t.run(work);
    if (name === "people" || name.startsWith("messages 1-")) {
      const { message } = await ada.mutation(api.board.post, {
        board: "load",
        channel: "general",
        text: `Posted during ${name}`,
      });
      posted.push(Number(message.id));
    }
    return out;
  };
  const { facts } = await seedLoadBoard(phase, { scale: SCALE, privateChannels: PRIVATE });
  expect(posted).toEqual([SEEDING_MARK, SEEDING_MARK + 1]);
  const board = await t.run(
    async (db) => await db.one<Board>(sql`select * from boards where id = ${facts.boardId}`),
  );
  expect(board.nextMessage).toBe(SEEDING_MARK + 2);
  const seededRows = await count(
    t,
    sql`select count(*)::int as count from messages
        where board_id = ${facts.boardId} and n < ${SEEDING_MARK}`,
  );
  expect(seededRows).toBeGreaterThan(0);
  // A post after the seed takes the next number, and remove still clears everything quickly.
  const after = await ada.mutation(api.board.post, {
    board: "load",
    channel: "general",
    text: "x",
  });
  expect(Number(after.message.id)).toBe(SEEDING_MARK + 2);
  expect(await removeLoadBoard(phaseOf(t))).toEqual({ removed: true });
  expect(await count(t, sql`select count(*)::int as count from boards where key = 'load'`)).toBe(0);
});

test("remove refuses a board named load that the seed did not make", async () => {
  const t = await deployment();
  await addBoard(t, "load");
  await expect(removeLoadBoard(phaseOf(t))).rejects.toThrow(/not made by the load-test seed/);
  expect(await count(t, sql`select count(*)::int as count from boards where key = 'load'`)).toBe(1);
  await expect(
    seedLoadBoard(phaseOf(t), { scale: SCALE, privateChannels: PRIVATE, replace: true }),
  ).rejects.toThrow(/not made by the load-test seed/);
});

test("the seed refuses a viewer who is not a person here, and taken handles", async () => {
  const t = await deployment();
  await expect(
    seedLoadBoard(phaseOf(t), {
      scale: SCALE,
      privateChannels: PRIVATE,
      viewers: ["x@example.com"],
    }),
  ).rejects.toThrow(/Viewer 1/);
  await addPerson(t, "lt-0007");
  await expect(
    seedLoadBoard(phaseOf(t), { scale: SCALE, privateChannels: PRIVATE }),
  ).rejects.toThrow(/lt-0007 already exists/);
  expect(await count(t, sql`select count(*)::int as count from boards where key = 'load'`)).toBe(0);
});

test("remove takes the board's files out of S3 first, and stops when it cannot", async () => {
  const t = await deployment();
  await t.run(async (db) => {
    const board = await db.insert("boards", {
      name: "load",
      key: "load",
      nextMessage: 1,
      nextSeq: 1,
      createdAt: Date.now(),
      createdBy: LOAD_CREATED_BY,
    });
    for (const id of ["att_aaaaaaaaaaaaaaaa", "att_bbbbbbbbbbbbbbbb"]) {
      await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, type,
          size, state, uploaded_by, principal, created_at, ready_at)
        values (${id}, ${board.id}::uuid, 'attachment', ${`attachment/${board.id}/${id}`}, 'a.txt',
          'text/plain', 'text/plain', 3, 'ready', 'user:lt-0001', 'user:lt-0001', 0, 0)`);
      t.files.objects.set(`attachment/${board.id}/${id}`, {
        bytes: new Uint8Array([1, 2, 3]),
        type: "text/plain",
        etag: '"x"',
      });
    }
  });
  await expect(removeLoadBoard(phaseOf(t), () => null)).rejects.toThrow("no file store");
  expect(await count(t, sql`select count(*)::int as count from boards where key = 'load'`)).toBe(1);
  expect(await removeLoadBoard(phaseOf(t))).toEqual({ removed: true });
  expect(t.files.objects.size).toBe(0);
  expect(t.files.removed).toHaveLength(6);
  expect(await count(t, sql`select count(*)::int as count from files`)).toBe(0);
});
