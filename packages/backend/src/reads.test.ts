// Reads the viewer subscribes to: a thread (pages of replies, your mark and unread counts), the sidebar's
// channel rows, the @ picker's list, and plain-text titles.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import { sql } from "./db/sql";
import { handleBoardApi } from "./http";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { plainText, titleOf } from "./lib/text";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

const DAY = 24 * 60 * 60 * 1000;
const board = "main";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Writes replies straight to the table, as many as a long agent thread would have. Reply i (from
 * 1) is message root + i, written by authorOf(i).
 */
async function addReplies(
  t: Test,
  root: number,
  count: number,
  authorOf: (i: number) => string = () => "user:toan",
  channel = "general",
) {
  await t.run(async (db) => {
    const b = await db.one<{ id: string }>(sql`select id from boards where key = ${board}`);
    const now = Date.now();
    for (let i = 1; i <= count; i++) {
      const actor = authorOf(i);
      const [principal, profile] = actor.split("+");
      await db.insert("messages", {
        boardId: b.id,
        n: root + i,
        channel,
        re: root,
        replyTo: null,
        title: null,
        text: `reply ${i}`,
        author: { actor, principal: principal!, profile: profile ?? null },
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
        lastPostN: root + i,
        lastActivityAt: now,
        isTask: false,
        replyActors: null,
        clientKey: null,
      });
    }
    await db.patch("boards", b.id, { nextMessage: root + count + 1 });
    const r = await db.one<{ id: string }>(
      sql`select id from messages where board_id = ${b.id} and n = ${root}`,
    );
    await db.patch("messages", r.id, {
      replyCount: count,
      lastReplyN: root + count,
      lastPostN: root + count,
    });
  });
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof BoardError) return (error.data as { code: string }).code;
    throw error;
  }
}

/** A thread in #general with `count` replies; reply i is message root + i. */
async function longThread(count: number, authorOf?: (i: number) => string) {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner");
  const ana = await addPerson(t, "ana");
  const { message } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "A busy thread",
  });
  const root = Number(message.id);
  await addReplies(t, root, count, authorOf);
  /** The ids of replies from..to (by their place in the thread, from 1). */
  const replies = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(root + from + i));
  return { t, toan, ana, root, id: String(root), replies };
}

const ids = (thread: { replies: Array<{ id: string }> } | null) =>
  thread?.replies.map((r) => r.id) ?? [];

test("a long thread reads 200 replies a page, newest first, and pages both ways", async () => {
  const { toan, root, id, replies } = await longThread(450);
  const read = (extra: Record<string, string | number> = {}) =>
    toan.query(api.board.thread, { board, id, ...extra });

  // No arguments: the newest 200, oldest first. truncated stays while older replies exist.
  const head = await read();
  expect(ids(head)).toEqual(replies(251, 450));
  expect(head?.older).toBe(String(root + 251));
  expect(head?.next).toBeNull();
  expect(head?.truncated).toBe(true);
  expect(head?.replyCount).toBe(450);

  // before: the page above, with no gap and no overlap, down to the first reply.
  const middle = await read({ before: head!.older! });
  expect(ids(middle)).toEqual(replies(51, 250));
  expect(middle?.older).toBe(String(root + 51));
  expect(middle?.next).toBe(String(root + 250));
  const first = await read({ before: middle!.older! });
  expect(ids(first)).toEqual(replies(1, 50));
  expect(first?.older).toBeNull();
  expect(first && "truncated" in first).toBe(false);
  expect(first?.next).toBe(String(root + 50));

  // after: from the root forward, to the newest reply.
  const start = await read({ after: id });
  expect(ids(start)).toEqual(replies(1, 200));
  expect(start?.older).toBeNull();
  expect(start?.next).toBe(String(root + 200));
  const on = await read({ after: start!.next! });
  expect(ids(on)).toEqual(replies(201, 400));
  const end = await read({ after: on!.next! });
  expect(ids(end)).toEqual(replies(401, 450));
  expect(end?.next).toBeNull();
  expect(end?.older).toBe(String(root + 401));

  // Past either end: an empty page that still points back.
  const past = await read({ after: String(root + 450) });
  expect(ids(past)).toEqual([]);
  expect(past?.next).toBeNull();
  expect(past?.older).toBe(String(root + 451));
  const below = await read({ before: String(root + 1) });
  expect(ids(below)).toEqual([]);
  expect(below?.older).toBeNull();
  expect(below?.next).toBe(id);
});

test("around centres a page on a message, and a reply's id alone reads around it", async () => {
  const { toan, root, id, replies } = await longThread(450);
  const read = (extra: Record<string, string | number>) =>
    toan.query(api.board.thread, { board, id, ...extra });

  // Near the start, the short side leaves its room to the other.
  const early = await read({ around: String(root + 10) });
  expect(ids(early)).toEqual(replies(1, 200));
  expect(early?.older).toBeNull();
  expect(early?.next).toBe(String(root + 200));

  const middle = await read({ around: String(root + 300) });
  expect(ids(middle)).toEqual(replies(200, 399));
  expect(middle?.older).toBe(String(root + 200));
  expect(middle?.next).toBe(String(root + 399));

  const late = await read({ around: String(root + 440) });
  expect(ids(late)).toEqual(replies(251, 450));
  expect(late?.next).toBeNull();

  // The root: the first page, as after=<root>.
  expect(await read({ around: id })).toEqual(await read({ after: id }));

  // A reply's id with no cursor: the page around that reply, in its root's thread.
  const byReply = await toan.query(api.board.thread, { board, id: String(root + 300) });
  expect(byReply?.root.id).toBe(id);
  expect(byReply).toEqual(middle);
  // With a cursor, the cursor wins.
  const paged = await toan.query(api.board.thread, {
    board,
    id: String(root + 300),
    before: String(root + 100),
  });
  expect(ids(paged)).toEqual(replies(1, 99));
});

test("thread paging: limit, and the arguments it refuses", async () => {
  const { toan, ana, id, root, replies } = await longThread(450);
  const read = (extra: Record<string, string | number>) =>
    toan.query(api.board.thread, { board, id, ...extra });
  expect(ids(await read({ limit: 20 }))).toEqual(replies(431, 450));
  expect(ids(await read({ limit: "20" }))).toEqual(replies(431, 450));
  expect(ids(await read({ limit: 500 }))).toHaveLength(200);
  expect(ids(await read({ around: String(root + 300), limit: 3 }))).toEqual(replies(299, 301));
  expect(await codeOf(read({ limit: 0 }))).toBe("invalid_request");
  expect(await codeOf(read({ before: String(root + 9), after: id }))).toBe("invalid_request");

  // around a message outside the thread.
  const { message: other } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "Another thread",
  });
  expect(await codeOf(read({ around: other.id }))).toBe("message_not_found");

  // A thread in a private channel reads as missing to a non-member, cursor or not.
  await toan.mutation(api.board.createChannel, { board, path: "vault", visibility: "private" });
  const { message: secret } = await toan.mutation(api.board.post, {
    board,
    channel: "vault",
    text: "Private",
  });
  const { message: inside } = await toan.mutation(api.board.post, {
    board,
    re: secret.id,
    text: "Inside",
  });
  expect(await ana.query(api.board.thread, { board, id: secret.id, after: secret.id })).toBeNull();
  expect(await ana.query(api.board.thread, { board, id: inside.id, around: inside.id })).toBeNull();

  // A reply posted between two page reads shows in the next page, never in an older one.
  const head = await read({ limit: 10 });
  const before = await read({ before: head!.older!, limit: 10 });
  const { message: fresh } = await toan.mutation(api.board.post, { board, re: id, text: "New" });
  expect(ids(await read({ before: head!.older!, limit: 10 }))).toEqual(ids(before));
  const after = await read({ after: head!.replies.at(-1)!.id });
  expect(ids(after)).toEqual([fresh.id]);
  expect(after?.next).toBeNull();
  expect(after?.replyCount).toBe(451);
});

test("thread pages carry your first unread reply and the unread counts around the page", async () => {
  // Reply 101 is yours, 102 your agent profile's, the rest Ana's.
  const { toan, ana, id, root, replies } = await longThread(450, (i) =>
    i === 101 ? "user:toan" : i === 102 ? "user:toan+claude" : "user:ana",
  );
  await toan.mutation(api.board.markThreadRead, { board, root: id, through: root + 100 });

  const head = await toan.query(api.board.thread, { board, id });
  expect(head?.readThrough).toBe(root + 100);
  // Your own reply is not unread; your agent's is.
  expect(head?.firstUnread).toBe(String(root + 102));
  expect(head?.unreadOlder).toBe(149);
  expect(head?.unreadNewer).toBe(0);

  const opened = await toan.query(api.board.thread, { board, id, around: head!.firstUnread! });
  expect(ids(opened)).toEqual(replies(2, 201));
  expect(opened?.unreadOlder).toBe(0);
  expect(opened?.unreadNewer).toBe(249);

  // Ana has no mark: nothing counts. So do agents acting for a person.
  const anas = await ana.query(api.board.thread, { board, id });
  expect(anas?.firstUnread).toBeNull();
  expect([anas?.unreadOlder, anas?.unreadNewer]).toEqual([0, 0]);
});

test("thread lists count new replies only in threads you marked unread", async () => {
  // Replies 1-2 are Ana's, 3 yours, 4 Ana's (deleted below).
  const { t, toan, ana, id, root } = await longThread(4, (i) =>
    i === 3 ? "user:toan" : "user:ana",
  );
  await t.run(async (db) => {
    await db.exec(sql`update messages set deleted = true where n = ${root + 4}`);
  });
  const card = async (who: typeof toan) =>
    (await who.query(api.board.threads, { board, channel: "general" })).threads.find(
      (thread) => thread.root.id === id,
    );

  // Ana never opened the thread: a card with no mark counts nothing.
  expect((await card(ana))?.newReplies).toBeUndefined();

  // Opening (reading) the thread is not Mark unread: replies after the mark count nothing.
  await toan.mutation(api.board.markThreadRead, { board, root: id, through: root + 1 });
  expect((await card(toan))?.newReplies).toBeUndefined();

  // Mark unread from reply 2: the card counts it and every live reply after it, yours too (you
  // marked it unread); 4 is deleted.
  await toan.mutation(api.board.markThreadRead, {
    board,
    root: id,
    through: root + 2,
    unread: true,
  });
  expect((await card(toan))?.newReplies).toBe(2);

  // Reading part of the way keeps the rest counted; reading past the last live reply clears it.
  await toan.mutation(api.board.markThreadRead, { board, root: id, through: root + 2 });
  expect((await card(toan))?.newReplies).toBe(1);
  await toan.mutation(api.board.markThreadRead, { board, root: id, through: root + 3 });
  expect((await card(toan))?.newReplies).toBeUndefined();

  // Replies that come later, in a thread no longer marked unread, are not counted on the card.
  await ana.mutation(api.board.post, { board, re: id, text: "Later" });
  expect((await card(toan))?.newReplies).toBeUndefined();

  // Mark unread at the mark it already has still marks it.
  await toan.mutation(api.board.markThreadRead, {
    board,
    root: id,
    through: root + 4,
    unread: true,
  });
  expect((await card(toan))?.newReplies).toBe(1);
});

test("GET threads/<id> passes the paging arguments through, and agents get no unread facts", async () => {
  const { t, toan, id, root, replies } = await longThread(450, () => "user:ana");
  await toan.mutation(api.board.markThreadRead, { board, root: id, through: root + 100 });
  const token = "fpt_thread-test";
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "test",
      principal: "user:toan",
      hash: sha256Hex(token),
      hint: "test",
      can: null,
      createdBy: "user:toan",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  const get = async (query: string, profile?: string) => {
    const response = await handleBoardApi(
      new Request(`https://factory.test/api/v1/boards/main/threads/${id}?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(profile ? { "x-board-profile": profile } : {}),
        },
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const plain = await get("");
  expect(plain.status).toBe(200);
  expect(ids(plain.body as never)).toEqual(replies(251, 450));
  expect(plain.body.truncated).toBe(true);
  expect(plain.body.firstUnread).toBe(String(root + 101));
  const page = await get(`before=${root + 251}&limit=50`);
  expect(ids(page.body as never)).toEqual(replies(201, 250));
  expect(ids((await get(`around=${root + 10}&limit=4`)).body as never)).toEqual(replies(8, 11));
  expect(ids((await get(`after=${root + 448}`)).body as never)).toEqual(replies(449, 450));
  expect((await get("limit=500")).body.replies).toHaveLength(200);
  const both = await get(`before=${root + 9}&around=${root + 9}`);
  expect(both.status).toBe(400);
  expect((both.body.error as { code: string }).code).toBe("invalid_request");
  expect((await get(`around=${root + 999}`)).status).toBe(404);
  // Parsing is no stricter than before paging: an empty cursor is absent, and a limit that is not
  // a whole number from 1 is ignored.
  for (const query of ["before=", "after=", "around=", "before=&limit=", "limit=abc", "limit=0"]) {
    const lenient = await get(query);
    expect(lenient.status, query).toBe(200);
    expect(ids(lenient.body as never), query).toEqual(replies(251, 450));
  }
  const agent = await get("", "claude");
  expect(agent.body.firstUnread).toBeNull();
  expect([agent.body.unreadOlder, agent.body.unreadNewer]).toEqual([0, 0]);
});

test("a task's chat pages like a thread, and a service key needs a grant on ~tasks", async () => {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner");
  const { task } = await toan.mutation(api.board.createTask, { board, title: "A busy task" });
  const root = Number(task.id);
  await addReplies(t, root, 250, undefined, "~tasks");
  const replies = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(root + from + i));
  const read = (extra: Record<string, string> = {}) =>
    toan.query(api.board.thread, { board, id: task.id, ...extra });

  const head = await read();
  expect(ids(head)).toEqual(replies(51, 250));
  expect(head?.older).toBe(String(root + 51));
  expect(head?.next).toBeNull();
  expect(head?.truncated).toBe(true);
  expect(head?.replyCount).toBe(250);
  const above = await read({ before: head!.older! });
  expect(ids(above)).toEqual(replies(1, 50));
  expect(above?.older).toBeNull();
  expect(above?.next).toBe(String(root + 50));
  const start = await read({ after: task.id });
  expect(ids(start)).toEqual(replies(1, 200));
  expect(ids(await read({ after: start!.next! }))).toEqual(replies(201, 250));

  const tokens = { without: "fsk_no_tasks", with: "fsk_tasks" };
  await t.run(async (db) => {
    for (const [name, token] of Object.entries(tokens)) {
      await db.insert("tokens", {
        kind: "service",
        name,
        principal: `service:${name}`,
        hash: sha256Hex(token),
        hint: "test",
        can: [{ channel: name === "with" ? "~tasks" : "general", can: ["read"] }],
        createdBy: "user:toan",
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      });
    }
  });
  const get = async (token: string, query: string) => {
    const response = await handleBoardApi(
      new Request(`https://factory.test/api/v1/boards/main/threads/${task.id}?${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  for (const query of ["", `before=${root + 51}`, `after=${root}`, `around=${root + 100}`]) {
    expect((await get(tokens.without, query)).status, query).toBe(404);
  }
  const granted = await get(tokens.with, `before=${root + 51}`);
  expect(granted.status).toBe(200);
  expect(ids(granted.body as never)).toEqual(replies(1, 50));
});

test("a thread returns your read mark, and no truncated flag when it is whole", async () => {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner");
  const ana = await addPerson(t, "ana");
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "Hello",
  });
  const { message: reply } = await toan.mutation(api.board.post, {
    board,
    re: root.id,
    text: "More",
  });
  let thread = await ana.query(api.board.thread, { board, id: reply.id });
  expect(thread?.readThrough).toBeNull();
  expect(thread && "truncated" in thread).toBe(false);
  expect(thread?.replies.map((r) => r.id)).toEqual([reply.id]);
  await ana.mutation(api.board.markThreadRead, { board, root: root.id, through: reply.id });
  thread = await ana.query(api.board.thread, { board, id: root.id });
  expect(thread?.readThrough).toBe(Number(reply.id));
});

test("sidebar channel rows carry no per-channel counters", async () => {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner");
  await toan.mutation(api.board.post, { board, channel: "general", text: "Hi" });
  await toan.mutation(api.board.post, { board, channel: "random", text: "Hi" });
  const sidebar = await toan.query(api.board.sidebar, { board });
  expect(sidebar.channels.map((c) => c.path)).toEqual(["general", "random"]);
  for (const row of sidebar.channels) {
    expect(Object.keys(row).sort()).toEqual([
      "kind",
      "lastRootN",
      "mentions",
      "openTo",
      "path",
      "readThroughN",
      "unread",
      "visibility",
    ]);
  }
});

test("mentionables: people by name, then agents, then services; no activity times", async () => {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan Nguyen");
  await addPerson(t, "zed", "member", "Zed");
  await addPerson(t, "amy", "member", "amy Lee");
  await addPerson(t, "gone", "member", "Gone Person");
  await toan.mutation(api.people.setDisabled, { handle: "gone", disabled: true });
  await t.run(async (db) => {
    const now = Date.now();
    // Someone who never acted has no actor row, and is still listed.
    await db.insert("people", {
      authUserId: "auth_quiet",
      email: "quiet@example.com",
      name: "Quiet",
      handle: "quiet",
      role: "member",
      createdAt: now,
      disabledAt: null,
      loadBoardId: null,
      avatarFile: null,
    });
    for (const [actor, principal, profile, handle, kind] of [
      ["user:toan+claude", "user:toan", "claude", "claude", "agent"],
      ["user:gone+codex", "user:gone", "codex", "codex", "agent"],
      ["service:ci", "service:ci", null, "ci", "service"],
      ["user:zed+aider", "user:zed", "aider", "aider", "agent"],
    ] as const) {
      await db.insert("actors", {
        actor,
        principal,
        profile,
        handle,
        kind,
        firstSeenAt: now,
        lastSeenAt: now + (kind === "service" ? 10 : 0),
      });
    }
  });
  const rows = await toan.query(api.board.mentionables, {});
  expect(rows.map((r) => [r.actor, r.name])).toEqual([
    ["user:amy", "amy Lee"],
    ["user:quiet", "Quiet"],
    ["user:toan", "Toan Nguyen"],
    ["user:zed", "Zed"],
    ["user:zed+aider", "aider via Zed"],
    ["user:toan+claude", "claude via Toan Nguyen"],
    ["service:ci", "ci"],
  ]);
  expect(rows.every((r) => !("lastSeenAt" in r))).toBe(true);
});

test("titles and excerpts are plain text, not Markdown", () => {
  expect(plainText("**bold**, *italic*, _em_, ~~gone~~ and `code`")).toBe(
    "bold, italic, em, gone and code",
  );
  expect(plainText("See [the docs](https://example.com/docs) and ![a chart](c.png).")).toBe(
    "See the docs and a chart.",
  );
  expect(plainText("\\*nix tools, 2 \\* 3")).toBe("*nix tools, 2 * 3");
  expect(plainText("@[user:toan] asked @[user:toan+claude] and @[service:ci]")).toBe(
    "@toan asked @claude and @ci",
  );
  expect(plainText("First paragraph.\n\n> A quote\n\n- one\n- two")).toBe(
    "First paragraph.\nA quote\none\ntwo",
  );
  expect(titleOf("\n\n## Deploy *today*\n\nDetails")).toBe("Deploy today");
  expect(titleOf("- [ ] check the **logs**\n- second")).toBe("[ ] check the logs");
  expect(titleOf("> **Note:** the build is red")).toBe("Note: the build is red");
  expect(titleOf("x".repeat(300))).toBe(`${"x".repeat(119)}…`);
  expect(titleOf("")).toBe("");
});
