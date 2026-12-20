// Reads the viewer subscribes to: a thread (newest replies, your mark), the sidebar's
// channel rows, the @ picker's list, and plain-text titles.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import { sql } from "./db/sql";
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

/** Writes replies straight to the table, as many as a long agent thread would have. */
async function addReplies(t: Test, root: number, count: number) {
  await t.run(async (db) => {
    const b = await db.one<{ id: string }>(sql`select id from boards where key = ${board}`);
    const now = Date.now();
    for (let i = 1; i <= count; i++) {
      await db.insert("messages", {
        boardId: b.id,
        n: root + i,
        channel: "general",
        re: root,
        replyTo: null,
        title: null,
        text: `reply ${i}`,
        author: { actor: "user:toan", principal: "user:toan", profile: null },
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

test("a thread past 1,000 replies returns the newest ones, oldest first, and says so", async () => {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner");
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "A busy thread",
  });
  const rootN = Number(root.id);
  await addReplies(t, rootN, 1001);

  let thread = await toan.query(api.board.thread, { board, id: root.id });
  expect(thread?.replies).toHaveLength(1000);
  expect(thread?.replies[0]?.id).toBe(String(rootN + 2));
  expect(thread?.replies.at(-1)?.id).toBe(String(rootN + 1001));
  expect(thread?.truncated).toBe(true);

  // The reply you just posted is always in the thread.
  const { message: mine } = await toan.mutation(api.board.post, {
    board,
    re: root.id,
    text: "Mine",
  });
  thread = await toan.query(api.board.thread, { board, id: root.id });
  expect(thread?.replies.at(-1)?.id).toBe(mine.id);
  expect(thread?.replies[0]?.id).toBe(String(rootN + 3));
  // Posting moved your own mark.
  expect(thread?.readThrough).toBe(Number(mine.id));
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
