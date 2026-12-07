// Email invitations: invite, look up, accept, revoke, expire and resend. SendGrid and Better
// Auth are replaced by fakes, so no email is sent and no auth component is needed.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, components, internal } from "./_generated/api";
import { sha256Hex } from "./lib/hash";
import { addBoard, addPerson, newTest, type Test } from "./test.setup";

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
// component tables, so the tests can see what an accept leaves behind.
vi.mock("./auth", async () => {
  const { components } = await import("./_generated/api");
  const adapter = components.betterAuth.adapter;
  type Ctx = {
    runQuery: (ref: unknown, args: unknown) => Promise<any>;
    runMutation: (ref: unknown, args: unknown) => Promise<any>;
  };
  const userByEmail = (ctx: Ctx, email: string) =>
    ctx.runQuery(adapter.findOne, { model: "user", where: [{ field: "email", value: email }] });
  return {
    authComponent: {},
    createAuth: (ctx: Ctx) => ({
      api: {
        signUpEmail: async ({
          body,
        }: {
          body: { email: string; password: string; name: string };
        }) => {
          if (await userByEmail(ctx, body.email)) {
            throw Object.assign(new Error("User already exists. Use another email."), {
              body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" },
            });
          }
          const now = Date.now();
          const user = await ctx.runMutation(adapter.create, {
            input: {
              model: "user",
              data: {
                name: body.name,
                email: body.email,
                emailVerified: false,
                createdAt: now,
                updatedAt: now,
              },
            },
          });
          await ctx.runMutation(adapter.create, {
            input: {
              model: "account",
              data: {
                accountId: user._id,
                providerId: "credential",
                userId: user._id,
                password: `hashed:${body.password}`,
                createdAt: now,
                updatedAt: now,
              },
            },
          });
          fakes.users.push(body);
          if (fakes.failAfterSignUp) throw new Error("secret detail: the session store is down");
          return { user: { id: user._id } };
        },
        signInEmail: async ({ body }: { body: { email: string; password: string } }) => {
          const user = await userByEmail(ctx, body.email);
          const account =
            user &&
            (await ctx.runQuery(adapter.findOne, {
              model: "account",
              where: [{ field: "userId", value: user._id }],
            }));
          if (!account || account.password !== `hashed:${body.password}`) {
            throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
          }
          const now = Date.now();
          const token = `session-${fakes.sessions++}`;
          await ctx.runMutation(adapter.create, {
            input: {
              model: "session",
              data: {
                token,
                userId: user._id,
                expiresAt: now + DAY,
                createdAt: now,
                updatedAt: now,
              },
            },
          });
          return { user: { id: user._id }, token };
        },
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

/** convex-test keeps time moving forward by a millisecond or so between transactions. */
function near(expected: number) {
  return expect.toSatisfy((actual: number) => actual >= expected && actual < expected + 1000);
}

async function codeOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof ConvexError) return (error.data as { code: string }).code;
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

async function setup() {
  const t = newTest();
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
  const stored = await t.run(async (ctx) => await ctx.db.query("invites").take(10));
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
  const person = await t.run(
    async (ctx) =>
      await ctx.db
        .query("people")
        .withIndex("by_email", (q) => q.eq("email", "new.person@example.com"))
        .unique(),
  );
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
  const boss = await t.run(
    async (ctx) =>
      await ctx.db
        .query("people")
        .withIndex("by_email", (q) => q.eq("email", "boss@example.com"))
        .unique(),
  );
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

// ---------- the component's rows, for checking what an accept leaves behind ----------

async function authRows(t: Test, model: "user" | "account" | "session") {
  const page = await t.run(
    async (ctx) =>
      await ctx.runQuery(components.betterAuth.adapter.findMany, {
        model,
        paginationOpts: { cursor: null, numItems: 100 },
      }),
  );
  return (page as { page: Array<Record<string, unknown>> }).page;
}

async function personWith(t: Test, email: string) {
  return await t.run(
    async (ctx) =>
      await ctx.db
        .query("people")
        .withIndex("by_email", (q) => q.eq("email", email))
        .unique(),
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
  await t.run(async (ctx) => {
    const p = await ctx.db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", "boss"))
      .unique();
    await ctx.db.patch(p!._id, { disabledAt: Date.now() });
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
  await t.run(async (ctx) => {
    const p = await ctx.db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", "boss"))
      .unique();
    await ctx.db.patch(p!._id, { role: "member" });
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
    message = (error as ConvexError<{ code: string; message: string }>).data.message;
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
  await t.run(async (ctx) => {
    const now = Date.now();
    const user = await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: "user",
        data: {
          name: "Half",
          email: "half@example.com",
          emailVerified: false,
          createdAt: now,
          updatedAt: now,
        },
      },
    });
    await ctx.runMutation(components.betterAuth.adapter.create, {
      input: {
        model: "account",
        data: {
          accountId: user._id,
          providerId: "credential",
          userId: user._id,
          password: "hashed:the first password",
          createdAt: now,
          updatedAt: now,
        },
      },
    });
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
  expect(await personWith(t, "half@example.com")).toMatchObject({ authUserId: orphan?._id });
  // The password check is not a sign-in: it leaves no session.
  expect(await authRows(t, "session")).toHaveLength(0);
  expect(await authRows(t, "user")).toHaveLength(1);
});

test("disabling a person ends their sessions", async () => {
  const { t, owner } = await setup();
  const session = (userId: string, token: string) =>
    t.run(async (ctx) => {
      const now = Date.now();
      await ctx.runMutation(components.betterAuth.adapter.create, {
        input: {
          model: "session",
          data: { token, userId, expiresAt: now + DAY, createdAt: now, updatedAt: now },
        },
      });
    });
  await session("auth_ana", "ana-laptop");
  await session("auth_ana", "ana-phone");
  await session("auth_toan", "toan-laptop");
  await owner.mutation(api.people.setDisabled, { handle: "ana", disabled: true });
  expect((await authRows(t, "session")).map((s) => s.token)).toEqual(["toan-laptop"]);
  expect(await t.query(internal.authGuard.sessionAllowed, { authUserId: "auth_ana" })).toBe(false);
  expect(await t.query(internal.authGuard.sessionAllowed, { authUserId: "auth_toan" })).toBe(true);
  await owner.mutation(api.people.setDisabled, { handle: "ana", disabled: false });
  expect(await t.query(internal.authGuard.sessionAllowed, { authUserId: "auth_ana" })).toBe(true);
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
  const a = await t.mutation(internal.invites.store, { ...base, email, tokenHash: "hash-a" });
  vi.setSystemTime(START + 1000);
  // Owner 1 replaces A with B; its email is still on its way.
  const b = await t.mutation(internal.invites.store, { ...base, email, tokenHash: "hash-b" });
  expect(b.replaced).toEqual([a.id]);
  vi.setSystemTime(START + 2000);
  // Owner 2 replaces B with C, and C's email goes out.
  const c = await t.mutation(internal.invites.store, { ...base, email, tokenHash: "hash-c" });
  // Now B's email fails: A must stay withdrawn, because C is open.
  await t.mutation(internal.invites.discard, { id: b.id, restore: b.replaced, at: b.at });
  const rows = await t.run(async (ctx) => await ctx.db.query("invites").collect());
  const open = rows.filter((r) => r.revokedAt === undefined && r.acceptedAt === undefined);
  expect(open.map((r) => r._id)).toEqual([c.id]);

  // Two resends: undoing the first must not replace the second one's link.
  vi.setSystemTime(START + 70_000);
  const first = await t.mutation(internal.invites.rotate, { id: c.id, tokenHash: "hash-c1" });
  vi.setSystemTime(START + 140_000);
  await t.mutation(internal.invites.rotate, { id: c.id, tokenHash: "hash-c2" });
  await t.mutation(internal.invites.unrotate, {
    id: c.id,
    tokenHash: "hash-c1",
    previous: first.previous,
  });
  expect((await t.run(async (ctx) => await ctx.db.get(c.id)))?.tokenHash).toBe("hash-c2");
});

test("the owner's list keeps open invitations however much history there is", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "keep@example.com", role: "member" });
  const keepToken = lastToken();
  vi.setSystemTime(START + 1000);
  // 250 newer invitations that were withdrawn.
  await t.run(async (ctx) => {
    for (let i = 0; i < 250; i++) {
      await ctx.db.insert("invites", {
        email: `old${i}@example.com`,
        role: "member",
        tokenHash: sha256Hex(`old-${i}`),
        invitedBy: "user:someone-else",
        invitedByName: "Toan Nguyen",
        createdAt: START + 1000 + i,
        expiresAt: START + 7 * DAY,
        lastSentAt: START + 1000 + i,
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

test("addPerson checks like an invitation and withdraws open invitations for the email", async () => {
  const { t, owner } = await setup();
  await owner.action(api.people.invite, { email: "direct@example.com", role: "member" });
  const token = lastToken();
  expect(
    await codeOf(
      owner.action(api.people.addPerson, {
        email: "direct@example.com",
        name: "Direct",
        password: "short",
        role: "member",
      }),
    ),
  ).toBe("invalid_request");
  expect(
    await codeOf(
      owner.action(api.people.addPerson, {
        email: "x<direct@example.com>",
        name: "Direct",
        password: "a long enough password",
        role: "member",
      }),
    ),
  ).toBe("invalid_request");
  expect(
    await owner.action(api.people.addPerson, {
      email: " Direct@Example.com ",
      name: " Direct ",
      password: "a long enough password",
      role: "member",
    }),
  ).toEqual({ handle: "direct" });
  expect(await personWith(t, "direct@example.com")).toMatchObject({ name: "Direct" });
  expect(await t.query(api.invites.lookup, { token })).toEqual({ status: "revoked" });

  // A failed add removes the account it made.
  fakes.failAfterSignUp = true;
  expect(
    await codeOf(
      owner.action(api.people.addPerson, {
        email: "broken@example.com",
        name: "Broken",
        password: "a long enough password",
        role: "member",
      }),
    ),
  ).toBe("invalid_request");
  expect((await authRows(t, "user")).map((u) => u.email)).toEqual(["direct@example.com"]);
});

test("a password reset email goes out at most once per 15 minutes per person", async () => {
  const { t } = await setup();
  const reset = (email: string) =>
    t.action(internal.emails.sendPasswordReset, { email, name: "ignored", token: "reset-token" });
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

test("too many wrong passwords pause sign-in for that email", async () => {
  const { t } = await setup();
  const email = "ana@example.com";
  for (let i = 0; i < 9; i++) {
    await t.mutation(internal.authGuard.recordSignIn, { email, ok: false });
  }
  expect(await t.query(internal.authGuard.signInBlocked, { email })).toBe(false);
  await t.mutation(internal.authGuard.recordSignIn, { email: " ANA@example.com", ok: false });
  expect(await t.query(internal.authGuard.signInBlocked, { email })).toBe(true);
  vi.setSystemTime(START + 16 * 60 * 1000);
  expect(await t.query(internal.authGuard.signInBlocked, { email })).toBe(false);
  await t.mutation(internal.authGuard.recordSignIn, { email, ok: false });
  await t.mutation(internal.authGuard.recordSignIn, { email, ok: true });
  const rows = await t.run(async (ctx) => await ctx.db.query("authLimits").collect());
  expect(rows).toHaveLength(0);
});
