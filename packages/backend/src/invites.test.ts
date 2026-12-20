// Email invitations: invite, look up, accept, revoke, expire and resend. SendGrid and Better
// Auth are replaced by fakes, so no email is sent and no password is hashed.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./api";
import { recordSignIn, sessionAllowed, signInBlocked } from "./authGuard";
import type { AuditEntry, AuthLimit, Invite, Person } from "./db/rows";
import { type Db, sql } from "./db/sql";
import { sendPasswordReset } from "./emails";
import { runAction } from "./functions";
import { BoardError } from "./lib/errors";
import { sha256Hex } from "./lib/hash";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

interface SentEmail {
  to: { email: string };
  from: string;
  subject: string;
  text: string;
  html: string;
  trackingSettings?: { clickTracking?: { enable?: boolean } };
}

const fakes = vi.hoisted(() => ({
  sent: [] as SentEmail[],
  failSend: false,
  failAfterSignUp: false,
  sessions: 0,
  users: [] as Array<{ email: string; password: string; name: string }>,
}));

vi.mock("@sendgrid/mail", () => ({
  default: {
    setApiKey: () => {},
    send: async (message: SentEmail) => {
      if (fakes.failSend) throw Object.assign(new Error("Bad Request"), { code: 400 });
      fakes.sent.push(message);
      return [{ statusCode: 202 }, {}];
    },
  },
}));

// A small Better Auth stand-in that keeps its users, accounts and sessions in the real
// auth_user, auth_account and auth_session tables, so the tests can see what an accept leaves
// behind.
vi.mock("./auth", async () => {
  const { getRuntime } = await import("./runtime");
  const { sql } = await import("./db/sql");
  const write = <T>(fn: (db: Db) => Promise<T>) => getRuntime().database.write(fn);
  const userByEmail = (db: Db, email: string) =>
    db.maybe<{ id: string }>(sql`select id from auth_user where email = ${email}`);
  return {
    createAuth: () => ({
      api: {
        signUpEmail: async ({
          body,
        }: {
          body: { email: string; password: string; name: string };
        }) => {
          const id = await write(async (db) => {
            if (await userByEmail(db, body.email)) {
              throw Object.assign(new Error("User already exists. Use another email."), {
                body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" },
              });
            }
            const userId = crypto.randomUUID();
            await db.exec(
              sql`insert into auth_user (id, name, email, email_verified)
                  values (${userId}, ${body.name}, ${body.email}, false)`,
            );
            await db.exec(
              sql`insert into auth_account (id, account_id, provider_id, user_id, password)
                  values (${crypto.randomUUID()}, ${userId}, 'credential', ${userId},
                          ${`hashed:${body.password}`})`,
            );
            return userId;
          });
          fakes.users.push(body);
          if (fakes.failAfterSignUp) throw new Error("secret detail: the session store is down");
          return { user: { id } };
        },
        signInEmail: async ({ body }: { body: { email: string; password: string } }) =>
          await write(async (db) => {
            const user = await userByEmail(db, body.email);
            const account =
              user &&
              (await db.maybe<{ password: string | null }>(
                sql`select password from auth_account where user_id = ${user.id}`,
              ));
            if (!user || !account || account.password !== `hashed:${body.password}`) {
              throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
            }
            const token = `session-${fakes.sessions++}`;
            await db.exec(
              sql`insert into auth_session (id, token, user_id, expires_at)
                  values (${crypto.randomUUID()}, ${token}, ${user.id},
                          ${new Date(Date.now() + DAY).toISOString()})`,
            );
            return { user: { id: user.id }, token };
          }),
      },
    }),
  };
});

const DAY = vi.hoisted(() => 24 * 60 * 60 * 1000);
const START = Date.UTC(2026, 11, 8, 9, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  vi.stubEnv("SENDGRID_API_KEY", "SG.test-key");
  vi.stubEnv("EMAIL_FROM", "Factory <no-reply@example.com>");
  vi.stubEnv("SITE_URL", "https://factory.example.com/");
  fakes.sent.length = 0;
  fakes.users.length = 0;
  fakes.failSend = false;
  fakes.failAfterSignUp = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A time at, or less than a second after, the expected one. */
function near(expected: number) {
  return expect.toSatisfy((actual: number) => actual >= expected && actual < expected + 1000);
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

/** The token from the last invitation email's link. */
function lastToken(): string {
  const email = fakes.sent.at(-1);
  const match = email && /\/invite\/([A-Za-z0-9_-]{43})/.exec(email.text);
  if (!match) throw new Error("no invitation link was sent");
  return match[1]!;
}

async function personWith(t: Test, email: string) {
  return await t.run(
    async (db) => await db.maybe<Person>(sql`select * from people where email = ${email}`),
  );
}

async function setup() {
  const t = await newTest();
  await addBoard(t);
  const owner = await addPerson(t, "toan", "owner", "Toan Nguyen");
  const member = await addPerson(t, "ana", "member", "Ana");
  return { t, owner, member };
}

test("only owners invite", async () => {
  const { member } = await setup();
  expect(
    await codeOf(member.action(api.people.invite, { email: "new@example.com", role: "member" })),
  ).toBe("forbidden");
  expect(fakes.sent).toHaveLength(0);
});

test("invite, look up, accept, and the token is used up", async () => {
  const { t, owner } = await setup();
  const invited = await owner.action(api.people.invite, {
    email: "  New.Person@Example.com ",
    role: "member",
  });
  expect(invited).toMatchObject({
    email: "new.person@example.com",
    expiresAt: near(START + 7 * DAY),
  });

  const email = fakes.sent[0]!;
  expect(email.to).toEqual({ email: "new.person@example.com" });
  expect(email.from).toBe("Factory <no-reply@example.com>");
  expect(email.subject).toBe("Toan Nguyen invited you to Factory");
  expect(email.text).toContain("https://factory.example.com/invite/");
  expect(email.html).toContain("Accept invitation");
  expect(email.trackingSettings?.clickTracking?.enable).toBe(false);
  const token = lastToken();

  // Only the hash is stored.
  const stored = await t.run(
    async (db) => await db.many<Invite>(sql`select * from invites limit 10`),
  );
  expect(JSON.stringify(stored)).not.toContain(token);

  expect(await t.query(api.invites.lookup, { token })).toEqual({
    email: "new.person@example.com",
    invitedByName: "Toan Nguyen",
    role: "member",
    status: "valid",
  });
  expect(await t.query(api.invites.lookup, { token: "x".repeat(43) })).toBeNull();
  expect(await t.query(api.invites.lookup, { token: "short" })).toBeNull();

  expect(
    await codeOf(t.action(api.invites.accept, { token, name: "New", password: "too short" })),
  ).toBe("invalid_request");
  // A refused password leaves the invite valid.
  expect((await t.query(api.invites.lookup, { token }))?.status).toBe("valid");

  const accepted = await t.action(api.invites.accept, {
    token,
    name: "  New Person ",
    password: "a long enough password",
  });
  expect(accepted).toEqual({ email: "new.person@example.com" });
  expect(fakes.users).toEqual([
    { email: "new.person@example.com", password: "a long enough password", name: "New Person" },
  ]);
  const person = await personWith(t, "new.person@example.com");
  expect(person).toMatchObject({ name: "New Person", role: "member", handle: "new-person" });

  // A used link no longer shows who it was for.
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "used" });
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Again", password: "a long enough password" }),
    ),
  ).toBe("invite_used");
  expect((await owner.query(api.people.invites, {}))[0]).toMatchObject({
    status: "accepted",
    acceptedAt: near(START),
  });

  // Now the person exists, a new invite for them is refused.
  expect(
    await codeOf(
      owner.action(api.people.invite, { email: "new.person@example.com", role: "owner" }),
    ),
  ).toBe("conflict");
});

test("an owner invite makes an owner", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "boss@example.com", role: "owner" });
  await t.action(api.invites.accept, {
    token: lastToken(),
    name: "Boss",
    password: "another long password",
  });
  const boss = await personWith(t, "boss@example.com");
  expect(boss?.role).toBe("owner");
});

test("a revoked invite stops working", async () => {
  const { t, owner, member } = await setup();
  const { id } = await owner.action(api.people.invite, {
    email: "gone@example.com",
    role: "member",
  });
  const token = lastToken();
  expect(await codeOf(member.mutation(api.people.revokeInvite, { id }))).toBe("forbidden");
  expect(await codeOf(owner.mutation(api.people.revokeInvite, { id: "not-an-id" }))).toBe(
    "invite_not_found",
  );
  await owner.mutation(api.people.revokeInvite, { id });
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "revoked" });
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Gone", password: "a long enough password" }),
    ),
  ).toBe("invite_revoked");
  expect(await owner.query(api.people.invites, {})).toEqual([]);
  expect(fakes.users).toHaveLength(0);
});

test("an invite expires after 7 days, and a resend gives a new link", async () => {
  const { t, owner } = await setup();
  const { id } = await owner.action(api.people.invite, {
    email: "late@example.com",
    role: "member",
  });
  const oldToken = lastToken();
  vi.setSystemTime(START + 7 * DAY + 1);
  expect(await t.query(api.invites.lookup, { token: oldToken })).toEqual({ status: "expired" });
  expect(
    await codeOf(
      t.action(api.invites.accept, {
        token: oldToken,
        name: "Late",
        password: "a long enough password",
      }),
    ),
  ).toBe("invite_expired");
  expect((await owner.query(api.people.invites, {}))[0]?.status).toBe("expired");

  const resent = await owner.action(api.people.resendInvite, { id });
  expect(resent.expiresAt).toEqual(near(START + 14 * DAY + 1));
  const newToken = lastToken();
  expect(newToken).not.toBe(oldToken);
  expect(await t.query(api.invites.lookup, { token: oldToken })).toBeNull();
  expect((await t.query(api.invites.lookup, { token: newToken }))?.status).toBe("valid");
  expect((await owner.query(api.people.invites, {}))[0]).toMatchObject({
    status: "pending",
    lastSentAt: near(START + 7 * DAY + 1),
  });
});

test("inviting the same email again replaces the pending invite", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "twice@example.com", role: "member" });
  const first = lastToken();
  await owner.action(api.people.invite, { email: "twice@example.com", role: "owner" });
  const second = lastToken();
  expect((await t.query(api.invites.lookup, { token: first }))?.status).toBe("revoked");
  expect(await t.query(api.invites.lookup, { token: second })).toMatchObject({
    status: "valid",
    role: "owner",
  });
  expect(await owner.query(api.people.invites, {})).toHaveLength(1);
});

test("a failed send leaves no invite behind, and missing setup is reported", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "keep@example.com", role: "member" });
  const kept = lastToken();

  fakes.failSend = true;
  expect(
    await codeOf(owner.action(api.people.invite, { email: "keep@example.com", role: "owner" })),
  ).toBe("email_failed");
  // The earlier invite is back, and no new one was kept.
  expect((await t.query(api.invites.lookup, { token: kept }))?.status).toBe("valid");
  expect(await owner.query(api.people.invites, {})).toHaveLength(1);

  fakes.failSend = false;
  vi.stubEnv("SENDGRID_API_KEY", "");
  expect(
    await codeOf(owner.action(api.people.invite, { email: "other@example.com", role: "member" })),
  ).toBe("email_not_configured");
  expect(await owner.query(api.people.invites, {})).toHaveLength(1);
});

// ---------- Better Auth's rows, for checking what an accept leaves behind ----------

async function authRows(t: Test, model: "user" | "account" | "session") {
  return await t.run(
    async (db) =>
      await db.many<Record<string, unknown>>(
        sql`select * from ${sql.ident(`auth_${model}`)} order by created_at, id limit 100`,
      ),
  );
}

test("only a valid invite shows its email, inviter and role", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "look@example.com", role: "owner" });
  const token = lastToken();
  expect(await t.query(api.invites.lookup, { token })).toEqual({
    status: "valid",
    email: "look@example.com",
    invitedByName: "Toan Nguyen",
    role: "owner",
  });
  vi.setSystemTime(START + 8 * DAY);
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "expired" });
});

test("an invite stops working when its inviter is disabled", async () => {
  const { t, owner } = await setup();
  const boss = await addPerson(t, "boss", "owner", "Boss");
  await boss.action(api.people.invite, { email: "friend@example.com", role: "member" });
  const token = lastToken();
  await owner.mutation(api.people.setDisabled, { handle: "boss", disabled: true });
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "revoked" });
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Friend", password: "a long enough password" }),
    ),
  ).toBe("invite_revoked");
  expect(await personWith(t, "friend@example.com")).toBeNull();
});

test("an invite from a disabled inviter is refused even if it was not withdrawn", async () => {
  const { t } = await setup();
  const boss = await addPerson(t, "boss", "owner", "Boss");
  await boss.action(api.people.invite, { email: "friend@example.com", role: "member" });
  const token = lastToken();
  // As rows from before disabling withdrew invitations: the person is disabled, nothing else.
  await t.run(async (db) => {
    await db.exec(sql`update people set disabled_at = ${Date.now()} where handle = 'boss'`);
  });
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "revoked" });
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Friend", password: "a long enough password" }),
    ),
  ).toBe("invite_revoked");
});

test("an owner invite stops working when its inviter is no longer an owner", async () => {
  const { t, owner } = await setup();
  const boss = await addPerson(t, "boss", "owner", "Boss");
  await boss.action(api.people.invite, { email: "second@example.com", role: "owner" });
  const ownerToken = lastToken();
  await boss.action(api.people.invite, { email: "helper@example.com", role: "member" });
  const memberToken = lastToken();
  // Demoting withdraws everything they sent.
  await owner.mutation(api.people.setRole, { handle: "boss", role: "member" });
  expect((await t.query(api.invites.lookup, { token: ownerToken }))?.status).toBe("revoked");
  expect((await t.query(api.invites.lookup, { token: memberToken }))?.status).toBe("revoked");
  expect(
    await codeOf(
      t.action(api.invites.accept, {
        token: ownerToken,
        name: "Second",
        password: "a long enough password",
      }),
    ),
  ).toBe("invite_revoked");
  expect(await personWith(t, "second@example.com")).toBeNull();
});

test("an owner invite from a member is refused even if it was not withdrawn", async () => {
  const { t } = await setup();
  const boss = await addPerson(t, "boss", "owner", "Boss");
  await boss.action(api.people.invite, { email: "second@example.com", role: "owner" });
  const token = lastToken();
  await t.run(async (db) => {
    await db.exec(sql`update people set role = 'member' where handle = 'boss'`);
  });
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "revoked" });
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Second", password: "a long enough password" }),
    ),
  ).toBe("invite_revoked");
});

test("a failed accept removes the account it made, and the invite works again", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "retry@example.com", role: "member" });
  const token = lastToken();
  fakes.failAfterSignUp = true;
  let message = "";
  try {
    await t.action(api.invites.accept, {
      token,
      name: "Retry",
      password: "a long enough password",
    });
  } catch (error) {
    message = (error as BoardError).data.message;
  }
  // A fixed message: Better Auth's own error text never reaches the caller.
  expect(message).toMatch(/Could not create the account/);
  expect(message).not.toMatch(/secret detail/);
  expect(await authRows(t, "user")).toHaveLength(0);
  expect(await authRows(t, "account")).toHaveLength(0);
  expect((await t.query(api.invites.lookup, { token }))?.status).toBe("valid");

  fakes.failAfterSignUp = false;
  await t.action(api.invites.accept, { token, name: "Retry", password: "a long enough password" });
  expect(await personWith(t, "retry@example.com")).toMatchObject({ name: "Retry" });
  expect(await authRows(t, "user")).toHaveLength(1);
});

test("an accept that stopped halfway can be finished with the same password", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "half@example.com", role: "member" });
  const token = lastToken();
  // An earlier accept made the Better Auth user, then stopped before the person row.
  await t.run(async (db) => {
    await db.exec(
      sql`insert into auth_user (id, name, email, email_verified)
          values ('half-user', 'Half', 'half@example.com', false)`,
    );
    await db.exec(
      sql`insert into auth_account (id, account_id, provider_id, user_id, password)
          values ('half-account', 'half-user', 'credential', 'half-user',
                  'hashed:the first password')`,
    );
  });
  const [orphan] = await authRows(t, "user");

  // Another password cannot take the account over.
  expect(
    await codeOf(
      t.action(api.invites.accept, { token, name: "Half", password: "some other password" }),
    ),
  ).toBe("conflict");
  expect((await t.query(api.invites.lookup, { token }))?.status).toBe("valid");

  await t.action(api.invites.accept, { token, name: "Half", password: "the first password" });
  expect(await personWith(t, "half@example.com")).toMatchObject({ authUserId: orphan?.id });
  // The password check is not a sign-in: it leaves no session.
  expect(await authRows(t, "session")).toHaveLength(0);
  expect(await authRows(t, "user")).toHaveLength(1);
});

test("disabling a person ends their sessions", async () => {
  const { t, owner } = await setup();
  // A session needs its Better Auth user: addPerson makes only the person.
  const session = (userId: string, token: string) =>
    t.run(async (db) => {
      await db.exec(
        sql`insert into auth_user (id, name, email)
            values (${userId}, ${userId}, ${`${userId}@example.com`})
            on conflict (id) do nothing`,
      );
      await db.exec(
        sql`insert into auth_session (id, token, user_id, expires_at)
            values (${token}, ${token}, ${userId}, ${new Date(Date.now() + DAY).toISOString()})`,
      );
    });
  await session("auth_ana", "ana-laptop");
  await session("auth_ana", "ana-phone");
  await session("auth_toan", "toan-laptop");
  await owner.mutation(api.people.setDisabled, { handle: "ana", disabled: true });
  expect((await authRows(t, "session")).map((s) => s.token)).toEqual(["toan-laptop"]);
  expect(await t.query(sessionAllowed, { authUserId: "auth_ana" })).toBe(false);
  expect(await t.query(sessionAllowed, { authUserId: "auth_toan" })).toBe(true);
  await owner.mutation(api.people.setDisabled, { handle: "ana", disabled: false });
  expect(await t.query(sessionAllowed, { authUserId: "auth_ana" })).toBe(true);
});

test("invite emails must be plain addresses", async () => {
  const { owner } = await setup();
  for (const email of [
    "foo<x@evil.com>",
    '"quoted"@example.com',
    "a,b@example.com",
    "two@@example.com",
    "no-tld@example",
    `${"a".repeat(250)}@example.com`,
  ]) {
    expect(await codeOf(owner.action(api.people.invite, { email, role: "member" }))).toBe(
      "invalid_request",
    );
  }
  expect(fakes.sent).toHaveLength(0);
  await owner.action(api.people.invite, {
    email: "first.last+tag@sub.example.com",
    role: "member",
  });
  expect(fakes.sent).toHaveLength(1);
});

test("a resend waits a minute, and an owner sends at most 50 new invitations an hour", async () => {
  const { owner } = await setup();
  const { id } = await owner.action(api.people.invite, {
    email: "wait@example.com",
    role: "member",
  });
  expect(await codeOf(owner.action(api.people.resendInvite, { id }))).toBe("rate_limited");
  vi.setSystemTime(START + 61_000);
  await owner.action(api.people.resendInvite, { id });
  expect(fakes.sent).toHaveLength(2);

  for (let i = 1; i < 50; i++) {
    await owner.action(api.people.invite, { email: `bulk${i}@example.com`, role: "member" });
  }
  expect(
    await codeOf(
      owner.action(api.people.invite, { email: "one-more@example.com", role: "member" }),
    ),
  ).toBe("rate_limited");
  vi.setSystemTime(START + 2 * 60 * 60 * 1000);
  await owner.action(api.people.invite, { email: "one-more@example.com", role: "member" });
});

test("undoing a failed send never brings back an old link over a newer one", async () => {
  const { t } = await setup();
  const base = { role: "member" as const, invitedBy: "user:toan", invitedByName: "Toan Nguyen" };
  const email = "race@example.com";
  const a = await t.mutation(api.invites.store, { ...base, email, tokenHash: "hash-a" });
  vi.setSystemTime(START + 1000);
  // Owner 1 replaces A with B; its email is still on its way.
  const b = await t.mutation(api.invites.store, { ...base, email, tokenHash: "hash-b" });
  expect(b.replaced).toEqual([a.id]);
  vi.setSystemTime(START + 2000);
  // Owner 2 replaces B with C, and C's email goes out.
  const c = await t.mutation(api.invites.store, { ...base, email, tokenHash: "hash-c" });
  // Now B's email fails: A must stay withdrawn, because C is open.
  await t.mutation(api.invites.discard, { id: b.id, restore: b.replaced, at: b.at });
  const rows = await t.run(async (db) => await db.many<Invite>(sql`select * from invites`));
  const open = rows.filter((r) => r.revokedAt === null && r.acceptedAt === null);
  expect(open.map((r) => r.id)).toEqual([c.id]);

  // Two resends: undoing the first must not replace the second one's link.
  vi.setSystemTime(START + 70_000);
  const first = await t.mutation(api.invites.rotate, { id: c.id, tokenHash: "hash-c1" });
  vi.setSystemTime(START + 140_000);
  await t.mutation(api.invites.rotate, { id: c.id, tokenHash: "hash-c2" });
  await t.mutation(api.invites.unrotate, {
    id: c.id,
    tokenHash: "hash-c1",
    previous: first.previous,
  });
  expect((await t.run(async (db) => await db.get("invites", c.id)))?.tokenHash).toBe("hash-c2");
});

test("the owner's list keeps open invitations however much history there is", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "keep@example.com", role: "member" });
  const keepToken = lastToken();
  vi.setSystemTime(START + 1000);
  // 250 newer invitations that were withdrawn.
  await t.run(async (db) => {
    for (let i = 0; i < 250; i++) {
      await db.insert("invites", {
        email: `old${i}@example.com`,
        role: "member",
        tokenHash: sha256Hex(`old-${i}`),
        invitedBy: "user:someone-else",
        invitedByName: "Toan Nguyen",
        createdAt: START + 1000 + i,
        expiresAt: START + 7 * DAY,
        lastSentAt: START + 1000 + i,
        acceptedAt: null,
        revokedAt: START + 2000 + i,
      });
    }
  });
  await owner.action(api.people.invite, { email: "joined@example.com", role: "member" });
  await t.action(api.invites.accept, {
    token: lastToken(),
    name: "Joined",
    password: "a long enough password",
  });
  const list = await owner.query(api.people.invites, {});
  expect(list.map((i) => [i.email, i.status])).toEqual([
    ["joined@example.com", "accepted"],
    ["keep@example.com", "pending"],
  ]);
  expect((await t.query(api.invites.lookup, { token: keepToken }))?.status).toBe("valid");
});

test("a password reset email goes out at most once per 15 minutes per person", async () => {
  const { t } = await setup();
  const reset = (email: string) =>
    t.action(sendPasswordReset, { email, name: "ignored", token: "reset-token" });
  await reset("ana@example.com");
  await reset("ana@example.com");
  await reset("nobody@example.com");
  expect(fakes.sent.map((m) => m.to.email)).toEqual(["ana@example.com"]);
  // The greeting uses the Factory name.
  expect(fakes.sent[0]?.text).toContain("Hi Ana,");
  vi.setSystemTime(START + 16 * 60 * 1000);
  await reset("ana@example.com");
  expect(fakes.sent).toHaveLength(2);
  // A failed send does not start the wait.
  vi.setSystemTime(START + 40 * 60 * 1000);
  fakes.failSend = true;
  expect(await codeOf(reset("ana@example.com"))).toBe("email_failed");
  fakes.failSend = false;
  await reset("ana@example.com");
  expect(fakes.sent).toHaveLength(3);
});

test("nothing is ever sent to an address under .invalid, such as a load-test person's", async () => {
  const { t, owner } = await setup();
  expect(
    await codeOf(owner.action(api.people.invite, { email: "x@load.invalid", role: "member" })),
  ).toBe("invalid_request");
  const stored = await t.run(
    async (db) => await db.many<Invite>(sql`select * from invites limit 10`),
  );
  expect(stored).toHaveLength(0);
  // A load-test person exists, so only the guard keeps their reset email from going out.
  await t.run(async (db) => {
    await db.exec(
      sql`insert into people (auth_user_id, email, name, handle, role, created_at, load_board_id)
          select 'load-test-0001', 'lt-0001@load.invalid', 'Load', 'lt-0001', 'member', 0, id
          from boards where key = 'main'`,
    );
  });
  await t.action(sendPasswordReset, {
    email: "lt-0001@load.invalid",
    name: "ignored",
    token: "reset-token",
  });
  expect(fakes.sent).toHaveLength(0);
  const limits = await t.run(
    async (db) => await db.many<AuthLimit>(sql`select * from auth_limits`),
  );
  expect(limits).toHaveLength(0);
});

test("too many wrong passwords pause sign-in for that email", async () => {
  const { t } = await setup();
  const email = "ana@example.com";
  for (let i = 0; i < 9; i++) {
    await t.mutation(recordSignIn, { email, ok: false });
  }
  expect(await t.query(signInBlocked, { email })).toBe(false);
  await t.mutation(recordSignIn, { email: " ANA@example.com", ok: false });
  expect(await t.query(signInBlocked, { email })).toBe(true);
  vi.setSystemTime(START + 16 * 60 * 1000);
  expect(await t.query(signInBlocked, { email })).toBe(false);
  await t.mutation(recordSignIn, { email, ok: false });
  await t.mutation(recordSignIn, { email, ok: true });
  const rows = await t.run(async (db) => await db.many<AuthLimit>(sql`select * from auth_limits`));
  expect(rows).toHaveLength(0);
});

test("invitations sent, failed, resent and accepted go in the audit log", async () => {
  const { t } = await setup();
  const from = { ip: "203.0.113.9", userAgent: "test-agent" };
  const asOwner = { identity: { subject: "auth_toan" }, request: from };
  const rows = async () =>
    await t.run(
      async (db) => await db.many<AuditEntry>(sql`select * from audit_log order by at, action`),
    );

  const { id } = await runAction(
    api.people.invite,
    { email: "new@example.com", role: "member" },
    asOwner,
  );
  vi.setSystemTime(START + 1000);
  fakes.failSend = true;
  expect(
    await codeOf(
      runAction(api.people.invite, { email: "fail@example.com", role: "owner" }, asOwner),
    ),
  ).toBe("email_failed");
  fakes.failSend = false;
  vi.setSystemTime(START + 61_000);
  await runAction(api.people.resendInvite, { id }, asOwner);
  const token = lastToken();
  vi.setSystemTime(START + 130_000);
  fakes.failSend = true;
  expect(await codeOf(runAction(api.people.resendInvite, { id }, asOwner))).toBe("email_failed");
  fakes.failSend = false;
  vi.setSystemTime(START + 140_000);
  // Accepting needs no sign-in: the row's address and browser come from the accept request.
  await runAction(
    api.invites.accept,
    { token, name: "New", password: "a long enough password" },
    { request: from },
  );
  const handle = (await personWith(t, "new@example.com"))!.handle;

  const written = await rows();
  const failed = written.find((r) => r.action === "invite.send_failed" && !r.details.resend);
  expect(written.map((r) => [r.action, r.actor, r.target])).toEqual([
    ["invite.sent", "user:toan", `invite:${id}`],
    ["invite.send_failed", "user:toan", failed!.target],
    ["invite.sent", "user:toan", failed!.target],
    ["invite.resent", "user:toan", `invite:${id}`],
    // The second resend: its rotate commits, then its email fails and is undone.
    ["invite.resent", "user:toan", `invite:${id}`],
    ["invite.send_failed", "user:toan", `invite:${id}`],
    ["invite.accepted", `user:${handle}`, `user:${handle}`],
  ]);
  expect(written.map((r) => r.details)).toEqual([
    { email: "new@example.com", role: "member", replaced: [] },
    { email: "fail@example.com", resend: false },
    { email: "fail@example.com", role: "owner", replaced: [] },
    { email: "new@example.com", role: "member" },
    { email: "new@example.com", role: "member" },
    { email: "new@example.com", resend: true },
    { invite: id, email: "new@example.com", role: "member" },
  ]);
  for (const r of written) expect(r).toMatchObject(from);
  // No row holds an invite link's token or its hash.
  expect(JSON.stringify(written)).not.toContain(token);
  expect(JSON.stringify(written)).not.toContain(sha256Hex(token));
  // The failed invitation is gone; its rows say it never went out.
  expect(await t.run(async (db) => await db.get("invites", failed!.target!.slice(7)))).toBeNull();
});
