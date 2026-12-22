// Read state: channel and thread marks, unread rules, mention counts and the inbox.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import type { ResultOf } from "./functions";
import * as boardApi from "./boardApi";
import { sql } from "./db/sql";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest } from "./test/setup";

const DAY = 24 * 60 * 60 * 1000;
const board = "main";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READS_EPOCH_MS + DAY);
});
afterEach(() => {
  vi.useRealTimers();
});

type Sidebar = ResultOf<typeof api.board.sidebar>;

function channel(sidebar: Sidebar, path: string) {
  const found = sidebar.channels.find((c) => c.path === path);
  if (!found) throw new Error(`no channel ${path} in the sidebar`);
  return found;
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  return { t, toan, ana };
}

test("your own post never makes a channel unread for you, but it is new for others", async () => {
  const { toan, ana } = await setup();
  const { message } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "Hello",
  });
  const n = Number(message.id);
  const mine = channel(await toan.query(api.board.sidebar, { board }), "general");
  expect(mine).toMatchObject({ unread: false, readThroughN: n, lastRootN: n });
  const theirs = channel(await ana.query(api.board.sidebar, { board }), "general");
  expect(theirs).toMatchObject({ unread: true, readThroughN: null, lastRootN: n, mentions: 0 });
});

test("a mark moves forward only, unless you mark unread from a message", async () => {
  const { t, toan, ana } = await setup();
  const ns: number[] = [];
  for (const text of ["one", "two", "three"]) {
    const { message } = await toan.mutation(api.board.post, { board, channel: "general", text });
    ns.push(Number(message.id));
  }
  const [n1, n2, n3] = ns as [number, number, number];

  await ana.mutation(api.board.markChannelRead, { board, channel: "general", through: n3 });
  expect(channel(await ana.query(api.board.sidebar, { board }), "general")).toMatchObject({
    unread: false,
    readThroughN: n3,
  });

  await ana.mutation(api.board.markChannelRead, { board, channel: "general", through: String(n1) });
  expect(channel(await ana.query(api.board.sidebar, { board }), "general").readThroughN).toBe(n3);

  await ana.mutation(api.board.markChannelRead, {
    board,
    channel: "general",
    through: `#${n2}`,
    unread: true,
  });
  expect(channel(await ana.query(api.board.sidebar, { board }), "general")).toMatchObject({
    unread: true,
    readThroughN: n1,
  });

  // A mark never points past the newest message on the board.
  await ana.mutation(api.board.markChannelRead, { board, channel: "general", through: 9999 });
  expect(channel(await ana.query(api.board.sidebar, { board }), "general").readThroughN).toBe(n3);

  const rows = await t.run(
    async (db) => await db.many<{ principal: string }>(sql`select * from channel_reads limit 10`),
  );
  expect(rows.filter((r) => r.principal === "user:ana")).toHaveLength(1);
});

test("without a mark, messages from before read state are read and newer ones are unread", async () => {
  // Post before read state was released, then move the clock past the release.
  vi.setSystemTime(READS_EPOCH_MS - 60 * 60 * 1000);
  const { toan, ana } = await setup();
  await toan.mutation(api.board.post, { board, channel: "old", text: "Before the release" });
  vi.setSystemTime(READS_EPOCH_MS + DAY);
  expect(channel(await ana.query(api.board.sidebar, { board }), "old").unread).toBe(false);
  await toan.mutation(api.board.post, { board, channel: "old", text: "After the release" });
  expect(channel(await ana.query(api.board.sidebar, { board }), "old").unread).toBe(true);
});

test("a post by your agent still shows as new to you", async () => {
  const { t, ana } = await setup();
  const token = "fpt_agent-test-token";
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "laptop",
      principal: "user:ana",
      hash: sha256Hex(token),
      hint: token.slice(-4),
      can: null,
      createdBy: "user:ana",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  await t.mutation(boardApi.post, {
    auth: { token, profile: "claude" },
    board,
    channel: "build",
    text: "The build is green.",
  });
  expect(channel(await ana.query(api.board.sidebar, { board }), "build")).toMatchObject({
    unread: true,
    readThroughN: null,
  });
  await ana.mutation(api.board.post, { board, channel: "build", text: "Thanks" });
  expect(channel(await ana.query(api.board.sidebar, { board }), "build").unread).toBe(false);
});

test("mentions: the channel pill, inbox unread, thread marks and mark all read", async () => {
  const { toan, ana } = await setup();
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "@ana please look at this",
  });
  const rootN = Number(root.id);

  let side = await ana.query(api.board.sidebar, { board });
  expect(channel(side, "general").mentions).toBe(1);
  expect(side.unreadMentions).toBe(1);
  let inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.unreadCount).toBe(1);
  expect(inbox.mentions[0]).toMatchObject({
    message: root.id,
    messageId: root.id,
    unread: true,
    excerpt: "@ana please look at this",
  });

  // Opening the channel reads a mention in a new thread.
  await ana.mutation(api.board.markChannelRead, { board, channel: "general", through: rootN });
  side = await ana.query(api.board.sidebar, { board });
  expect(channel(side, "general").mentions).toBe(0);
  expect(side.unreadMentions).toBe(0);
  inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.mentions[0]?.unread).toBe(false);
  expect(inbox.unreadCount).toBe(0);

  // A mention in a reply is read when the thread is.
  const { message: reply } = await toan.mutation(api.board.post, {
    board,
    re: root.id,
    text: "@ana one more thing",
  });
  side = await ana.query(api.board.sidebar, { board });
  expect(channel(side, "general").mentions).toBe(0);
  expect(side.unreadMentions).toBe(1);
  await ana.mutation(api.board.markThreadRead, { board, root: root.id, through: reply.id });
  inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.mentions[0]).toMatchObject({ message: reply.id, unread: false });

  // Mark all read.
  await toan.mutation(api.board.post, { board, re: root.id, text: "@ana and another" });
  expect((await ana.query(api.board.inbox, { board })).unreadCount).toBe(1);
  await ana.mutation(api.board.markInboxRead, { board });
  inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.unreadCount).toBe(0);
  expect(inbox.mentions.every((m) => m.unread === false)).toBe(true);
  expect((await ana.query(api.board.sidebar, { board })).unreadMentions).toBe(0);
});

test("mentioning yourself makes no Inbox item; mentioning someone else still does", async () => {
  const { t, toan, ana } = await setup();
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "@toan note to self",
  });
  await toan.mutation(api.board.post, { board, re: root.id, text: "@toan and @ana, a reply" });
  const rows = await t.run(
    async (db) => await db.many<{ actor: string }>(sql`select actor from mentions order by actor`),
  );
  expect(rows.map((row) => row.actor)).toEqual(["user:ana"]);
  const mine = await toan.query(api.board.inbox, { board });
  expect(mine.mentions).toEqual([]);
  expect(mine.unreadCount).toBe(0);
  expect((await ana.query(api.board.inbox, { board })).mentions).toHaveLength(1);
});

test("replying moves your own thread mark; marking unread moves it back", async () => {
  const { t, toan, ana } = await setup();
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "A thread",
  });
  const { message: reply } = await ana.mutation(api.board.post, {
    board,
    re: root.id,
    text: "A reply",
  });
  const mark = async () =>
    await t.run(async (db) => {
      const rows = await db.many<{ principal: string; root: number; readThroughN: number }>(
        sql`select * from thread_reads limit 20`,
      );
      return rows.find((r) => r.principal === "user:ana" && r.root === Number(root.id))
        ?.readThroughN;
    });
  expect(await mark()).toBe(Number(reply.id));
  // Marking with a reply's ID resolves to its thread.
  await ana.mutation(api.board.markThreadRead, {
    board,
    root: reply.id,
    through: reply.id,
    unread: true,
  });
  expect(await mark()).toBe(Number(reply.id) - 1);
});

test("read marks need read access and an existing message", async () => {
  const { ana } = await setup();
  await expect(
    ana.mutation(api.board.markThreadRead, { board, root: "42", through: "42" }),
  ).rejects.toThrow(/No message #42/);
});

test("someone who joins later sees what came before as read", async () => {
  const { t, toan } = await setup();
  const { message: before } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "@cy before you joined",
  });
  await toan.mutation(api.board.post, { board, re: before.id, text: "A reply before" });
  vi.setSystemTime(READS_EPOCH_MS + 3 * DAY);
  const cy = await addPerson(t, "cy", "member", "Cy");
  let side = await cy.query(api.board.sidebar, { board });
  expect(channel(side, "general")).toMatchObject({ unread: false, mentions: 0 });
  expect(side.unreadMentions).toBe(0);
  expect((await cy.query(api.board.inbox, { board })).unreadCount).toBe(0);
  vi.setSystemTime(READS_EPOCH_MS + 3 * DAY + 60 * 60 * 1000);
  await toan.mutation(api.board.post, { board, channel: "general", text: "@cy welcome" });
  side = await cy.query(api.board.sidebar, { board });
  expect(channel(side, "general")).toMatchObject({ unread: true, mentions: 1 });
  expect(side.unreadMentions).toBe(1);
});

test("marks find the board without its doc, and mark all read covers assigned tasks", async () => {
  const { t, toan, ana } = await setup();
  const { task } = await ana.mutation(api.board.createTask, {
    board,
    title: "Fix the build",
    assignee: "user:ana",
  });
  await toan.mutation(api.board.post, { board, re: task.id, text: "Any news?" });
  let inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.assigned.map((i) => [i.root.id, i.unread])).toEqual([[task.id, true]]);
  await ana.mutation(api.board.markInboxRead, { board });
  inbox = await ana.query(api.board.inbox, { board });
  expect(inbox.assigned.map((i) => [i.root.id, i.unread])).toEqual([[task.id, false]]);
  expect(inbox.unreadCount).toBe(0);
  // A channel with no messages, or one that does not exist, changes nothing.
  await ana.mutation(api.board.markChannelRead, { board, channel: "nowhere", through: 1 });
  const marks = await t.run(
    async (db) => await db.many<{ channel: string }>(sql`select * from channel_reads`),
  );
  expect(marks.filter((m) => m.channel === "nowhere")).toHaveLength(0);
});
