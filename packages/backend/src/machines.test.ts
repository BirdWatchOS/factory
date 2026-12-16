// Machines: only role owners add them, one live machine per person, who sees and renames them,
// and what server code reads about them.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, publicFunction } from "./api";
import { sql } from "./db/sql";
import { BoardError } from "./lib/errors";
import { peopleTopic } from "./realtime";
import { addPerson, newTest, type Test } from "./test/setup";

const START = Date.UTC(2026, 11, 15, 9, 0, 0);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A lowercase UUID that no machine has. */
const UNUSED = "00000000-0000-4000-8000-000000000009";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  // The defaults, whatever the shell running the tests has set.
  vi.stubEnv("MACHINE_NAME_PREFIX", "");
  vi.stubEnv("GCP_ZONE", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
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
  const toan = await addPerson(t, "toan", "owner", "Toan");
  const ana = await addPerson(t, "ana", "member", "Ana");
  const bo = await addPerson(t, "bo", "member", "Bo");
  return { t, toan, ana, bo };
}

async function machineCount(t: Test): Promise<number> {
  return await t.run(
    async (db) => (await db.one<{ n: number }>(sql`select count(*)::int as n from machines`)).n,
  );
}

test("only role owners add machines, and the owner defaults to the caller", async () => {
  const { t, toan, ana } = await setup();
  expect(await codeOf(ana.mutation(api.machines.create, { name: "Ana's box" }))).toBe("forbidden");
  expect(
    await codeOf(ana.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" })),
  ).toBe("forbidden");
  expect(await codeOf(t.mutation(api.machines.create, { name: "Box" }))).toBe("unauthorized");
  expect(await machineCount(t)).toBe(0);

  const id = await toan.mutation(api.machines.create, { name: "  Toan's box \n" });
  expect(id).toMatch(UUID);
  expect(t.published.at(-1)?.channels).toEqual([peopleTopic()]);
  expect(await toan.query(api.machines.get, { machineId: id })).toEqual({
    machineId: id,
    name: "Toan's box",
    owner: "user:toan",
    ownerName: "Toan",
    machineProvider: "google-cloud",
    instance: `factory-m-${id}`,
    zone: "us-central1-a",
    createdAt: START,
    deletedAt: null,
  });
  expect(await t.query(api.machines.forHost, { machineId: id })).toEqual({
    machineId: id,
    owner: "user:toan",
    name: "Toan's box",
    instance: `factory-m-${id}`,
    zone: "us-central1-a",
    machineProvider: "google-cloud",
    secretVersion: 1,
    enrolledAt: null,
    deletedAt: null,
  });
  const createdBy = await t.run(
    async (db) =>
      (
        await db.one<{ createdBy: string }>(
          sql`select created_by from machines where machine_id = ${id}`,
        )
      ).createdBy,
  );
  expect(createdBy).toBe("user:toan");
});

test("an owner adds a machine for another active person, and only for a person", async () => {
  const { t, toan, ana } = await setup();
  await t.run((db) => db.exec(sql`update people set disabled_at = 1 where handle = 'bo'`));
  for (const owner of ["user:bo", "user:nobody", "service:ci", "toan"]) {
    expect(await codeOf(toan.mutation(api.machines.create, { name: "Box", owner }))).toBe(
      "not_found",
    );
  }
  expect(await machineCount(t)).toBe(0);

  const id = await toan.mutation(api.machines.create, { name: "Ana's box", owner: " user:ana " });
  const machine = await ana.query(api.machines.get, { machineId: id });
  expect(machine?.owner).toBe("user:ana");
  expect(machine?.ownerName).toBe("Ana");
  expect((await ana.query(api.machines.list, {})).map((m) => m.machineId)).toEqual([id]);
});

test("a person has at most one live machine; after markDeleted they can get a new one", async () => {
  const { t, toan, ana } = await setup();
  const first = await toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" });
  expect(
    await codeOf(toan.mutation(api.machines.create, { name: "Second", owner: "user:ana" })),
  ).toBe("conflict");
  // Postgres refuses a second live machine too.
  await expect(
    t.run((db) =>
      db.insert("machines", {
        machineId: UNUSED,
        owner: "user:ana",
        name: "Sneaky",
        machineProvider: "google-cloud",
        instance: `factory-m-${UNUSED}`,
        zone: "us-central1-a",
        secretVersion: 1,
        enrolledAt: null,
        createdBy: "user:toan",
        createdAt: START,
        deletedAt: null,
      }),
    ),
  ).rejects.toThrow();
  // Another person may still get one.
  expect(await toan.mutation(api.machines.create, { name: "Toan's box" })).toMatch(UUID);

  vi.setSystemTime(START + 60_000);
  const published = t.published.length;
  expect(await t.mutation(api.machines.markDeleted, { machineId: first })).toBeNull();
  expect(t.published.slice(published).map((p) => p.channels)).toEqual([[peopleTopic()]]);
  vi.setSystemTime(START + 120_000);
  await t.mutation(api.machines.markDeleted, { machineId: first });
  expect((await ana.query(api.machines.get, { machineId: first }))?.deletedAt).toBe(START + 60_000);
  expect(await ana.query(api.machines.list, {})).toEqual([]);

  const second = await toan.mutation(api.machines.create, {
    name: "Ana's new box",
    owner: "user:ana",
  });
  expect(second).not.toBe(first);
  expect((await ana.query(api.machines.list, {})).map((m) => m.name)).toEqual(["Ana's new box"]);
  expect((await t.query(api.machines.forHost, { machineId: first }))?.deletedAt).toBe(
    START + 60_000,
  );
});

test("get, list and rename: the machine's owner and role owners; anyone else gets null or not_found", async () => {
  const { t, toan, ana, bo } = await setup();
  const mine = await toan.mutation(api.machines.create, { name: "Toan's box" });
  vi.setSystemTime(START + 1_000);
  const anas = await toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" });

  // A role owner sees every live machine, oldest first, with its owner's name.
  expect(
    (await toan.query(api.machines.list, {})).map((m) => [m.machineId, m.owner, m.ownerName]),
  ).toEqual([
    [mine, "user:toan", "Toan"],
    [anas, "user:ana", "Ana"],
  ]);
  expect((await ana.query(api.machines.list, {})).map((m) => m.machineId)).toEqual([anas]);
  expect(await ana.query(api.machines.get, { machineId: mine })).toBeNull();
  expect(await bo.query(api.machines.list, {})).toEqual([]);
  expect(await bo.query(api.machines.get, { machineId: anas })).toBeNull();
  expect(await ana.query(api.machines.get, { machineId: UNUSED })).toBeNull();
  expect(await codeOf(t.query(api.machines.list, {}))).toBe("unauthorized");
  expect(await codeOf(t.query(api.machines.get, { machineId: anas }))).toBe("unauthorized");

  expect(await codeOf(bo.mutation(api.machines.rename, { machineId: anas, name: "Mine" }))).toBe(
    "not_found",
  );
  expect(await codeOf(ana.mutation(api.machines.rename, { machineId: mine, name: "Mine" }))).toBe(
    "not_found",
  );
  expect(await codeOf(ana.mutation(api.machines.rename, { machineId: UNUSED, name: "Mine" }))).toBe(
    "not_found",
  );
  expect(await ana.mutation(api.machines.rename, { machineId: anas, name: "Ana's laptop" })).toBe(
    null,
  );
  expect((await ana.query(api.machines.get, { machineId: anas }))?.name).toBe("Ana's laptop");
  await toan.mutation(api.machines.rename, { machineId: anas, name: "Ana's VM" });
  expect((await ana.query(api.machines.get, { machineId: anas }))?.name).toBe("Ana's VM");
  expect(t.published.at(-1)?.channels).toEqual([peopleTopic()]);

  // A deleted machine still shows to its owner, but cannot be renamed.
  await t.mutation(api.machines.markDeleted, { machineId: anas });
  expect((await ana.query(api.machines.get, { machineId: anas }))?.deletedAt).toBe(START + 1_000);
  expect((await toan.query(api.machines.get, { machineId: anas }))?.name).toBe("Ana's VM");
  expect(await codeOf(ana.mutation(api.machines.rename, { machineId: anas, name: "Again" }))).toBe(
    "not_found",
  );
});

test("a machine name is trimmed, one line and 1 to 60 characters", async () => {
  const { toan } = await setup();
  expect(await codeOf(toan.mutation(api.machines.create, { name: " \n\t " }))).toBe(
    "invalid_request",
  );
  expect(await codeOf(toan.mutation(api.machines.create, { name: "a".repeat(61) }))).toBe(
    "invalid_request",
  );
  const id = await toan.mutation(api.machines.create, { name: "😀".repeat(60) });
  const nameOf = async (name: string) => {
    await toan.mutation(api.machines.rename, { machineId: id, name });
    return (await toan.query(api.machines.get, { machineId: id }))?.name;
  };
  expect(await nameOf("First line\nsecond line")).toBe("First line second line");
  expect(await nameOf(`  ${"b".repeat(60)}  `)).toBe("b".repeat(60));
  expect(
    await codeOf(toan.mutation(api.machines.rename, { machineId: id, name: "c".repeat(61) })),
  ).toBe("invalid_request");
  expect(await codeOf(toan.mutation(api.machines.rename, { machineId: id, name: "" }))).toBe(
    "invalid_request",
  );
});

test("MACHINE_NAME_PREFIX and GCP_ZONE set the instance name and zone; bad values are refused", async () => {
  const { t, toan, ana } = await setup();
  vi.stubEnv("MACHINE_NAME_PREFIX", "factory-dev-m-");
  vi.stubEnv("GCP_ZONE", "europe-west4-b");
  const id = await toan.mutation(api.machines.create, { name: "Dev box" });
  expect(await t.query(api.machines.forHost, { machineId: id })).toMatchObject({
    instance: `factory-dev-m-${id}`,
    zone: "europe-west4-b",
  });

  for (const prefix of ["Factory-", "9-", "factory-machine-", "a_b"]) {
    vi.stubEnv("MACHINE_NAME_PREFIX", prefix);
    await expect(
      toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" }),
    ).rejects.toThrow(/MACHINE_NAME_PREFIX/);
  }
  vi.stubEnv("MACHINE_NAME_PREFIX", "");
  vi.stubEnv("GCP_ZONE", "us-central1-a/../x");
  await expect(
    toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" }),
  ).rejects.toThrow(/GCP_ZONE/);
  expect(await ana.query(api.machines.list, {})).toEqual([]);
});

test("server code reads machines with forHost and live, and records enrolment", async () => {
  const { t, toan } = await setup();
  const mine = await toan.mutation(api.machines.create, { name: "Toan's box" });
  vi.setSystemTime(START + 1_000);
  const anas = await toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" });
  vi.setSystemTime(START + 2_000);
  const bos = await toan.mutation(api.machines.create, { name: "Bo's box", owner: "user:bo" });
  await t.mutation(api.machines.markDeleted, { machineId: bos });

  expect(await t.query(api.machines.forHost, { machineId: UNUSED })).toBeNull();
  expect((await t.query(api.machines.live, {})).map((m) => m.machineId)).toEqual([mine, anas]);
  expect((await t.query(api.machines.live, {}))[1]).toEqual({
    machineId: anas,
    owner: "user:ana",
    name: "Ana's box",
    instance: `factory-m-${anas}`,
    zone: "us-central1-a",
    machineProvider: "google-cloud",
    secretVersion: 1,
    enrolledAt: null,
    deletedAt: null,
  });

  vi.setSystemTime(START + 5_000);
  expect(await t.mutation(api.machines.markEnrolled, { machineId: anas })).toBeNull();
  vi.setSystemTime(START + 9_000);
  await t.mutation(api.machines.markEnrolled, { machineId: anas });
  expect((await t.query(api.machines.forHost, { machineId: anas }))?.enrolledAt).toBe(
    START + 5_000,
  );
  expect(await t.mutation(api.machines.markEnrolled, { machineId: UNUSED })).toBeNull();
  expect(await t.mutation(api.machines.markDeleted, { machineId: UNUSED })).toBeNull();
});

test("recentlyDeleted lists the machines deleted since a time, oldest deletion first", async () => {
  const { t, toan } = await setup();
  const mine = await toan.mutation(api.machines.create, { name: "Toan's box" });
  const anas = await toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" });
  const bos = await toan.mutation(api.machines.create, { name: "Bo's box", owner: "user:bo" });
  // Live machines are never listed.
  expect(await t.query(api.machines.recentlyDeleted, { sinceMs: 0 })).toEqual([]);

  vi.setSystemTime(START + 1_000);
  await t.mutation(api.machines.markDeleted, { machineId: bos });
  vi.setSystemTime(START + 5_000);
  await t.mutation(api.machines.markDeleted, { machineId: anas });

  const deletedSince = async (sinceMs: number) =>
    (await t.query(api.machines.recentlyDeleted, { sinceMs })).map((m) => m.machineId);
  expect(await deletedSince(START)).toEqual([bos, anas]);
  expect(await deletedSince(START + 1_000)).toEqual([bos, anas]);
  expect(await deletedSince(START + 1_001)).toEqual([anas]);
  expect(await deletedSince(START + 5_001)).toEqual([]);
  expect(await deletedSince(0)).not.toContain(mine);
  expect((await t.query(api.machines.recentlyDeleted, { sinceMs: START }))[0]).toEqual({
    machineId: bos,
    owner: "user:bo",
    name: "Bo's box",
    instance: `factory-m-${bos}`,
    zone: "us-central1-a",
    machineProvider: "google-cloud",
    secretVersion: 1,
    enrolledAt: null,
    deletedAt: START + 1_000,
  });
});

test("the browser can call only the person-facing machine functions", () => {
  for (const name of ["create", "list", "get", "rename"]) {
    expect(publicFunction(`machines.${name}`)).not.toBeNull();
  }
  for (const name of ["forHost", "live", "recentlyDeleted", "markEnrolled", "markDeleted"]) {
    expect(publicFunction(`machines.${name}`)).toBeNull();
  }
});
