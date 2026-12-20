// Load-test people (lib/people.ts listedOn): the people of the load-test board `load` are listed
// only there. On any other board they are not in mention suggestions, pickers, everyone channels,
// "Limit to members", adding members or @mentions, and Settings -> People and board.actors never
// list them. Their emails are covered in invites.test.ts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import type { Board } from "./db/rows";
import { sql } from "./db/sql";
import { BoardError } from "./lib/errors";
import { isUndeliverable, LOAD_TEST_DOMAIN } from "./lib/people";
import { READS_EPOCH_MS } from "./lib/readState";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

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

/** Adds a load-test person of `board` with one agent profile, as the load-board seed does. */
async function addLoadPerson(t: Test, handle: string, board: string, agent: string) {
  await t.run(async (db) => {
    const { id } = await db.one<Board>(sql`select * from boards where key = ${board}`);
    const now = Date.now();
    await db.insert("people", {
      authUserId: `load-test-${handle}`,
      email: `${handle}@${LOAD_TEST_DOMAIN}`,
      name: `Load ${handle}`,
      handle,
      role: "member",
      createdAt: now - 120_000,
      disabledAt: null,
      loadBoardId: id,
    });
    for (const [actor, profile, actorHandle, kind] of [
      [`user:${handle}`, null, handle, "person"],
      [`user:${handle}+${agent}`, agent, agent, "agent"],
    ] as const) {
      await db.insert("actors", {
        actor,
        principal: `user:${handle}`,
        profile,
        handle: actorHandle,
        kind,
        firstSeenAt: now - 120_000,
        lastSeenAt: now,
      });
    }
  });
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  await addBoard(t, "load");
  const toan = await addPerson(t, "toan", "owner", "Toan Nguyen");
  const ana = await addPerson(t, "ana", "member", "Ana");
  await addLoadPerson(t, "lt-0001", "load", "ltbot-01");
  return { t, toan, ana };
}

const actorsOf = (rows: Array<{ actor: string }>) => rows.map((r) => r.actor);

test("Settings -> People and board.actors never list load-test people", async () => {
  const { toan, ana } = await setup();
  for (const who of [toan, ana]) {
    const handles = (await who.query(api.people.list, {})).map((p) => p.handle);
    expect(handles.toSorted()).toEqual(["ana", "toan"]);
  }
  const actors = actorsOf(await ana.query(api.board.actors, {}));
  expect(actors.toSorted()).toEqual(["user:ana", "user:toan"]);
});

test("mentionables lists load-test people and their agents only on their own board", async () => {
  const { ana } = await setup();
  const real = ["user:ana", "user:toan"];
  // No board (the call every client made before the argument existed) and `main`: real people only.
  expect(actorsOf(await ana.query(api.board.mentionables, {}))).toEqual(real);
  expect(actorsOf(await ana.query(api.board.mentionables, { board: "main" }))).toEqual(real);
  // `load`: its load-test person and agent too, beside the real people.
  expect(actorsOf(await ana.query(api.board.mentionables, { board: "load" }))).toEqual([
    "user:ana",
    "user:lt-0001",
    "user:toan",
    "user:lt-0001+ltbot-01",
  ]);
  expect(await codeOf(ana.query(api.board.mentionables, { board: "nope" }))).toBe(
    "board_not_found",
  );
});

test("everyone channels count load-test people only on their own board", async () => {
  const { t, toan, ana } = await setup();
  for (const board of ["main", "load"]) {
    await toan.mutation(api.board.createChannel, { board, path: "general" });
  }
  const handles = async (board: string) =>
    (await ana.query(api.board.channelMembers, { board, path: "general" }))?.members.map(
      (m) => m.handle,
    );
  const count = async (board: string) =>
    (await ana.query(api.board.channelInfo, { board, path: "general" }))?.membership.memberCount;
  expect(await handles("main")).toEqual(["ana", "toan"]);
  expect(await count("main")).toBe(2);
  expect(await handles("load")).toEqual(["ana", "lt-0001", "toan"]);
  expect(await count("load")).toBe(3);

  // "Limit to members" adds rows only for the people listed on the board.
  for (const board of ["main", "load"]) {
    await toan.mutation(api.board.updateChannel, { board, path: "general", limitToMembers: true });
  }
  const rows = await t.run(
    async (db) =>
      await db.many<{ key: string; principal: string }>(
        sql`select b.key, m.principal from channel_members m join boards b on b.id = m.board_id
            order by b.key, m.principal`,
      ),
  );
  expect(rows.map((r) => `${r.key} ${r.principal}`)).toEqual([
    "load user:ana",
    "load user:lt-0001",
    "load user:toan",
    "main user:ana",
    "main user:toan",
  ]);
});

test("adding a load-test person to a channel off their board is No person", async () => {
  const { t, toan } = await setup();
  for (const board of ["main", "load"]) {
    await toan.mutation(api.board.createChannel, { board, path: "team", visibility: "private" });
  }
  const add = (board: string) =>
    toan.mutation(api.board.addMembers, { board, path: "team", members: ["user:lt-0001"] });
  await expect(add("main")).rejects.toThrow("No person @lt-0001.");
  expect((await add("load")).added).toEqual(["user:lt-0001"]);
  const rows = await t.run(
    async (db) =>
      await db.many<{ principal: string }>(
        sql`select principal from channel_members where principal = 'user:lt-0001'`,
      ),
  );
  expect(rows).toHaveLength(1);
});

test("mentions of a load-test person are plain text off their board", async () => {
  const { t, ana } = await setup();
  const text = "Hi @lt-0001 and @[user:lt-0001] and @ltbot-01";
  const onMain = await ana.mutation(api.board.post, { board: "main", channel: "general", text });
  expect(onMain.message.mentions).toEqual([]);
  expect(onMain.message.text).toBe(text);
  const onLoad = await ana.mutation(api.board.post, { board: "load", channel: "general", text });
  expect(onLoad.message.mentions.toSorted()).toEqual(["user:lt-0001", "user:lt-0001+ltbot-01"]);
  const rows = await t.run(
    async (db) =>
      await db.many<{ key: string; actor: string }>(
        sql`select b.key, m.actor from mentions m join boards b on b.id = m.board_id
            order by m.actor`,
      ),
  );
  expect(rows.map((r) => `${r.key} ${r.actor}`)).toEqual([
    "load user:lt-0001",
    "load user:lt-0001+ltbot-01",
  ]);
});

test("owners cannot change a load-test person's role, access or name", async () => {
  const { toan } = await setup();
  const managed = "Load-test people are managed by the load-board script.";
  await expect(
    toan.mutation(api.people.setRole, { handle: "lt-0001", role: "owner" }),
  ).rejects.toThrow(managed);
  await expect(
    toan.mutation(api.people.setDisabled, { handle: "lt-0001", disabled: true }),
  ).rejects.toThrow(managed);
  await expect(
    toan.mutation(api.people.setName, { principal: "user:lt-0001", name: "Someone" }),
  ).rejects.toThrow(managed);
});

test("the people_load_email check ties a load-test person to an .invalid address", async () => {
  const { t } = await setup();
  await expect(
    t.run(async (db) => {
      await db.exec(sql`update people set email = 'lt-0001@example.com' where handle = 'lt-0001'`);
    }),
  ).rejects.toThrow(/people_load_email/);
  await expect(
    t.run(async (db) => {
      await db.exec(
        sql`update people set load_board_id = (select id from boards where key = 'load')
            where handle = 'ana'`,
      );
    }),
  ).rejects.toThrow(/people_load_email/);
});

test("isUndeliverable is true for every address under .invalid", () => {
  expect(isUndeliverable("lt-0001@load.invalid")).toBe(true);
  expect(isUndeliverable("x@other.INVALID")).toBe(true);
  expect(isUndeliverable("ana@example.com")).toBe(false);
  expect(isUndeliverable("ana@invalid.example.com")).toBe(false);
});
