import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { addBoard, addPerson, newTest } from "./test.setup";

const board = "main";
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = newTest();
  await addBoard(t);
  const owner = await addPerson(t, "owner", "owner");
  const member = await addPerson(t, "member");
  const post = async (channel = "general") => {
    vi.setSystemTime(Date.now() + 1000);
    return (
      await owner.mutation(api.board.post, { board, channel, text: "Opening post", title: "Topic" })
    ).message;
  };
  return { t, owner, member, post };
}

test("posted roots follow message number and replies only move activity order", async () => {
  const { owner, post } = await setup();
  const old = await post(),
    newer = await post(),
    newest = await post();
  const ids = [newest.id, newer.id, old.id];
  const posted = () =>
    owner.query(api.board.threads, { board, channel: "general", order: "posted" });
  expect((await posted()).threads.map((t) => t.root.id)).toEqual(ids);
  vi.setSystemTime(Date.now() + 1000);
  await owner.mutation(api.board.post, { board, re: old.id, text: "Late reply" });
  expect((await posted()).threads.map((t) => t.root.id)).toEqual(ids);
  expect(
    (await owner.query(api.board.threads, { board, channel: "general" })).threads.map(
      (t) => t.root.id,
    ),
  ).toEqual([old.id, newest.id, newer.id]);
});

test("posted paging accepts numeric strings and numbers and exhausts at the end", async () => {
  const { owner, post } = await setup();
  const roots = [await post(), await post(), await post()];
  const first = await owner.query(api.board.threads, {
    board,
    channel: "general",
    order: "posted",
    limit: 2,
  });
  expect(first.threads.map((t) => t.root.id)).toEqual([roots[2]!.id, roots[1]!.id]);
  expect(first.older).toBe(roots[1]!.id);
  for (const before of [first.older!, Number(first.older)]) {
    const second = await owner.query(api.board.threads, {
      board,
      channel: "general",
      order: "posted",
      before,
      limit: 2,
    });
    expect(second.threads.map((t) => t.root.id)).toEqual([roots[0]!.id]);
    expect(second.older).toBeNull();
  }
});

test("board and subtree pages exclude task scope and unreadable private roots", async () => {
  const { owner, member, post } = await setup();
  const general = await post(),
    eng = await post("eng/web");
  await owner.mutation(api.board.createTask, { board, title: "Standalone task" });
  await owner.mutation(api.board.createChannel, {
    board,
    path: "eng/private",
    visibility: "private",
  });
  const secret = await post("eng/private");
  expect(
    (await member.query(api.board.threads, { board, order: "posted" })).threads.map(
      (t) => t.root.id,
    ),
  ).toEqual([eng.id, general.id]);
  expect(
    (
      await member.query(api.board.threads, { board, channel: "eng/", order: "posted" })
    ).threads.map((t) => t.root.id),
  ).toEqual([eng.id]);
  expect(
    (await member.query(api.board.threads, { board, channel: "eng/private", order: "posted" }))
      .threads,
  ).toEqual([]);
  expect(
    (await owner.query(api.board.threads, { board, order: "posted" })).threads.map(
      (t) => t.root.id,
    ),
  ).toEqual([secret.id, eng.id, general.id]);
});

test.each(["12:34", "abc", 0, 1.5, "", -1])(
  "posted cursor %s fails with invalid_request",
  async (before) => {
    const { owner } = await setup();
    try {
      await owner.query(api.board.threads, { board, order: "posted", before });
      expect.fail("Expected invalid_request");
    } catch (error) {
      expect(error).toBeInstanceOf(ConvexError);
      expect((error as ConvexError<{ code: string }>).data.code).toBe("invalid_request");
    }
  },
);

test.each(["general", undefined])(
  "posted from includes the whole range beyond limit (channel = %s)",
  async (channel) => {
    const { owner, post } = await setup();
    const roots = [await post(), await post(), await post(), await post()];
    for (const from of [roots[1]!.id, Number(roots[1]!.id)]) {
      const newest = await owner.query(api.board.threads, {
        board,
        channel,
        order: "posted",
        from,
        limit: 1,
      });
      expect(newest.threads.map((t) => t.root.id)).toEqual([
        roots[3]!.id,
        roots[2]!.id,
        roots[1]!.id,
      ]);
      expect(newest.older).toBeNull();
      const range = await owner.query(api.board.threads, {
        board,
        channel,
        order: "posted",
        from,
        before: roots[3]!.id,
        limit: 1,
      });
      expect(range.threads.map((t) => t.root.id)).toEqual([roots[2]!.id, roots[1]!.id]);
      expect(range.older).toBeNull();
    }
  },
);

test.each(["activity" as const, undefined])(
  "from without posted order fails with invalid_request (order = %s)",
  async (order) => {
    const { owner } = await setup();
    await expect(owner.query(api.board.threads, { board, order, from: "1" })).rejects.toMatchObject(
      {
        data: { code: "invalid_request" },
      },
    );
  },
);

test.each(["12:34", "abc", 0, "0", 1.5, "", " ", -1, Number.MAX_SAFE_INTEGER + 1])(
  "posted from %s fails with invalid_request",
  async (from) => {
    const { owner } = await setup();
    await expect(
      owner.query(api.board.threads, { board, order: "posted", from }),
    ).rejects.toMatchObject({
      data: { code: "invalid_request" },
    });
  },
);
