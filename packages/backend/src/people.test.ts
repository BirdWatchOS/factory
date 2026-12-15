// People: names, disabling, and agent profiles.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import * as boardApi from "./boardApi";
import type { Actor } from "./db/rows";
import { sql } from "./db/sql";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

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
    if (error instanceof BoardError) return error.data.code;
    throw error;
  }
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  return { t, toan, ana };
}

test("you can rename yourself; the new name shows everywhere it is read", async () => {
  const { toan, ana } = await setup();
  await ana.mutation(api.people.setName, { name: "  Ana Lima  " });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana Lima");
  expect((await toan.query(api.people.list, {})).find((p) => p.handle === "ana")?.name).toBe(
    "Ana Lima",
  );
  expect(
    (await toan.query(api.board.mentionables, {})).find((r) => r.actor === "user:ana")?.name,
  ).toBe("Ana Lima");
  // Naming yourself by principal works too.
  await ana.mutation(api.people.setName, { name: "Ana", principal: "user:ana" });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana");
});

test("an owner renames someone else; a member cannot", async () => {
  const { toan, ana } = await setup();
  await toan.mutation(api.people.setName, { name: "Ana B", principal: "user:ana" });
  expect((await ana.query(api.board.me, {}))?.name).toBe("Ana B");
  expect(
    await codeOf(ana.mutation(api.people.setName, { name: "Boss", principal: "user:toan" })),
  ).toBe("forbidden");
  expect((await toan.query(api.board.me, {}))?.name).toBe("Toan");
  expect(await codeOf(ana.mutation(api.people.setName, { name: "   " }))).toBe("invalid_request");
  expect(await codeOf(ana.mutation(api.people.setName, { name: "x".repeat(101) }))).toBe(
    "invalid_request",
  );
  expect(
    await codeOf(toan.mutation(api.people.setName, { name: "Nobody", principal: "user:nobody" })),
  ).toBe("not_found");
  expect(
    await codeOf(toan.mutation(api.people.setName, { name: "CI", principal: "service:ci" })),
  ).toBe("invalid_request");
});

/** A person token for this handle, as Settings > Tokens makes. */
async function personToken(t: Test, handle: string): Promise<string> {
  const token = `fpt_test-token-${handle}`;
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "laptop",
      principal: `user:${handle}`,
      hash: sha256Hex(token),
      hint: token.slice(-4),
      can: null,
      createdBy: `user:${handle}`,
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

test("an agent profile cannot take a person's handle", async () => {
  const { t } = await setup();
  const token = await personToken(t, "ana");
  const post = (profile: string) =>
    t.mutation(boardApi.post, {
      auth: { token, profile },
      board,
      channel: "general",
      text: "Hello",
    });
  expect(await codeOf(post("toan"))).toBe("conflict");
  expect(await codeOf(post("Toan"))).toBe("conflict");
  await post("claude");
  const actors = await t.run(async (db) => await db.many<Actor>(sql`select * from actors`));
  expect(actors.filter((a) => a.handle === "toan")).toHaveLength(1);
  // @toan still names exactly one actor.
  const { warnings } = await t.mutation(boardApi.post, {
    auth: { token, profile: null },
    board,
    channel: "general",
    text: "@toan look",
  });
  expect(warnings).toEqual([]);
});

test("a principal has at most 20 agent profiles; existing ones keep working", async () => {
  const { t } = await setup();
  const token = await personToken(t, "ana");
  const post = (profile: string) =>
    t.mutation(boardApi.post, {
      auth: { token, profile },
      board,
      channel: "general",
      text: `From ${profile}`,
    });
  for (let i = 1; i <= 20; i++) await post(`agent${i}`);
  expect(await codeOf(post("agent21"))).toBe("too_large");
  await post("agent7");
  const profiles = await t.run(
    async (db) => await db.many<Actor>(sql`select * from actors where principal = 'user:ana'`),
  );
  expect(profiles.filter((a) => a.profile !== null)).toHaveLength(20);
});
