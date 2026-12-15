// The chat reads and writes added for the viewer: mention diffs on edit, emoji with skin
// tones, the channel timeline, channel info, search, people pickers and disabling people.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import { BoardError } from "./lib/errors";
import { sql } from "./db/sql";
import { emojiGlyph, emojiName } from "./lib/emoji";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest } from "./test/setup";

const board = "main";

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

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan Nguyen");
  const ana = await addPerson(t, "ana", "member", "Ana");
  const bo = await addPerson(t, "bo", "member", "Bo");
  await addPerson(t, "cy", "member", "Cy");
  return { t, toan, ana, bo };
}

test("an edit keeps existing mentions, drops removed ones and adds new ones", async () => {
  const { t, toan } = await setup();
  const { message } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "@ana and @bo, please review",
  });
  const rows = async () =>
    await t.run(
      async (db) =>
        await db.many<{ actor: string; channel: string | null; at: number }>(
          sql`select * from mentions limit 100`,
        ),
    );
  const before = await rows();
  expect(before.map((r) => r.actor).sort()).toEqual(["user:ana", "user:bo"]);
  expect(before.every((r) => r.channel === "general")).toBe(true);
  const anaAt = before.find((r) => r.actor === "user:ana")!.at;

  vi.setSystemTime(Date.now() + 60_000);
  await toan.mutation(api.board.edit, {
    board,
    id: message.id,
    text: "@ana and @cy, please review",
  });
  const after = await rows();
  expect(after.map((r) => r.actor).sort()).toEqual(["user:ana", "user:cy"]);
  expect(after.find((r) => r.actor === "user:ana")!.at).toBe(anaAt);
  expect(after.find((r) => r.actor === "user:cy")!.at).toBeGreaterThan(anaAt);

  await toan.mutation(api.board.remove, { board, id: message.id });
  expect(await rows()).toHaveLength(0);
});

test("a message mentions at most 50 people and agents", async () => {
  const { t, toan } = await setup();
  await t.run(async (db) => {
    for (let i = 1; i <= 51; i++) {
      await db.insert("actors", {
        actor: `service:s${i}`,
        principal: `service:s${i}`,
        profile: null,
        handle: `s${i}`,
        kind: "service",
        firstSeenAt: 1,
        lastSeenAt: 1,
      });
    }
  });
  const text = Array.from({ length: 51 }, (_, i) => `@[service:s${i + 1}]`).join(" ");
  expect(await codeOf(toan.mutation(api.board.post, { board, channel: "general", text }))).toBe(
    "too_large",
  );
});

test("emoji names and glyphs, with skin tones", () => {
  expect(emojiName("👍")).toBe("thumbs_up");
  expect(emojiName("👍🏽")).toBe("thumbs_up_tone3");
  expect(emojiName(":+1::skin-tone-4:")).toBe("thumbs_up_tone3");
  expect(emojiName("thumbs_up_tone3")).toBe("thumbs_up_tone3");
  expect(emojiName(":tada:")).toBe("party_popper");
  expect(emojiName("☝🏿")).toBe("index_pointing_up_tone5");
  expect(emojiName("🎉🏽")).toBe("party_popper");
  expect(emojiName("not_an_emoji")).toBeNull();
  expect(emojiGlyph("thumbs_up_tone3")).toBe("👍🏽");
  expect(emojiGlyph("party_popper")).toBe("🎉");
  expect(emojiGlyph("party_popper_tone2")).toBeNull();
});

test("a toned reaction is accepted and comes back with its glyph", async () => {
  const { toan, ana } = await setup();
  const { message } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "Ship it?",
  });
  const reacted = await ana.mutation(api.board.react, { board, id: message.id, emoji: "👍🏽" });
  expect(reacted.reactions).toEqual({ thumbs_up_tone3: ["user:ana"] });
  expect(reacted.reactionGlyphs).toEqual({ thumbs_up_tone3: "👍🏽" });
  const removed = await ana.mutation(api.board.react, {
    board,
    id: message.id,
    emoji: "thumbs_up_tone3",
    remove: true,
  });
  expect(removed.reactions).toEqual({});
  expect(removed.reactionGlyphs).toBeUndefined();
});

test("the forum pages roots by activity, with recent repliers", async () => {
  const { toan, ana, bo } = await setup();
  const { message: first } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "First",
    idempotencyKey: "draft-1",
  });
  expect(first.clientKey).toBe("draft-1");
  await toan.mutation(api.board.post, { board, channel: "other", text: "Elsewhere" });
  const { message: r1 } = await ana.mutation(api.board.post, { board, re: first.id, text: "a" });
  await bo.mutation(api.board.post, { board, re: first.id, text: "b" });
  await ana.mutation(api.board.post, { board, re: first.id, text: "c" });

  vi.setSystemTime(Date.now() + 1000);
  const { message: second } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "Second",
  });
  const page1 = await ana.query(api.board.threads, { board, channel: "general", limit: 1 });
  expect(page1.threads.map((s) => s.root.id)).toEqual([second.id]);
  expect(page1.older).not.toBeNull();
  const page2 = await ana.query(api.board.threads, {
    board,
    channel: "general",
    limit: 10,
    before: page1.older!,
  });
  expect(page2.threads.map((s) => s.root.id)).toEqual([first.id]);
  const summary = page2.threads[0]!;
  expect(summary.root.clientKey).toBe("draft-1");
  expect(summary.replies).toBe(3);
  expect(summary.replyActors).toEqual(["user:ana", "user:bo"]);
  expect(page1.threads[0]!.replyActors).toEqual([]);
  await ana.mutation(api.board.remove, { board, id: r1.id });
  const again = await ana.query(api.board.threads, { board, channel: "general" });
  const updated = again.threads.find((s) => s.root.id === first.id)!;
  expect(updated.replies).toBe(2);
  expect(updated.replyActors).toEqual(["user:ana", "user:bo"]);
});

test("forum paging keeps every root when activity timestamps tie", async () => {
  const { t, toan } = await setup();
  const at = Date.now();
  const ids = [];
  for (let i = 0; i < 51; i++) {
    const { message } = await toan.mutation(api.board.post, {
      board,
      channel: "general",
      text: `Thread ${i}`,
    });
    ids.push(message.id);
  }
  await t.run(async (db) => {
    await db.exec(sql`update messages set last_activity_at = ${at}`);
  });
  for (const channel of ["general", undefined]) {
    const page1 = await toan.query(api.board.threads, { board, channel, limit: 50 });
    expect(page1.threads).toHaveLength(50);
    expect(page1.threads.every((s) => s.lastActivityAt === at)).toBe(true);
    expect(page1.older).toBeTypeOf("string");
    const page2 = await toan.query(api.board.threads, {
      board,
      channel,
      limit: 50,
      before: page1.older!,
    });
    expect(page2.threads).toHaveLength(1);
    expect(page2.older).toBeNull();
    const found = [...page1.threads, ...page2.threads].map((s) => s.root.id);
    expect(found.toSorted()).toEqual(ids.toSorted());
    expect(new Set(found).size).toBe(51);
  }
  for (const before of [at + 1, String(at + 1)]) {
    const page = await toan.query(api.board.threads, {
      board,
      channel: "general",
      before,
      limit: 100,
    });
    expect(page.threads).toHaveLength(51);
  }
  const excluded = await toan.query(api.board.threads, { board, channel: "general", before: at });
  expect(excluded.threads).toEqual([]);
});

test("forum paging refuses invalid boundaries", async () => {
  const { toan } = await setup();
  for (const before of ["", " ", "nope", "1:", ":2", "1:2:3", "Infinity", "1:Infinity"]) {
    expect(await codeOf(toan.query(api.board.threads, { board, before }))).toBe("invalid_request");
  }
});

test("channel info gives rights, and null for a missing or invalid channel", async () => {
  const { toan, ana } = await setup();
  await toan.mutation(api.board.createChannel, { board, path: "eng/db" });
  expect(await ana.query(api.board.channelInfo, { board, path: "eng/db" })).toMatchObject({
    path: "eng/db",
    threadCount: 0,
    createdBy: "user:toan",
    rights: { post: true, react: true, label: true, manage: false },
  });
  expect((await toan.query(api.board.channelInfo, { board, path: "eng/db" }))?.rights.manage).toBe(
    true,
  );
  expect(await ana.query(api.board.channelInfo, { board, path: "nope" })).toBeNull();
  expect(await ana.query(api.board.channelInfo, { board, path: "Not A Path" })).toBeNull();
});

test("the task list's counts match the sidebar's open tasks", async () => {
  const { toan } = await setup();
  await toan.mutation(api.board.createTask, { board, title: "Do the thing" });
  const list = await toan.query(api.board.tasks, { board });
  expect(list.counts).toMatchObject({ open: 1, ready: 1, all: 1 });
  const side = await toan.query(api.board.sidebar, { board });
  expect(side.openTasks).toEqual({ waiting: 0, ready: 1, claimed: 0, blocked: 0, open: 1 });
});

test("search finds roots and replies, with the thread's title", async () => {
  const { toan, ana } = await setup();
  const { message: root } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "**Deploy** checklist",
  });
  const { message: reply } = await ana.mutation(api.board.post, {
    board,
    re: root.id,
    text: "The kubernetes rollout finished",
  });
  const found = await ana.query(api.board.search, { board, q: "kubernetes" });
  expect(found).toEqual([
    expect.objectContaining({
      id: reply.id,
      root: root.id,
      channel: "general",
      rootTitle: "Deploy checklist",
      excerpt: "The kubernetes rollout finished",
    }),
  ]);
  expect(await ana.query(api.board.search, { board, q: "   " })).toEqual([]);
  expect(await ana.query(api.board.search, { board, q: "kubernetes", channel: "other" })).toEqual(
    [],
  );
});

test("search finds each part of a path, link, email or version number", async () => {
  const { toan, ana } = await setup();
  const { message } = await toan.mutation(api.board.post, {
    board,
    channel: "general",
    text: "See src/lib/reads.ts and https://factory.birdwatch.com/board, or ask ops@example.com about v1.2.3",
  });
  for (const q of ["reads", "birdwatch", "example", "reads.ts", "factory.birdwatch", "v1"]) {
    const found = await ana.query(api.board.search, { board, q });
    expect(
      found.map((hit) => hit.id),
      q,
    ).toEqual([message.id]);
  }
  expect(await ana.query(api.board.search, { board, q: "...///" })).toEqual([]);
});

test("a message number larger than any board has is not found", async () => {
  const { ana } = await setup();
  expect(await codeOf(ana.mutation(api.board.post, { board, re: "99999999999", text: "hi" }))).toBe(
    "message_not_found",
  );
});

test("mentionables lists people and agents without emails, and drops disabled people", async () => {
  const { toan, ana } = await setup();
  const all = await ana.query(api.board.mentionables, {});
  expect(all.find((m) => m.actor === "user:toan")).toMatchObject({
    name: "Toan Nguyen",
    kind: "person",
    handle: "toan",
  });
  expect(JSON.stringify(all)).not.toContain("@example.com");

  expect(await codeOf(ana.mutation(api.people.setDisabled, { handle: "bo", disabled: true }))).toBe(
    "forbidden",
  );
  expect(
    await codeOf(toan.mutation(api.people.setDisabled, { handle: "toan", disabled: true })),
  ).toBe("invalid_request");
  await toan.mutation(api.people.setDisabled, { handle: "bo", disabled: true });
  expect((await ana.query(api.board.mentionables, {})).some((m) => m.actor === "user:bo")).toBe(
    false,
  );
  const forOwner = await toan.query(api.people.list, {});
  expect(forOwner.find((p) => p.handle === "bo")?.disabledAt).toBeTypeOf("number");
  expect((await ana.query(api.people.list, {})).some((p) => p.handle === "bo")).toBe(false);

  await toan.mutation(api.people.setDisabled, { handle: "bo", disabled: false });
  expect((await toan.query(api.people.list, {})).find((p) => p.handle === "bo")?.disabledAt).toBe(
    undefined,
  );
});
