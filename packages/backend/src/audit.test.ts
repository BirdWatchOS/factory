// The audit log: one row per real admin change, written in the change's own transaction, with the
// request's IP address and browser, and never a secret. Sign-in rows are in auth.test.ts and
// invitation rows in invites.test.ts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as z from "zod";

import { api } from "./api";
import { AUDIT_KEEP_MS, forgetAuditLog } from "./audit";
import type { AuditEntry } from "./db/rows";
import { sql } from "./db/sql";
import {
  type CallOptions,
  internalMutation,
  runAction,
  runMutation,
  type RequestInfo,
} from "./functions";
import { handleBoardApi } from "./http";
import { audit } from "./lib/audit";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { requestInfo } from "./lib/request";
import { getRuntime, setRuntime } from "./runtime";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

const START = Date.UTC(2026, 11, 20, 9, 0, 0);
const FROM: RequestInfo = { ip: "203.0.113.9", userAgent: "test-agent" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("MACHINE_NAME_PREFIX", "");
  vi.stubEnv("GCP_ZONE", "");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Signed in as this person (added by addPerson), from FROM. */
function as(handle: string): CallOptions {
  return { identity: { subject: `auth_${handle}` }, request: FROM };
}

/** Moves the clock a second, so rows read back in the order they were written. */
function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

async function rows(t: Test): Promise<AuditEntry[]> {
  return await t.run(
    async (db) => await db.many<AuditEntry>(sql`select * from audit_log order by at, action`),
  );
}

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
  await addPerson(t, "toan", "owner", "Toan");
  await addPerson(t, "ana", "member", "Ana");
  await addPerson(t, "bo", "member", "Bo");
  return t;
}

test("requestInfo reads the IP address from the same headers as Better Auth, and keeps it whole", () => {
  const info = (headers: Record<string, string>) => requestInfo(new Headers(headers));
  expect(info({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" }).ip).toBe(
    "203.0.113.9",
  );
  expect(info({ "x-forwarded-for": "198.51.100.1" }).ip).toBe("198.51.100.1");
  // A header that holds no valid address is skipped.
  expect(info({ "x-real-ip": "not an ip", "x-forwarded-for": "198.51.100.1" }).ip).toBe(
    "198.51.100.1",
  );
  // A list of addresses is not trusted: any hop could have written the first one.
  expect(info({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }).ip).toBeNull();
  // An IPv6 address is kept whole, not cut to its /64 network as the rate limits count it.
  expect(info({ "x-real-ip": "2001:db8:85a3:1:2:3:4:5" }).ip).toBe("2001:db8:85a3:1:2:3:4:5");
  // No address: null, even in tests, where Better Auth's helper would answer 127.0.0.1.
  expect(info({}).ip).toBeNull();
  expect(info({ "x-real-ip": "203.0.113.9" }).userAgent).toBeNull();
  expect(info({ "user-agent": "x".repeat(2000) }).userAgent).toBe("x".repeat(512));
});

test("each admin change writes one row; a no-op or a refusal writes none", async () => {
  const t = await setup();

  await runMutation(api.people.setRole, { handle: "ana", role: "owner" }, as("toan"));
  await runMutation(api.people.setRole, { handle: "ana", role: "owner" }, as("toan"));
  expect(
    await codeOf(runMutation(api.people.setRole, { handle: "toan", role: "member" }, as("bo"))),
  ).toBe("forbidden");
  tick();
  await runMutation(api.people.setRole, { handle: "ana", role: "member" }, as("toan"));
  tick();
  await runMutation(api.people.setName, { name: "Ana B", principal: "user:ana" }, as("toan"));
  // Renaming yourself is not an admin action.
  await runMutation(api.people.setName, { name: "Bo B" }, as("bo"));
  tick();
  await runMutation(api.people.setDisabled, { handle: "ana", disabled: true }, as("toan"));
  await runMutation(api.people.setDisabled, { handle: "ana", disabled: true }, as("toan"));
  tick();
  await runMutation(api.people.setDisabled, { handle: "ana", disabled: false }, as("toan"));

  const at = (r: AuditEntry) => ({
    actor: r.actor,
    action: r.action,
    target: r.target,
    ip: r.ip,
    userAgent: r.userAgent,
    details: r.details,
  });
  const from = { ip: FROM.ip, userAgent: FROM.userAgent };
  expect((await rows(t)).map(at)).toEqual([
    {
      ...from,
      actor: "user:toan",
      action: "person.role_changed",
      target: "user:ana",
      details: { from: "member", to: "owner", invitesRevoked: 0 },
    },
    {
      ...from,
      actor: "user:toan",
      action: "person.role_changed",
      target: "user:ana",
      details: { from: "owner", to: "member", invitesRevoked: 0 },
    },
    {
      ...from,
      actor: "user:toan",
      action: "person.renamed",
      target: "user:ana",
      details: { from: "Ana", to: "Ana B" },
    },
    {
      ...from,
      actor: "user:toan",
      action: "person.disabled",
      target: "user:ana",
      details: { invitesRevoked: 0, sessionsEnded: 0 },
    },
    { ...from, actor: "user:toan", action: "person.restored", target: "user:ana", details: {} },
  ]);
});

test("withdrawing an invitation, and making and revoking tokens, write one row each", async () => {
  const t = await setup();
  const invite = await runMutation(
    api.invites.store,
    {
      email: "new@example.com",
      role: "member",
      tokenHash: "hash",
      invitedBy: "user:toan",
      invitedByName: "Toan",
    },
    as("toan"),
  );
  tick();
  await runMutation(api.people.revokeInvite, { id: invite.id }, as("toan"));
  await runMutation(api.people.revokeInvite, { id: invite.id }, as("toan"));
  tick();
  const personal = await runAction(
    api.people.createToken,
    { kind: "person", name: "laptop" },
    as("ana"),
  );
  tick();
  const service = await runAction(
    api.people.createToken,
    { kind: "service", name: "ci", can: [{ channel: "*", can: ["read"] }] },
    as("toan"),
  );
  expect(
    await codeOf(runAction(api.people.createToken, { kind: "service", name: "x" }, as("bo"))),
  ).toBe("forbidden");
  const tokens = await t.run(
    async (db) => await db.many<{ id: string; name: string }>(sql`select id, name from tokens`),
  );
  const idOf = (name: string) => tokens.find((x) => x.name === name)!.id;
  tick();
  await runMutation(api.people.revokeToken, { id: idOf("laptop") }, as("ana"));
  await runMutation(api.people.revokeToken, { id: idOf("laptop") }, as("ana"));
  expect(await codeOf(runMutation(api.people.revokeToken, { id: idOf("ci") }, as("bo")))).toBe(
    "forbidden",
  );

  const written = await rows(t);
  expect(written.map((r) => [r.action, r.actor, r.target])).toEqual([
    ["invite.sent", "user:toan", `invite:${invite.id}`],
    ["invite.revoked", "user:toan", `invite:${invite.id}`],
    ["token.created", "user:ana", `token:${idOf("laptop")}`],
    ["token.created", "user:toan", `token:${idOf("ci")}`],
    ["token.revoked", "user:ana", `token:${idOf("laptop")}`],
  ]);
  expect(written[1]!.details).toEqual({ email: "new@example.com", role: "member" });
  expect(written[2]!.details).toEqual({
    kind: "person",
    name: "laptop",
    principal: "user:ana",
    hint: personal.token.slice(-4),
  });
  expect(written[3]!.details).toEqual({
    kind: "service",
    name: "ci",
    principal: "service:ci",
    hint: service.token.slice(-4),
    can: [{ channel: "*", can: ["read"] }],
  });

  // No row holds a token or its hash.
  const all = JSON.stringify(written);
  for (const token of [personal.token, service.token]) {
    expect(all).not.toContain(token);
    expect(all).not.toContain(sha256Hex(token));
  }
});

test("a row commits or rolls back with its change, and a retry leaves exactly one", async () => {
  const t = await setup();
  const failing = internalMutation({
    args: {},
    returns: z.null(),
    handler: async (ctx) => {
      await audit(ctx, { actor: "system", action: "person.restored", target: "user:ana" });
      throw new Error("the change fails after its row");
    },
  });
  await expect(runMutation(failing, {}, as("toan"))).rejects.toThrow("the change fails");
  expect(await rows(t)).toEqual([]);

  // The database runs the mutation again after a serialization failure, as Postgres would.
  const runtime = getRuntime();
  let attempts = 0;
  setRuntime({
    ...runtime,
    database: {
      ...runtime.database,
      write: async (fn, isolation) => {
        for (;;) {
          try {
            return await runtime.database.write(async (db) => {
              const result = await fn(db);
              attempts += 1;
              if (attempts === 1) throw Object.assign(new Error("conflict"), { code: "40001" });
              return result;
            }, isolation);
          } catch (error) {
            if ((error as { code?: string }).code !== "40001") throw error;
          }
        }
      },
    },
  });
  await runMutation(api.people.setRole, { handle: "bo", role: "owner" }, as("toan"));
  expect(attempts).toBe(2);
  expect((await rows(t)).map((r) => r.action)).toEqual(["person.role_changed"]);
});

async function addToken(t: Test, principal: string): Promise<{ token: string; id: string }> {
  const token = `fpt_${principal.replace(/\W/g, "_")}`;
  const row = await t.run(
    async (db) =>
      await db.insert("tokens", {
        kind: "person",
        name: "test",
        principal,
        hash: sha256Hex(token),
        hint: token.slice(-4),
        can: null,
        createdBy: principal,
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      }),
  );
  return { token, id: row.id };
}

test("only changes to who can read a private channel are recorded", async () => {
  const t = await setup();
  const board = "main";
  const toan = as("toan");
  await runMutation(
    api.board.createChannel,
    { board, path: "secret", visibility: "private", members: ["user:ana"] },
    toan,
  );
  // Public channels, members-only or not, write nothing: anyone may join them.
  await runMutation(api.board.createChannel, { board, path: "club", members: ["user:ana"] }, toan);
  await runMutation(api.board.createChannel, { board, path: "general" }, toan);
  await runMutation(api.board.addMembers, { board, path: "club", members: ["user:bo"] }, toan);
  await runMutation(api.board.leaveChannel, { board, path: "club" }, as("bo"));
  tick();
  await runMutation(api.board.addMembers, { board, path: "secret", members: ["user:bo"] }, toan);
  // Adding someone already in writes nothing.
  await runMutation(api.board.addMembers, { board, path: "secret", members: ["user:bo"] }, toan);
  tick();
  await runMutation(api.board.removeMember, { board, path: "secret", member: "user:bo" }, toan);
  tick();
  await runMutation(api.board.leaveChannel, { board, path: "secret" }, as("ana"));
  tick();
  await runMutation(
    api.board.updateChannel,
    { board, path: "general", limitToMembers: true },
    toan,
  );
  tick();
  // Through the HTTP API: the row has the token's ID and the caller's address and browser.
  const { token, id: tokenId } = await addToken(t, "user:toan");
  const response = await handleBoardApi(
    new Request("https://factory.test/api/v1/boards/main/channels/update", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "x-real-ip": "198.51.100.7",
        "user-agent": "curl/8.9",
      },
      body: JSON.stringify({ path: "club", visibility: "private" }),
    }),
  );
  expect(response.status).toBe(200);
  tick();
  // The recovery run by hand: no request, and the system acts.
  await runMutation(api.board.adminAddMember, { board, path: "secret", principal: "user:bo" });

  const written = await rows(t);
  expect(written.map((r) => [r.action, r.actor, r.target])).toEqual([
    ["channel.created", "user:toan", "channel:main/secret"],
    ["channel.members_added", "user:toan", "channel:main/secret"],
    ["channel.member_removed", "user:toan", "channel:main/secret"],
    ["channel.left", "user:ana", "channel:main/secret"],
    ["channel.limited_to_members", "user:toan", "channel:main/general"],
    ["channel.visibility_changed", "user:toan", "channel:main/club"],
    ["channel.members_added", "system", "channel:main/secret"],
  ]);
  const details = written.map((r) => r.details);
  expect(details[0]).toEqual({
    board: "main",
    visibility: "private",
    members: expect.arrayContaining(["user:toan", "user:ana"]),
  });
  expect((details[0]!.members as string[]).length).toBe(2);
  expect(details[1]).toEqual({ board: "main", visibility: "private", members: ["user:bo"] });
  expect(details[2]).toEqual({ board: "main", visibility: "private", member: "user:bo" });
  expect(details[4]).toMatchObject({ board: "main", memberCount: expect.any(Number) });
  expect(details[5]).toEqual({
    board: "main",
    visibility: "private",
    from: "public",
    to: "private",
    tokenId,
  });
  expect(written[5]).toMatchObject({ ip: "198.51.100.7", userAgent: "curl/8.9" });
  expect(details[6]).toEqual({
    board: "main",
    visibility: "private",
    members: ["user:bo"],
    recovery: true,
  });
  expect(written[6]).toMatchObject({ ip: null, userAgent: null });
});

test("adding and deleting a machine, and making a board, are recorded", async () => {
  const t = await setup();
  const machineId = await runMutation(api.machines.create, { name: "Box" }, as("toan"));
  tick();
  await runMutation(api.machines.markDeleted, { machineId }, as("toan"));
  // Deleting it again changes nothing.
  await runMutation(api.machines.markDeleted, { machineId });
  tick();
  await runMutation(api.board.createBoard, { name: "Ops" }, as("toan"));

  const written = await rows(t);
  expect(written.map((r) => [r.action, r.actor, r.target, r.ip])).toEqual([
    ["machine.created", "user:toan", `machine:${machineId}`, FROM.ip],
    ["machine.deleted", "user:toan", `machine:${machineId}`, FROM.ip],
    ["board.created", "user:toan", "board:ops", FROM.ip],
  ]);
  expect(written[0]!.details).toEqual({
    name: "Box",
    owner: "user:toan",
    instance: `factory-m-${machineId}`,
    zone: "us-central1-a",
  });
  expect(written[1]!.details).toEqual({ name: "Box", owner: "user:toan" });
  expect(written[2]!.details).toEqual({ name: "Ops" });
});

test("the daily cleanup deletes rows older than 365 days, in batches", async () => {
  const t = await setup();
  const old = START - AUDIT_KEEP_MS - 1;
  await t.run(async (db) => {
    await db.exec(
      sql`insert into audit_log (at, actor, action, target)
          select ${old}::bigint - n, 'system', 'person.restored', 'user:ana'
          from generate_series(1, 1005) as n`,
    );
  });
  await runMutation(api.people.setRole, { handle: "ana", role: "owner" }, as("toan"));
  expect(await forgetAuditLog()).toBe(1005);
  expect((await rows(t)).map((r) => r.action)).toEqual(["person.role_changed"]);
});
