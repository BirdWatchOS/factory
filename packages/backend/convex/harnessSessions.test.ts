// Chat sessions: each person sees only their own, input rules, and the newest-first list.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { addPerson, newTest } from "./test.setup";

const START = Date.UTC(2026, 11, 14, 9, 0, 0);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A lowercase UUID that no session has. */
const UNUSED = "00000000-0000-4000-8000-000000000009";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
});

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof ConvexError) return (error.data as { code: string }).code;
    throw error;
  }
}

async function setup() {
  const t = newTest();
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  return { t, toan, ana };
}

test("a new session gets a new lowercase UUID and records its sandbox, conversation and owner", async () => {
  const { ana } = await setup();
  const id = await ana.mutation(api.harnessSessions.create, { title: "Fix the build" });
  expect(id).toMatch(UUID);
  const row = await ana.query(api.harnessSessions.get, { sessionId: id });
  expect(row).toEqual({
    sessionId: id,
    title: "Fix the build",
    sandboxName: `factory-chat-${id}`,
    conversationId: id,
    owner: "user:ana",
    createdAt: expect.any(Number),
    lastTurnAt: row?.createdAt,
  });
  // convex-test may move the clock a millisecond to keep creation times apart.
  expect(row!.createdAt - START).toBeLessThan(10);
  expect(await ana.query(api.harnessSessions.get, { sessionId: UNUSED })).toBeNull();

  const other = await ana.mutation(api.harnessSessions.create, { title: "Fix the build" });
  expect(other).toMatch(UUID);
  expect(other).not.toBe(id);
});

test("only the owner sees or touches a session, even a board owner cannot", async () => {
  const { toan, ana } = await setup();
  const id = await ana.mutation(api.harnessSessions.create, { title: "Ana's chat" });
  expect(await toan.query(api.harnessSessions.get, { sessionId: id })).toBeNull();
  expect(await toan.query(api.harnessSessions.list, {})).toEqual([]);
  expect(await codeOf(toan.mutation(api.harnessSessions.touch, { sessionId: id }))).toBe(
    "not_found",
  );
  expect(await codeOf(ana.mutation(api.harnessSessions.touch, { sessionId: UNUSED }))).toBe(
    "not_found",
  );
  expect((await ana.query(api.harnessSessions.get, { sessionId: id }))?.title).toBe("Ana's chat");
});

test("someone who is not signed in gets unauthorized", async () => {
  const { t } = await setup();
  expect(await codeOf(t.query(api.harnessSessions.list, {}))).toBe("unauthorized");
  expect(await codeOf(t.query(api.harnessSessions.get, { sessionId: UNUSED }))).toBe(
    "unauthorized",
  );
  expect(await codeOf(t.mutation(api.harnessSessions.create, { title: "Hi" }))).toBe(
    "unauthorized",
  );
});

test("a title is trimmed, kept to one line and cut at 120 characters", async () => {
  const { ana } = await setup();
  const titleOf = async (title: string) => {
    const sessionId = await ana.mutation(api.harnessSessions.create, { title });
    return (await ana.query(api.harnessSessions.get, { sessionId }))?.title;
  };
  expect(await codeOf(ana.mutation(api.harnessSessions.create, { title: "  \n\t " }))).toBe(
    "invalid_request",
  );
  expect(await ana.query(api.harnessSessions.list, {})).toEqual([]);

  expect(await titleOf("  Fix the build \n")).toBe("Fix the build");
  const long = (await titleOf(`${"a".repeat(119)}😀😀 tail`)) ?? "";
  expect(Array.from(long)).toHaveLength(120);
  expect(long).toBe(`${"a".repeat(119)}😀`);
  expect(await titleOf("First line\nsecond line")).toBe("First line second line");
});

test("list puts the newest turn first, and touch moves a session to the top", async () => {
  const { ana } = await setup();
  const ids: string[] = [];
  for (let n = 1; n <= 3; n++) {
    ids.push(await ana.mutation(api.harnessSessions.create, { title: `Chat ${n}` }));
    vi.setSystemTime(Date.now() + 1_000);
  }
  const first = ids[0]!;
  const order = async () => (await ana.query(api.harnessSessions.list, {})).map((s) => s.title);
  expect(await order()).toEqual(["Chat 3", "Chat 2", "Chat 1"]);

  const before = await ana.query(api.harnessSessions.get, { sessionId: first });
  await ana.mutation(api.harnessSessions.touch, { sessionId: first });
  expect(await order()).toEqual(["Chat 1", "Chat 3", "Chat 2"]);
  const touched = await ana.query(api.harnessSessions.get, { sessionId: first });
  expect(touched?.createdAt).toBe(before?.createdAt);
  expect(touched!.lastTurnAt).toBeGreaterThan(before!.lastTurnAt);
});

test("list returns at most 100 sessions, the newest ones", async () => {
  const { ana } = await setup();
  for (let n = 1; n <= 101; n++) {
    await ana.mutation(api.harnessSessions.create, { title: `Chat ${n}` });
    vi.setSystemTime(Date.now() + 1_000);
  }
  const rows = await ana.query(api.harnessSessions.list, {});
  expect(rows).toHaveLength(100);
  expect(rows[0]?.title).toBe("Chat 101");
  expect(rows.at(-1)?.title).toBe("Chat 2");
});
