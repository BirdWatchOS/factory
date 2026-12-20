// Sessions: checking one never extends it unless the caller can pass the new cookie on. And the
// audit log rows Better Auth's hooks write: sign-ins, failed sign-ins, password changes and resets.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { authHandler, createAuth, identityFromHeaders, sessionFromHeaders } from "./auth";
import type { AuditEntry } from "./db/rows";
import { sql } from "./db/sql";
import { addPerson, newTest, type Test } from "./test/setup";

const sent = vi.hoisted(() => [] as Array<{ to: { email: string }; text: string }>);
vi.mock("@sendgrid/mail", () => ({
  default: {
    setApiKey: () => {},
    send: async (message: { to: { email: string }; text: string }) => {
      sent.push(message);
      return [{ statusCode: 202 }, {}];
    },
  },
}));

const SITE = "https://factory.example.com";
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

beforeEach(() => {
  sent.length = 0;
  vi.stubEnv("SITE_URL", SITE);
  vi.stubEnv("BETTER_AUTH_SECRET", "a-test-secret-that-is-long-enough-1234567890");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Signs a person in through the web route and returns their Cookie header. */
async function signIn(): Promise<string> {
  await createAuth({ allowSignUp: true }).api.signUpEmail({
    body: { email: "ana@example.com", password: "a long enough password", name: "Ana" },
  });
  return await signInAgain();
}

/** Signs the person signIn made in once more: a new session. */
async function signInAgain(): Promise<string> {
  const response = await authHandler(
    new Request(`${SITE}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE, "x-real-ip": "203.0.113.9" },
      body: JSON.stringify({ email: "ana@example.com", password: "a long enough password" }),
    }),
  );
  expect(response.status).toBe(200);
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0]!.trim())
    .join("; ");
}

async function expiresAt(t: Test): Promise<number> {
  const row = await t.run((db) =>
    db.one<{ e: Date }>(sql`select max(expires_at) as e from auth_session`),
  );
  return row.e.getTime();
}

test("a session due for extending is extended only with a cookie to send back", async () => {
  const t = await newTest();
  const cookie = await signIn();
  const signedInUntil = await expiresAt(t);

  vi.setSystemTime(START + 2 * DAY);
  // Checking who is signed in leaves the session as it was.
  expect(await identityFromHeaders(new Headers({ cookie }))).not.toBeNull();
  expect(await expiresAt(t)).toBe(signedInUntil);

  // /api/session and /api/rpc extend it when due and send back the cookie with the new expiry.
  const { identity, setCookies } = await sessionFromHeaders(new Headers({ cookie }));
  expect(identity).not.toBeNull();
  expect(await expiresAt(t)).toBe(signedInUntil + 2 * DAY);
  expect(setCookies.some((c) => /session_token=/.test(c))).toBe(true);

  // Right after, nothing is due, so no new cookie.
  expect((await sessionFromHeaders(new Headers({ cookie }))).setCookies).toEqual([]);
});

test("each session has a tag of its own, the same on every check", async () => {
  await newTest();
  const first = await signIn();
  const second = await signInAgain();
  const tagOf = async (cookie: string) =>
    (await sessionFromHeaders(new Headers({ cookie }))).sessionTag;
  const tag = await tagOf(first);
  expect(tag).toMatch(/^[0-9a-f]{16}$/);
  expect(await tagOf(first)).toBe(tag);
  expect(await tagOf(second)).not.toBe(tag);
  expect(await tagOf("")).toBeNull();
});

// ---------- the audit log ----------

const PASSWORD = "a long enough password";
const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36";

/** A Better Auth user with a person, as an accepted invitation leaves them. */
async function addSignedUpPerson(t: Test, handle: string): Promise<void> {
  const { user } = await createAuth({ allowSignUp: true }).api.signUpEmail({
    body: { email: `${handle}@example.com`, password: PASSWORD, name: handle },
  });
  await addPerson(t, handle);
  await t.run(
    async (db) =>
      await db.exec(sql`update people set auth_user_id = ${user.id} where handle = ${handle}`),
  );
}

/** POSTs to a Better Auth route as a browser at 203.0.113.9. */
async function post(path: string, body: unknown, cookie?: string): Promise<Response> {
  return await authHandler(
    new Request(`${SITE}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: SITE,
        "x-real-ip": "203.0.113.9",
        "user-agent": BROWSER,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

function cookieOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0]!.trim())
    .join("; ");
}

async function auditRows(t: Test): Promise<AuditEntry[]> {
  return await t.run(
    async (db) => await db.many<AuditEntry>(sql`select * from audit_log order by at, action`),
  );
}

function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

test("sign-ins and failed sign-ins of known people are recorded with address and browser", async () => {
  const t = await newTest();
  await addSignedUpPerson(t, "ana");

  expect(
    (await post("/sign-in/email", { email: "ana@example.com", password: PASSWORD })).status,
  ).toBe(200);
  tick();
  const wrong = { email: "ana@example.com", password: "not the password" };
  expect((await post("/sign-in/email", wrong)).status).toBe(401);
  // An email that belongs to nobody is never recorded.
  const nobody = { email: "nobody@example.com", password: PASSWORD };
  expect((await post("/sign-in/email", nobody)).status).toBe(401);
  tick();
  await t.run(
    async (db) => await db.exec(sql`update people set disabled_at = 1 where handle = 'ana'`),
  );
  expect(
    (await post("/sign-in/email", { email: "ana@example.com", password: PASSWORD })).status,
  ).toBe(401);
  await t.run(
    async (db) => await db.exec(sql`update people set disabled_at = null where handle = 'ana'`),
  );
  // Server code checking a password (invites.ts) sends no headers: counted, not recorded.
  await createAuth().api.signInEmail({ body: { email: "ana@example.com", password: PASSWORD } });

  const rows = await auditRows(t);
  expect(rows.map((r) => [r.action, r.actor, r.target, r.details])).toEqual([
    ["auth.signed_in", "user:ana", "user:ana", { method: "password" }],
    ["auth.sign_in_failed", "anonymous", "user:ana", { reason: "wrong_password", locked: false }],
    ["auth.sign_in_failed", "anonymous", "user:ana", { reason: "disabled", locked: false }],
  ]);
  for (const row of rows) expect(row).toMatchObject({ ip: "203.0.113.9", userAgent: BROWSER });
  expect(JSON.stringify(rows)).not.toContain(PASSWORD);
});

test("password changes, reset requests and resets are recorded", async () => {
  vi.stubEnv("SENDGRID_API_KEY", "SG.test-key");
  vi.stubEnv("EMAIL_FROM", "Factory <no-reply@example.com>");
  const t = await newTest();
  await addSignedUpPerson(t, "ana");
  const signedIn = await post("/sign-in/email", { email: "ana@example.com", password: PASSWORD });
  tick();
  const changed = await post(
    "/change-password",
    { currentPassword: PASSWORD, newPassword: "another long password", revokeOtherSessions: true },
    cookieOf(signedIn),
  );
  expect(changed.status).toBe(200);
  // A wrong current password changes nothing and writes nothing.
  const refused = await post(
    "/change-password",
    { currentPassword: "not the password", newPassword: "a third long password" },
    cookieOf(changed),
  );
  expect(refused.status).toBe(400);
  tick();
  expect((await post("/request-password-reset", { email: "ana@example.com" })).status).toBe(200);
  expect((await post("/request-password-reset", { email: "nobody@example.com" })).status).toBe(200);
  await t.finishAfterWork();
  const token = /token=([^\s&]+)/.exec(sent[0]?.text ?? "")?.[1];
  expect(token).toBeDefined();
  tick();
  const reset = await post("/reset-password", {
    newPassword: "a fourth long password",
    token: decodeURIComponent(token!),
  });
  expect(reset.status).toBe(200);

  const rows = await auditRows(t);
  expect(rows.map((r) => [r.action, r.actor, r.target, r.details])).toEqual([
    ["auth.signed_in", "user:ana", "user:ana", { method: "password" }],
    ["auth.password_changed", "user:ana", "user:ana", { otherSessionsEnded: true }],
    ["auth.password_reset_requested", "anonymous", "user:ana", {}],
    ["auth.password_reset", "user:ana", "user:ana", { sessionsEnded: true }],
  ]);
  for (const row of rows) expect(row).toMatchObject({ ip: "203.0.113.9", userAgent: BROWSER });
  expect(JSON.stringify(rows)).not.toContain(token);
});
