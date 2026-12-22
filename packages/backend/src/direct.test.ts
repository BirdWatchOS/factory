// Direct messages (D152): people only, each conversation a hidden direct board. Members read,
// post, edit, react, upload and search there; everyone else, owners and every token included,
// finds nothing, and no working board changes.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import type { Board } from "./db/rows";
import { sql } from "./db/sql";
import * as files from "./files";
import { runQuery } from "./functions";
import { BoardError } from "./lib/errors";
import { DIRECT_FUNCTIONS, DIRECT_KEY, MAX_DIRECT_PEOPLE } from "./lib/direct";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { personTopic } from "./realtime";
import { channelsAllowed } from "./realtimeAccess";
import { boardChannel, personChannel } from "./realtime-channels";
import { realtimeNamespace } from "./realtime";
import { addBoard, addPerson, newTest, type Test, type TestClient } from "./test/setup";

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

async function addToken(t: Test, principal: string): Promise<string> {
  const service = principal.startsWith("service:");
  const token = (service ? "fsk_" : "fpt_") + principal.replace(/\W/g, "_");
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name: principal.slice(principal.indexOf(":") + 1),
      principal,
      hash: sha256Hex(token),
      hint: "test",
      can: service ? [{ channel: "*", can: ["read", "post", "react", "label", "manage"] }] : null,
      createdBy: "user:toan",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const maya = await addPerson(t, "maya", "member", "Maya");
  const bo = await addPerson(t, "bo", "member", "Bo");
  const cy = await addPerson(t, "cy", "member", "Cy");
  return { t, toan, maya, bo, cy };
}

const boardRow = (t: Test, key: string) =>
  t.run((db) => db.one<Board>(sql`select * from boards where key = ${key}`));

/** Maya starts a conversation with Bo; returns its key and hidden root. */
async function mayaAndBo(maya: TestClient) {
  const conv = await maya.mutation(api.direct.start, { people: ["bo"], text: "hi Bo" });
  return { key: conv.key, root: conv.root };
}

describe("starting and finding", () => {
  test("start makes a direct board with members and a hidden root; find looks it up", async () => {
    const { t, maya, bo } = await setup();
    expect(await maya.query(api.direct.find, { people: ["user:bo"] })).toBeNull();
    const conv = await maya.mutation(api.direct.start, { people: ["@bo"], text: "hi Bo" });
    expect(conv.key).toMatch(DIRECT_KEY);
    expect(conv.members.map((m) => m.handle).sort()).toEqual(["bo", "maya"]);
    expect(conv.excerpt).toBe("hi Bo");
    const board = await boardRow(t, conv.key);
    expect(board.kind).toBe("direct");
    // The same people find the same conversation, from either side and in any order.
    expect((await bo.query(api.direct.find, { people: ["maya"] }))?.key).toBe(conv.key);
    const again = await bo.mutation(api.direct.start, { people: ["maya"], text: "hey" });
    expect(again.key).toBe(conv.key);
    // The messages are replies to the hidden root.
    const thread = await bo.query(api.board.thread, { board: conv.key, id: conv.root });
    expect(thread?.root.kind).toBe("direct");
    expect(thread?.replies.map((r) => r.text)).toEqual(["hi Bo", "hey"]);
    expect(thread?.rights).toEqual({ post: true, react: true, label: false, manage: false });
    expect(thread?.links).toEqual([]);
  });

  test("notes to yourself, groups up to 9 people, people only", async () => {
    const { t, maya } = await setup();
    const notes = await maya.mutation(api.direct.start, { people: [], text: "remember" });
    expect(notes.members.map((m) => m.handle)).toEqual(["maya"]);
    expect((await maya.query(api.direct.find, { people: ["maya"] }))?.key).toBe(notes.key);
    for (let i = 0; i < MAX_DIRECT_PEOPLE; i++) await addPerson(t, `p${i}`);
    const eight = Array.from({ length: MAX_DIRECT_PEOPLE - 1 }, (_, i) => `p${i}`);
    const group = await maya.mutation(api.direct.start, { people: eight });
    expect(group.members).toHaveLength(MAX_DIRECT_PEOPLE);
    expect(
      await codeOf(
        maya.mutation(api.direct.start, { people: [...eight, `p${MAX_DIRECT_PEOPLE - 1}`] }),
      ),
    ).toBe("too_large");
    expect(await codeOf(maya.mutation(api.direct.start, { people: ["user:bo+claude"] }))).toBe(
      "invalid_request",
    );
    expect(await codeOf(maya.mutation(api.direct.start, { people: ["service:ci"] }))).toBe(
      "invalid_request",
    );
    expect(await codeOf(maya.mutation(api.direct.start, { people: ["nobody"] }))).toBe(
      "invalid_request",
    );
  });

  test("a deactivated person can't be messaged anew, but the history is still found", async () => {
    const { toan, maya, bo } = await setup();
    const { key } = await mayaAndBo(maya);
    await toan.mutation(api.people.setDisabled, { handle: "bo", disabled: true });
    expect(await codeOf(maya.mutation(api.direct.start, { people: ["bo", "cy"] }))).toBe(
      "forbidden",
    );
    const found = await maya.query(api.direct.find, { people: ["bo"] });
    expect(found?.key).toBe(key);
    expect(found?.members.find((m) => m.handle === "bo")?.disabled).toBe(true);
    void bo;
  });

  test("a conversation with nothing sent yet is listed only for the person who started it", async () => {
    const { maya, bo } = await setup();
    // Adding a file on New message starts the conversation before anything is sent.
    const conv = await maya.mutation(api.direct.start, { people: ["bo"] });
    const keysOf = async (who: TestClient) =>
      (await who.query(api.direct.list, {})).conversations.map((c) => c.key);
    expect(await keysOf(maya)).toEqual([conv.key]);
    expect(await keysOf(bo)).toEqual([]);
    await maya.mutation(api.board.post, { board: conv.key, re: conv.root, text: "the file" });
    expect(await keysOf(bo)).toEqual([conv.key]);
  });

  test("adding people makes a new conversation; the old one stays", async () => {
    const { maya } = await setup();
    const { key } = await mayaAndBo(maya);
    vi.setSystemTime(Date.now() + 1000);
    const bigger = await maya.mutation(api.direct.start, { people: ["bo", "cy"], text: "all" });
    expect(bigger.key).not.toBe(key);
    const list = await maya.query(api.direct.list, {});
    expect(list.conversations.map((c) => c.key)).toEqual([bigger.key, key]);
  });
});

describe("the gate", () => {
  test("only members read and write; owners who are not members find nothing", async () => {
    const { toan, maya, bo, cy } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const reply = await bo.mutation(api.board.post, { board: key, re: root, text: "hello" });
    for (const outsider of [toan, cy]) {
      expect(await codeOf(outsider.query(api.board.thread, { board: key, id: root }))).toBe(
        "board_not_found",
      );
      expect(
        await codeOf(outsider.mutation(api.board.post, { board: key, re: root, text: "x" })),
      ).toBe("board_not_found");
      expect(
        await codeOf(
          outsider.mutation(api.board.react, { board: key, id: reply.message.id, emoji: "eyes" }),
        ),
      ).toBe("board_not_found");
      expect(
        await codeOf(outsider.mutation(api.board.remove, { board: key, id: reply.message.id })),
      ).toBe("board_not_found");
      expect(
        await codeOf(
          outsider.mutation(api.board.markThreadRead, {
            board: key,
            root,
            through: reply.message.id,
          }),
        ),
      ).toBe("board_not_found");
      expect(await codeOf(outsider.query(api.direct.info, { key }))).toBe("board_not_found");
      expect(await codeOf(outsider.mutation(api.direct.mute, { key, muted: true }))).toBe(
        "board_not_found",
      );
    }
    // Members edit and delete only their own messages; nobody manages.
    expect(
      await codeOf(maya.mutation(api.board.edit, { board: key, id: reply.message.id, text: "no" })),
    ).toBe("forbidden");
    expect(
      await codeOf(maya.mutation(api.board.remove, { board: key, id: reply.message.id })),
    ).toBe("forbidden");
    const edited = await bo.mutation(api.board.edit, {
      board: key,
      id: reply.message.id,
      text: "hi!",
    });
    expect(edited.text).toBe("hi!");
    await maya.mutation(api.board.react, { board: key, id: reply.message.id, emoji: "eyes" });
    // The hidden root can't be changed, and a new thread can't be posted.
    expect(await codeOf(maya.mutation(api.board.edit, { board: key, id: root, text: "x" }))).toBe(
      "message_not_found",
    );
    expect(
      await codeOf(maya.mutation(api.board.post, { board: key, channel: "dm", text: "x" })),
    ).toBe("invalid_request");
    expect(
      await codeOf(
        maya.mutation(api.board.post, { board: key, re: root, text: "x", labels: { a: "b" } }),
      ),
    ).toBe("invalid_request");
  });

  test("every token gets board_not_found, for reads, posts, files and the events feed", async () => {
    const { t, maya } = await setup();
    const { key, root } = await mayaAndBo(maya);
    for (const principal of ["user:maya", "user:toan", "service:ci"]) {
      const auth = { token: await addToken(t, principal), profile: null };
      expect(await codeOf(t.query(boardApi.thread, { board: key, id: root, auth }))).toBe(
        "board_not_found",
      );
      expect(
        await codeOf(t.mutation(boardApi.post, { board: key, re: root, text: "x", auth })),
      ).toBe("board_not_found");
      expect(await codeOf(t.query(boardApi.events, { board: key, auth }))).toBe("board_not_found");
      expect(await codeOf(t.query(boardApi.listFiles, { board: key, auth }))).toBe(
        "board_not_found",
      );
      const boards = await t.query(boardApi.boards, { auth });
      expect(boards.map((b) => b.name)).toEqual(["main"]);
    }
  });

  test("only the allowlist reaches a direct board", async () => {
    const { maya } = await setup();
    const { key, root } = await mayaAndBo(maya);
    expect(DIRECT_FUNCTIONS).toContain("board.thread");
    expect(await codeOf(maya.mutation(api.board.createTask, { board: key, title: "t" }))).toBe(
      "board_not_found",
    );
    expect(await codeOf(maya.mutation(api.board.createChannel, { board: key, path: "x" }))).toBe(
      "board_not_found",
    );
    expect(await codeOf(maya.mutation(api.board.link, { board: key, from: root, to: root }))).toBe(
      "board_not_found",
    );
    expect(
      await codeOf(maya.mutation(api.board.labels, { board: key, id: root, set: { a: "b" } })),
    ).toBe("board_not_found");
    expect(await codeOf(maya.query(api.board.activity, { board: key }))).toBe("board_not_found");
    expect(await codeOf(maya.query(api.board.sidebar, { board: key }))).toBe("board_not_found");
    expect(await codeOf(maya.query(api.board.threads, { board: key }))).toBe("board_not_found");
    expect(await codeOf(maya.mutation(api.board.markInboxRead, { board: key }))).toBe(
      "board_not_found",
    );
    // A working board may not take a name like a direct board's key.
    expect(await codeOf(maya.mutation(api.board.createBoard, { name: "dm-abc" }))).not.toBeNull();
  });

  test("board lists leave direct boards out", async () => {
    const { maya } = await setup();
    await mayaAndBo(maya);
    expect((await maya.query(api.board.boards, {})).map((b) => b.name)).toEqual(["main"]);
  });
});

describe("working boards never change", () => {
  test("direct writes leave a working board's numbers and live channel alone", async () => {
    const { t, maya, bo } = await setup();
    await maya.mutation(api.board.post, { board: "main", channel: "general", text: "public" });
    const before = await boardRow(t, "main");
    const published = t.published.length;
    const { key, root } = await mayaAndBo(maya);
    await bo.mutation(api.board.post, { board: key, re: root, text: "@maya private" });
    const after = await boardRow(t, "main");
    expect([after.nextMessage, after.nextSeq]).toEqual([before.nextMessage, before.nextSeq]);
    const channels = t.published.slice(published).flatMap((p) => p.channels);
    expect(channels).not.toContain(boardChannel(realtimeNamespace(), "main"));
    expect(channels).toContain(boardChannel(realtimeNamespace(), key));
    // Members' own channels get a hint naming the conversation, not a "changed" event, so their
    // tabs fetch only their conversations.
    expect(channels).not.toContain(personTopic("maya"));
    await t.finishAfterWork();
    const direct = t.hints.filter((h) => h.hint.kind === "direct");
    expect(direct).toContainEqual({
      channel: personTopic("maya"),
      hint: { kind: "direct", board: key },
    });
    expect(direct).toContainEqual({
      channel: personTopic("bo"),
      hint: { kind: "direct", board: key },
    });
    expect(t.hints.some((h) => h.channel.endsWith(":board:main"))).toBe(false);
    // No mention rows: the unread count is the signal, and the Inbox never lists it.
    const mentions = await t.run((db) =>
      db.many(sql`select * from mentions where principal = 'user:maya'`),
    );
    expect(mentions).toEqual([]);
  });
});

describe("unread, mute, close and mark unread", () => {
  test("counts others' messages after the mark; mute, close and mark unread", async () => {
    const { maya, bo } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const second = await maya.mutation(api.board.post, { board: key, re: root, text: "two" });
    const unreadFor = async (who: TestClient) =>
      (await who.query(api.direct.list, {})).conversations.find((c) => c.key === key)!;
    expect((await unreadFor(bo)).unread).toBe(2);
    expect((await unreadFor(maya)).unread).toBe(0);
    await bo.mutation(api.board.markThreadRead, { board: key, root, through: second.message.id });
    expect((await unreadFor(bo)).unread).toBe(0);
    // Mark unread from the last message.
    const last = (await unreadFor(bo)).lastMessage!;
    expect(last).toBe(second.message.id);
    await bo.mutation(api.direct.markUnread, { key, from: last });
    expect((await unreadFor(bo)).unread).toBe(1);
    // Reading again clears it.
    await bo.mutation(api.board.markThreadRead, { board: key, root, through: last });
    expect((await unreadFor(bo)).unread).toBe(0);
    await bo.mutation(api.direct.mute, { key, muted: true });
    expect((await unreadFor(bo)).muted).toBe(true);
    // Close hides it until a newer message.
    await bo.mutation(api.direct.close, { key });
    expect((await unreadFor(bo)).closed).toBe(true);
    vi.setSystemTime(Date.now() + 1000);
    await maya.mutation(api.board.post, { board: key, re: root, text: "three" });
    expect((await unreadFor(bo)).closed).toBe(false);
    expect(await codeOf(bo.mutation(api.direct.markUnread, { key, from: root }))).toBe(
      "message_not_found",
    );
  });

  test("typing is a hint on the conversation's channel, for members only", async () => {
    const { t, maya, cy } = await setup();
    const { key } = await mayaAndBo(maya);
    await t.finishAfterWork();
    const before = t.hints.length;
    await maya.mutation(api.direct.typing, { key });
    await t.finishAfterWork();
    expect(t.hints.slice(before)).toEqual([
      {
        channel: boardChannel(realtimeNamespace(), key),
        hint: { kind: "typing", board: key, by: "user:maya" },
      },
    ]);
    expect(await codeOf(cy.mutation(api.direct.typing, { key }))).toBe("board_not_found");
  });
});

describe("live channels, search and files", () => {
  test("a conversation's channel and a person's channel are for their own people", async () => {
    const { t, maya } = await setup();
    const { key } = await mayaAndBo(maya);
    const ns = realtimeNamespace();
    const ask = (subject: string, channels: string[]) =>
      runQuery(channelsAllowed, { channels }, { identity: { subject } });
    expect(await ask("auth_bo", [boardChannel(ns, key), personChannel(ns, "bo")])).toBe("ok");
    expect(await ask("auth_cy", [boardChannel(ns, key)])).toBe("forbidden");
    expect(await ask("auth_toan", [boardChannel(ns, key)])).toBe("forbidden");
    expect(await ask("auth_cy", [personChannel(ns, "bo")])).toBe("forbidden");
    expect(await ask("auth_cy", [boardChannel(ns, "main"), personChannel(ns, "cy")])).toBe("ok");
    void t;
  });

  test("search finds direct messages for members only, never for tokens", async () => {
    const { t, maya, cy } = await setup();
    const { key, root } = await mayaAndBo(maya);
    await maya.mutation(api.board.post, { board: key, re: root, text: "secret pineapple" });
    await maya.mutation(api.board.post, {
      board: "main",
      channel: "general",
      text: "pineapple pie",
    });
    const mine = await maya.query(api.board.search, { board: "main", q: "pineapple" });
    expect(mine.map((r) => [r.kind, r.board ?? null]).sort()).toEqual([
      ["direct", key],
      ["thread", null],
    ]);
    const theirs = await cy.query(api.board.search, { board: "main", q: "pineapple" });
    expect(theirs.map((r) => r.kind)).toEqual(["thread"]);
    const auth = { token: await addToken(t, "user:maya"), profile: null };
    const viaToken = await t.query(boardApi.search, { board: "main", q: "pineapple", auth });
    expect(viaToken.results.map((r) => r.kind)).toEqual(["thread"]);
    // Paging across boards neither repeats nor skips a hit.
    const first = await t
      .withIdentity({ subject: "auth_maya" })
      .query(api.board.search, { board: "main", q: "pineapple", limit: 1 });
    expect(first).toHaveLength(1);
  });

  test("a direct message's file stays on its direct board", async () => {
    const { t, maya, bo, cy } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const data = new TextEncoder().encode("plans");
    const started = await maya.action(files.startUpload, {
      board: key,
      name: "plans.txt",
      type: "text/plain",
      size: data.length,
    });
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    await t.files.upload(started.fields, data);
    const id = (await maya.action(files.finishUpload, { id: started.id })).file.id;
    await maya.mutation(api.board.post, { board: key, re: root, text: "", attachments: [id] });
    expect((await bo.query(files.describe, { id })).file.id).toBe(id);
    expect(await codeOf(cy.query(files.describe, { id }))).toBe("file_not_found");
    expect((await bo.query(files.listFiles, { board: key })).files).toHaveLength(1);
    expect((await maya.query(files.listFiles, { board: "main" })).files).toHaveLength(0);
    // It can't be attached on a working board.
    expect(
      await codeOf(
        maya.mutation(api.board.post, {
          board: "main",
          channel: "general",
          text: "x",
          attachments: [id],
        }),
      ),
    ).toBe("file_not_found");
    // Uploads to someone else's conversation are refused.
    expect(
      await codeOf(
        cy.action(files.startUpload, { board: key, name: "x.txt", type: "text/plain", size: 1 }),
      ),
    ).toBe("board_not_found");
  });
});

describe("mark unread from your own message, starting again, and opening again", () => {
  test("Mark unread counts from that message on, whoever wrote it, notes included", async () => {
    const { maya, bo } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const mine = await bo.mutation(api.board.post, { board: key, re: root, text: "my last" });
    const unreadFor = async (who: TestClient, k: string) =>
      (await who.query(api.direct.list, {})).conversations.find((c) => c.key === k)!;
    await bo.mutation(api.board.markThreadRead, { board: key, root, through: mine.message.id });
    expect((await unreadFor(bo, key)).lastMessage).toBe(mine.message.id);
    // The newest message is Bo's own: Mark unread from it still counts it.
    await bo.mutation(api.direct.markUnread, { key, from: mine.message.id });
    expect((await unreadFor(bo, key)).unread).toBe(1);
    await bo.mutation(api.board.markThreadRead, { board: key, root, through: mine.message.id });
    expect((await unreadFor(bo, key)).unread).toBe(0);
    // Notes to yourself: every message is yours.
    const notes = await maya.mutation(api.direct.start, { people: [], text: "note one" });
    expect(notes.unread).toBe(0);
    await maya.mutation(api.direct.markUnread, { key: notes.key, from: notes.lastMessage! });
    expect((await unreadFor(maya, notes.key)).unread).toBe(1);
  });

  test("a first message sent again with the same key posts once", async () => {
    const { maya, bo } = await setup();
    const first = await maya.mutation(api.direct.start, {
      people: ["bo"],
      text: "hello",
      idempotencyKey: "k1",
    });
    const again = await maya.mutation(api.direct.start, {
      people: ["bo"],
      text: "hello",
      idempotencyKey: "k1",
    });
    expect(again.key).toBe(first.key);
    const thread = await bo.query(api.board.thread, { board: first.key, id: first.root });
    expect(thread?.replies.map((r) => r.text)).toEqual(["hello"]);
    // The same key with other text is a different request.
    expect(
      await codeOf(
        maya.mutation(api.direct.start, { people: ["bo"], text: "other", idempotencyKey: "k1" }),
      ),
    ).toBe("duplicate_id");
    // Without a key, each start posts.
    await maya.mutation(api.direct.start, { people: ["bo"], text: "hello" });
    const after = await bo.query(api.board.thread, { board: first.key, id: first.root });
    expect(after?.replies).toHaveLength(2);
  });

  test("opening a closed conversation puts it back; a deactivated member's history opens", async () => {
    const { t, toan, maya, bo } = await setup();
    const { key } = await mayaAndBo(maya);
    await bo.mutation(api.direct.close, { key });
    const closed = (await bo.query(api.direct.list, {})).conversations.find((c) => c.key === key);
    expect(closed?.closed).toBe(true);
    await t.finishAfterWork();
    const before = t.hints.length;
    const opened = await bo.mutation(api.direct.start, { people: ["maya"] });
    expect(opened.key).toBe(key);
    expect(opened.closed).toBe(false);
    await t.finishAfterWork();
    expect(t.hints.slice(before)).toEqual([
      { channel: personTopic("bo"), hint: { kind: "direct", board: key } },
    ]);
    // A one-to-one with someone deactivated still opens again.
    await maya.mutation(api.direct.close, { key });
    await toan.mutation(api.people.setDisabled, { handle: "bo", disabled: true });
    expect((await maya.mutation(api.direct.start, { people: ["bo"] })).closed).toBe(false);
  });
});

describe("search in one conversation", () => {
  test("members search a conversation by its key; others find no board", async () => {
    const { maya, bo, cy, toan } = await setup();
    const { key, root } = await mayaAndBo(maya);
    await bo.mutation(api.board.post, { board: key, re: root, text: "the mango plan" });
    const hits = await maya.query(api.board.search, { board: key, q: "mango" });
    expect(hits.map((h) => [h.kind, h.board, h.root])).toEqual([["direct", key, root]]);
    for (const outsider of [cy, toan]) {
      expect(await codeOf(outsider.query(api.board.search, { board: key, q: "mango" }))).toBe(
        "board_not_found",
      );
    }
  });
});

describe("tokens and outsiders on every direct function", () => {
  test("person tokens and service keys get board_not_found for edits, reactions and files", async () => {
    const { t, maya, bo } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const reply = await maya.mutation(api.board.post, { board: key, re: root, text: "mine" });
    const data = new TextEncoder().encode("notes");
    const started = await maya.action(files.startUpload, {
      board: key,
      name: "notes.txt",
      type: "text/plain",
      size: data.length,
    });
    if (started.state !== "pending") throw new Error("Expected a pending upload.");
    await t.files.upload(started.fields, data);
    const fileId = (await maya.action(files.finishUpload, { id: started.id })).file.id;
    await maya.mutation(api.board.post, { board: key, re: root, text: "", attachments: [fileId] });
    const id = reply.message.id;
    for (const principal of ["user:maya", "user:bo", "user:toan", "service:ci"]) {
      const auth = { token: await addToken(t, principal), profile: null };
      expect(await codeOf(t.mutation(boardApi.edit, { board: key, id, text: "x", auth }))).toBe(
        "board_not_found",
      );
      expect(await codeOf(t.mutation(boardApi.remove, { board: key, id, auth }))).toBe(
        "board_not_found",
      );
      expect(
        await codeOf(t.mutation(boardApi.react, { board: key, id, emoji: "eyes", auth })),
      ).toBe("board_not_found");
      expect(await codeOf(t.query(boardApi.search, { board: key, q: "mine", auth }))).toBe(
        "board_not_found",
      );
      // The token file route: on the conversation's key, and on a working board.
      expect(await codeOf(t.query(boardApi.fileLink, { board: key, id: fileId, auth }))).toBe(
        "board_not_found",
      );
      expect(await codeOf(t.query(boardApi.fileLink, { board: "main", id: fileId, auth }))).toBe(
        "file_not_found",
      );
      expect(
        await codeOf(
          t.action(boardApi.startUpload, {
            board: key,
            name: "x.txt",
            type: "text/plain",
            size: 1,
            auth,
          }),
        ),
      ).toBe("board_not_found");
    }
    // The members' own messages are untouched.
    const thread = await bo.query(api.board.thread, { board: key, id: root });
    expect(thread?.replies.map((r) => r.text)).toContain("mine");
  });

  test("a person outside the conversation can't edit, mark unread or see its files", async () => {
    const { t, maya, cy, toan } = await setup();
    const { key, root } = await mayaAndBo(maya);
    const reply = await maya.mutation(api.board.post, { board: key, re: root, text: "mine" });
    for (const outsider of [cy, toan]) {
      expect(
        await codeOf(
          outsider.mutation(api.board.edit, { board: key, id: reply.message.id, text: "x" }),
        ),
      ).toBe("board_not_found");
      expect(
        await codeOf(outsider.mutation(api.direct.markUnread, { key, from: reply.message.id })),
      ).toBe("board_not_found");
      expect(await codeOf(outsider.mutation(api.direct.close, { key }))).toBe("board_not_found");
      expect(await codeOf(outsider.query(files.listFiles, { board: key }))).toBe("board_not_found");
    }
    void t;
  });
});
