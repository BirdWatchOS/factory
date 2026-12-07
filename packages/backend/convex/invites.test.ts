// Email invitations: invite, look up, accept, revoke, expire and resend. SendGrid and Better
// Auth are replaced by fakes, so no email is sent and no auth component is needed.
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { addBoard, addPerson, newTest } from "./test.setup";

interface SentEmail {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  trackingSettings?: { clickTracking?: { enable?: boolean } };
}

const fakes = vi.hoisted(() => ({
  sent: [] as SentEmail[],
  failSend: false,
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

vi.mock("./auth", () => ({
  authComponent: {},
  createAuth: () => ({
    api: {
      signUpEmail: async ({
        body,
      }: {
        body: { email: string; password: string; name: string };
      }) => {
        if (fakes.users.some((u) => u.email === body.email)) {
          throw new Error("User already exists. Use another email.");
        }
        fakes.users.push(body);
        return { user: { id: `auth_user_${fakes.users.length}` } };
      },
    },
  }),
}));

const DAY = 24 * 60 * 60 * 1000;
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
  expect(email.to).toBe("new.person@example.com");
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

  expect((await t.query(api.invites.lookup, { token }))?.status).toBe("used");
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
  expect((await t.query(api.invites.lookup, { token }))?.status).toBe("revoked");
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
  expect((await t.query(api.invites.lookup, { token: oldToken }))?.status).toBe("expired");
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
