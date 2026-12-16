// Sessions: checking one never extends it unless the caller can pass the new cookie on.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { authHandler, createAuth, identityFromHeaders, sessionFromHeaders } from "./auth";
import { sql } from "./db/sql";
import { newTest, type Test } from "./test/setup";

const SITE = "https://factory.example.com";
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);

beforeEach(() => {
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
