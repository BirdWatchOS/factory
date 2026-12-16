// Chat sessions: each person sees only their own, input rules, the newest-first list, and the
// host, model and auth method each one keeps.
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, publicFunction } from "./api";
import { loadMigrations, migrate } from "./db/migrate";
import { sql } from "./db/sql";
import { BoardError } from "./lib/errors";
import { peopleTopic } from "./realtime";
import { addPerson, newTest } from "./test/setup";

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
    if (error instanceof BoardError) return error.data.code;
    throw error;
  }
}

async function setup() {
  const t = await newTest();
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
    continueLimit: 3,
    host: "sandbox",
    machineId: null,
    harness: "claude-code",
    modelProvider: "anthropic",
    model: null,
    authMethod: "api_key",
  });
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

test("the browser cannot create a session: only the chat route, which checks the model, can", () => {
  expect(publicFunction("harnessSessions.create")).toBeNull();
  for (const name of ["get", "list", "setContinueLimit"]) {
    expect(publicFunction(`harnessSessions.${name}`)).not.toBeNull();
  }
  for (const name of ["continueSettings", "touchFromWorkflow"]) {
    expect(publicFunction(`harnessSessions.${name}`)).toBeNull();
  }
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

test("the owner sets the continue limit, 0 to 10; anyone else gets not_found", async () => {
  const { t, toan, ana } = await setup();
  const id = await ana.mutation(api.harnessSessions.create, { title: "Long job" });
  const limitOf = async () =>
    (await ana.query(api.harnessSessions.get, { sessionId: id }))?.continueLimit;

  expect(
    await ana.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit: 0 }),
  ).toBe(null);
  expect(await limitOf()).toBe(0);
  await ana.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit: 10 });
  expect(await limitOf()).toBe(10);
  expect((await ana.query(api.harnessSessions.list, {}))[0]?.continueLimit).toBe(10);
  // The person's other tabs fetch the session again.
  expect(t.published.at(-1)?.channels).toEqual([peopleTopic()]);

  for (const limit of [-1, 11, 2.5]) {
    expect(
      await codeOf(ana.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit })),
    ).toBe("invalid_request");
  }
  expect(
    await codeOf(toan.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit: 1 })),
  ).toBe("not_found");
  expect(
    await codeOf(
      ana.mutation(api.harnessSessions.setContinueLimit, { sessionId: UNUSED, limit: 1 }),
    ),
  ).toBe("not_found");
  expect(
    await codeOf(t.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit: 1 })),
  ).toBe("unauthorized");
  expect(await limitOf()).toBe(10);
});

test("the database refuses a continue limit outside 0 to 10", async () => {
  const { t, ana } = await setup();
  const id = await ana.mutation(api.harnessSessions.create, { title: "Long job" });
  await expect(
    t.run((db) =>
      db.exec(sql`update harness_sessions set continue_limit = 11 where session_id = ${id}`),
    ),
  ).rejects.toThrow();
  await expect(
    t.run((db) =>
      db.exec(sql`update harness_sessions set continue_limit = -1 where session_id = ${id}`),
    ),
  ).rejects.toThrow();
});

test("the workflow reads the owner and continue limit and records a turn without a person", async () => {
  const { t, ana } = await setup();
  const id = await ana.mutation(api.harnessSessions.create, { title: "Long job" });
  await ana.mutation(api.harnessSessions.setContinueLimit, { sessionId: id, limit: 5 });

  expect(await t.query(api.harnessSessions.continueSettings, { sessionId: id })).toEqual({
    owner: "user:ana",
    continueLimit: 5,
  });
  expect(await t.query(api.harnessSessions.continueSettings, { sessionId: UNUSED })).toBeNull();

  const before = await ana.query(api.harnessSessions.get, { sessionId: id });
  vi.setSystemTime(START + 60_000);
  expect(await t.mutation(api.harnessSessions.touchFromWorkflow, { sessionId: id })).toBeNull();
  const after = await ana.query(api.harnessSessions.get, { sessionId: id });
  expect(after?.lastTurnAt).toBe(START + 60_000);
  expect(after?.createdAt).toBe(before?.createdAt);
  expect(await t.mutation(api.harnessSessions.touchFromWorkflow, { sessionId: UNUSED })).toBeNull();
});

/** Ana's machine, added by Toan (role owner), and Toan's own. */
async function withMachines() {
  const s = await setup();
  const anas = await s.toan.mutation(api.machines.create, { name: "Ana's box", owner: "user:ana" });
  const toans = await s.toan.mutation(api.machines.create, { name: "Toan's box" });
  return { ...s, anas, toans };
}

test("a session on the caller's own machine keeps its host, machine, model and auth method", async () => {
  const { ana, anas } = await withMachines();
  const id = await ana.mutation(api.harnessSessions.create, {
    title: "On my machine",
    host: "machine",
    machineId: anas,
    model: "opus",
    authMethod: "subscription",
  });
  expect(await ana.query(api.harnessSessions.get, { sessionId: id })).toMatchObject({
    sessionId: id,
    sandboxName: null,
    host: "machine",
    machineId: anas,
    harness: "claude-code",
    modelProvider: "anthropic",
    model: "opus",
    authMethod: "subscription",
  });

  // The API key is the default auth method on a machine too.
  const keyed = await ana.mutation(api.harnessSessions.create, {
    title: "With the API key",
    host: "machine",
    machineId: anas,
    model: "claude-opus-4-5[1m]",
  });
  expect(await ana.query(api.harnessSessions.get, { sessionId: keyed })).toMatchObject({
    host: "machine",
    authMethod: "api_key",
    model: "claude-opus-4-5[1m]",
  });
  expect((await ana.query(api.harnessSessions.list, {})).map((s) => s.host)).toEqual([
    "machine",
    "machine",
  ]);
});

test("another person's machine is refused, by create and by the foreign key", async () => {
  const { t, toan, ana, anas, toans } = await withMachines();
  const onMachine = (machineId: string) => ({ title: "Chat", host: "machine" as const, machineId });
  // Not even a role owner may run a chat on someone else's machine.
  expect(await codeOf(toan.mutation(api.harnessSessions.create, onMachine(anas)))).toBe(
    "not_found",
  );
  expect(await codeOf(ana.mutation(api.harnessSessions.create, onMachine(toans)))).toBe(
    "not_found",
  );
  expect(await codeOf(ana.mutation(api.harnessSessions.create, onMachine(UNUSED)))).toBe(
    "not_found",
  );
  for (const machineId of [undefined, null, ""]) {
    expect(
      await codeOf(
        ana.mutation(api.harnessSessions.create, { title: "Chat", host: "machine", machineId }),
      ),
    ).toBe("invalid_request");
  }
  expect(await ana.query(api.harnessSessions.list, {})).toEqual([]);

  // Postgres refuses it too, on insert and when a session's owner changes.
  await expect(
    t.run((db) =>
      db.insert("harness_sessions", {
        sessionId: UNUSED,
        owner: "user:toan",
        title: "Sneaky",
        sandboxName: null,
        conversationId: UNUSED,
        createdAt: START,
        lastTurnAt: START,
        continueLimit: 3,
        host: "machine",
        machineId: anas,
        harness: "claude-code",
        modelProvider: "anthropic",
        model: null,
        authMethod: "api_key",
      }),
    ),
  ).rejects.toThrow();
  const id = await ana.mutation(api.harnessSessions.create, onMachine(anas));
  await expect(
    t.run((db) =>
      db.exec(sql`update harness_sessions set owner = 'user:toan' where session_id = ${id}`),
    ),
  ).rejects.toThrow();
});

test("a deleted machine takes no new sessions", async () => {
  const { t, ana, anas } = await withMachines();
  const before = await ana.mutation(api.harnessSessions.create, {
    title: "Before",
    host: "machine",
    machineId: anas,
  });
  await t.mutation(api.machines.markDeleted, { machineId: anas });
  expect(
    await codeOf(
      ana.mutation(api.harnessSessions.create, {
        title: "After",
        host: "machine",
        machineId: anas,
      }),
    ),
  ).toBe("not_found");
  // The old chat keeps its machine.
  expect((await ana.query(api.harnessSessions.get, { sessionId: before }))?.machineId).toBe(anas);
});

test("a sandbox takes only the API key and no machine, by create and by the check constraints", async () => {
  const { t, ana, anas } = await withMachines();
  for (const args of [
    { title: "Chat", authMethod: "subscription" as const },
    { title: "Chat", host: "sandbox" as const, authMethod: "subscription" as const },
    { title: "Chat", host: "sandbox" as const, machineId: anas },
    { title: "Chat", host: "cloud" as "sandbox" },
    { title: "Chat", authMethod: "oauth" as "api_key" },
  ]) {
    expect(await codeOf(ana.mutation(api.harnessSessions.create, args))).toBe("invalid_request");
  }
  expect(await ana.query(api.harnessSessions.list, {})).toEqual([]);

  const sandbox = await ana.mutation(api.harnessSessions.create, {
    title: "Chat",
    machineId: null,
  });
  const machine = await ana.mutation(api.harnessSessions.create, {
    title: "Chat",
    host: "machine",
    machineId: anas,
  });
  for (const [id, change] of [
    [sandbox, sql`auth_method = 'subscription'`],
    [sandbox, sql`sandbox_name = null`],
    [sandbox, sql`machine_id = ${anas}`],
    [sandbox, sql`host = 'machine'`],
    [machine, sql`sandbox_name = 'factory-chat-x'`],
    [machine, sql`machine_id = null`],
    [machine, sql`host = 'sandbox'`],
    [machine, sql`harness = 'codex'`],
    [machine, sql`model_provider = 'openai'`],
  ] as const) {
    await expect(
      t.run((db) => db.exec(sql`update harness_sessions set ${change} where session_id = ${id}`)),
    ).rejects.toThrow();
  }
});

test("a model is null or a plain model name of 1 to 64 characters", async () => {
  const { ana } = await setup();
  const modelOf = async (model: string | null | undefined) => {
    const sessionId = await ana.mutation(api.harnessSessions.create, { title: "Chat", model });
    return (await ana.query(api.harnessSessions.get, { sessionId }))?.model;
  };
  expect(await modelOf(undefined)).toBeNull();
  expect(await modelOf(null)).toBeNull();
  expect(await modelOf("sonnet")).toBe("sonnet");
  expect(await modelOf("claude-sonnet-4.5_x[1m]")).toBe("claude-sonnet-4.5_x[1m]");
  expect(await modelOf("m".repeat(64))).toBe("m".repeat(64));
  for (const model of ["", "op us", "opus\n", "m".repeat(65), "opus;rm", "ópus"]) {
    expect(await codeOf(ana.mutation(api.harnessSessions.create, { title: "Chat", model }))).toBe(
      "invalid_request",
    );
  }
});

test("sessions from before machines read back as sandbox sessions with the API key", async () => {
  // A database at 0002 with one session, then 0003_machines.sql applied over it.
  const db = new PGlite({ parsers: { 20: (value: string) => Number(value) } });
  const target = {
    exec: async (text: string) => {
      await db.exec(text);
    },
    rows: async (text: string) => (await db.query<Record<string, unknown>>(text)).rows,
  };
  const all = await loadMigrations();
  await migrate(
    target,
    all.filter((m) => m.name < "0003_"),
  );
  await db.exec(`insert into harness_sessions
    (session_id, owner, title, sandbox_name, conversation_id, created_at, last_turn_at)
    values ('${UNUSED}', 'user:ana', 'Old chat', 'factory-chat-${UNUSED}', '${UNUSED}', 1, 1)`);
  expect(
    await migrate(
      target,
      all.filter((m) => m.name <= "0003_machines.sql"),
    ),
  ).toEqual(["0003_machines.sql"]);
  const rows = await target.rows(
    "select host, machine_id, harness, model_provider, model, auth_method, sandbox_name from harness_sessions",
  );
  expect(rows).toEqual([
    {
      host: "sandbox",
      machine_id: null,
      harness: "claude-code",
      model_provider: "anthropic",
      model: null,
      auth_method: "api_key",
      sandbox_name: `factory-chat-${UNUSED}`,
    },
  ]);
  await db.close();

  // A row written without the new columns reads back the same way through the API.
  const { t, ana } = await setup();
  await t.run((tx) =>
    tx.exec(sql`insert into harness_sessions
      (session_id, owner, title, sandbox_name, conversation_id, created_at, last_turn_at)
      values (${UNUSED}, 'user:ana', 'Old chat', ${`factory-chat-${UNUSED}`}, ${UNUSED}, 1, 1)`),
  );
  expect(await ana.query(api.harnessSessions.get, { sessionId: UNUSED })).toMatchObject({
    sandboxName: `factory-chat-${UNUSED}`,
    host: "sandbox",
    machineId: null,
    harness: "claude-code",
    modelProvider: "anthropic",
    model: null,
    authMethod: "api_key",
    continueLimit: 3,
  });
});
