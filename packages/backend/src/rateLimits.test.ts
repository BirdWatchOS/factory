import { afterEach, describe, expect, test, vi } from "vitest";

import { handleBoardApi } from "./http";
import { sql } from "./db/sql";
import { sha256Hex } from "./lib/hash";
import { LIMITS, type Limits, rateLimitPrefix, ratelimitLimiter } from "./lib/limiter";
import { chargeToken, chargeViewer } from "./rateLimits";
import { getRuntime, setRuntime } from "./runtime";
import { addBoard, addPerson, newTest, type Test } from "./test/setup";

const api = (path: string, token: string | null, init: RequestInit = {}) =>
  handleBoardApi(
    new Request(`https://factory.test/api/v1${path}`, {
      ...init,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    }),
  );
const post = (path: string, token: string, body: unknown) =>
  api(path, token, { method: "POST", body: JSON.stringify(body) });

async function addToken(t: Test, principal: string, name = "test"): Promise<string> {
  const service = principal.startsWith("service:");
  const token = `${service ? "fsk_" : "fpt_"}${principal.replace(/\W/g, "_")}_${name}`;
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: service ? "service" : "person",
      name,
      principal,
      hash: sha256Hex(token),
      hint: "test",
      can: service ? [{ channel: "*", can: ["read", "post", "label"] }] : null,
      createdBy: "user:ada",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

async function setup(limits: Partial<Limits>) {
  const t = await newTest({ limits });
  await addBoard(t);
  await addPerson(t, "ada", "owner");
  await addPerson(t, "bob");
  return { t, ada: await addToken(t, "user:ada"), bob: await addToken(t, "user:bob") };
}

async function statuses(count: number, send: () => Promise<Response>): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push((await send()).status);
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the HTTP API's rate limits", () => {
  test("a token over its read limit gets 429 with Retry-After; another token does not", async () => {
    const { ada, bob } = await setup({ tokenRead: 5 });
    expect(await statuses(5, () => api("/me", ada))).toEqual([200, 200, 200, 200, 200]);
    const refused = await api("/me", ada);
    expect(refused.status).toBe(429);
    const retryAfter = Number(refused.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const body = (await refused.json()) as { error: Record<string, unknown> };
    expect(body.error).toEqual({
      code: "rate_limited",
      message: expect.stringContaining("5 reads a minute") as unknown,
      retryAfter,
    });
    expect(refused.headers.get("Server-Timing")).toMatch(/^app;dur=/);
    expect((await api("/me", bob)).status).toBe(200);
  });

  test("reads and writes count apart", async () => {
    const { ada } = await setup({ tokenWrite: 2 });
    const thread = { channel: "general", title: "Hello", text: "Hi" };
    expect(await statuses(2, () => post("/boards/main/messages", ada, thread))).toEqual([201, 201]);
    const refused = await post("/boards/main/messages", ada, thread);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain(
      "2 writes a minute",
    );
    expect((await api("/boards/main/threads", ada)).status).toBe(200);
  });

  test("a principal's limit holds across its tokens; a service is its own principal", async () => {
    const { t, ada } = await setup({ tokenRead: 5, principalRead: 8 });
    const second = await addToken(t, "user:ada", "second");
    const service = await addToken(t, "service:ci");
    expect(await statuses(5, () => api("/me", ada))).toEqual(Array(5).fill(200));
    expect(await statuses(3, () => api("/me", second))).toEqual(Array(3).fill(200));
    const refused = await api("/me", second);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toContain(
      "user:ada across its tokens",
    );
    expect((await api("/me", service)).status).toBe(200);
  });

  test("preCharged skips the read and write limits but not the search limit", async () => {
    const { t, ada } = await setup({ tokenSearch: 1 });
    const hash = sha256Hex(ada);
    const inProcess = (path: string) =>
      handleBoardApi(
        new Request(`https://factory.test/api/v1${path}`, {
          headers: { Authorization: `Bearer ${ada}` },
        }),
        { preCharged: true },
      );
    expect((await inProcess("/me")).status).toBe(200);
    expect(t.limiter.taken("tokenRead", hash)).toBe(0);
    expect(t.limiter.taken("principalRead", "user:ada")).toBe(0);
    expect((await inProcess("/boards/main/search?q=x")).status).not.toBe(429);
    expect((await inProcess("/boards/main/search?q=x")).status).toBe(429);
    expect(t.limiter.taken("tokenSearch", hash)).toBe(2);
    expect(t.limiter.taken("tokenRead", hash)).toBe(0);
  });

  test("anything but { preCharged: true } as the second argument still charges", async () => {
    const { t, ada } = await setup({});
    const request = new Request("https://factory.test/api/v1/me", {
      headers: { Authorization: `Bearer ${ada}` },
    });
    // A Next.js route handler is called with (request, { params }).
    await handleBoardApi(request, { params: Promise.resolve({}) } as never);
    expect(t.limiter.taken("tokenRead", sha256Hex(ada))).toBe(1);
  });

  test("a long poll counts once", async () => {
    const { t, ada } = await setup({});
    const response = await api("/boards/main/events?wait=1", ada);
    expect(response.status).toBe(200);
    expect(t.limiter.taken("tokenRead", sha256Hex(ada))).toBe(1);
  });

  test("the window moves on, and the refused token is served again", async () => {
    const { t, ada } = await setup({ tokenRead: 1 });
    expect((await api("/me", ada)).status).toBe(200);
    expect((await api("/me", ada)).status).toBe(429);
    t.limiter.advance(60_000);
    expect((await api("/me", ada)).status).toBe(200);
  });

  test("an unknown token is charged on its hash alone and still gets 401", async () => {
    const { t } = await setup({});
    const made = "fpt_made-up-token";
    expect((await api("/me", made)).status).toBe(401);
    expect(t.limiter.keys("tokenRead")).toEqual([sha256Hex(made)]);
    expect(t.limiter.keys("principalRead")).toEqual([]);
    expect((await api("/me", null)).status).toBe(401);
    expect(t.limiter.keys("tokenRead")).toHaveLength(1);
  });

  test("a revoked token is not charged to its principal", async () => {
    const { t, ada } = await setup({});
    await t.run(async (db) => {
      await db.exec(
        sql`update tokens set revoked_at = ${Date.now()} where hash = ${sha256Hex(ada)}`,
      );
    });
    expect((await api("/me", ada)).status).toBe(401);
    expect(t.limiter.keys("principalRead")).toEqual([]);
  });

  test("bucket keys never hold the raw token", async () => {
    const { t, ada } = await setup({});
    await api("/me", ada);
    await post("/boards/main/messages", ada, { channel: "general", title: "Hi", text: "Hi" });
    for (const bucket of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
      for (const key of t.limiter.keys(bucket)) expect(key).not.toContain(ada);
    }
  });

  test("when the counts cannot be read, requests go through and it is logged once", async () => {
    const { ada } = await setup({});
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setRuntime({
      ...getRuntime(),
      limiter: { limits: LIMITS, take: () => Promise.reject(new Error("Redis is down")) },
    });
    expect(await statuses(3, () => api("/me", ada))).toEqual([200, 200, 200]);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  test("a claim survives a 429: renewals pass, and the same call retried later keeps it", async () => {
    const { t, ada } = await setup({ tokenWrite: 2 });
    const created = await post("/boards/main/tasks", ada, { title: "Fix it", claim: true });
    expect(created.status).toBe(201);
    const { task, claim } = (await created.json()) as {
      task: { id: string };
      claim: { epoch: number; token: string };
    };
    const proof = { epoch: claim.epoch, token: claim.token };
    expect(
      (await post(`/boards/main/messages`, ada, { re: task.id, text: "Working" })).status,
    ).toBe(201);
    const complete = () =>
      post(`/boards/main/tasks/${task.id}/complete`, ada, { ...proof, result: "Done" });
    const refused = await complete();
    expect(refused.status).toBe(429);
    // Renewals have their own limit, so the claim stays alive while writes wait.
    expect((await post(`/boards/main/tasks/${task.id}/renew`, ada, proof)).status).toBe(200);
    t.limiter.advance(Number(refused.headers.get("Retry-After")) * 1000);
    const retried = await complete();
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ task: { state: "completed" } });
  });
});

describe("the web app's rate limits", () => {
  test("signed-in people run in shadow mode: counted and logged, never refused", async () => {
    const t = await newTest({ limits: { personRead: 2, personSearch: 1 } });
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const identity = { subject: "auth_ada" };
    for (let i = 0; i < 4; i++) {
      expect(await chargeViewer({ identity, ip: null, kind: "read", name: "board.me" })).toBe(null);
    }
    expect(t.limiter.taken("personRead", "auth_ada")).toBe(4);
    expect(warned).toHaveBeenCalledTimes(1);
    await chargeViewer({ identity, ip: null, kind: "read", name: "board.search" });
    expect(t.limiter.taken("personSearch", "auth_ada")).toBe(1);
    await chargeViewer({ identity, ip: null, kind: "write", name: "board.post" });
    expect(t.limiter.taken("personWrite", "auth_ada")).toBe(1);
  });

  test("calls without a session are limited per client IP", async () => {
    await newTest({ limits: { anonymous: 2 } });
    const call = (ip: string) =>
      chargeViewer({ identity: null, ip, kind: "read", name: "invites.lookup" });
    expect(await call("203.0.113.9")).toBe(null);
    expect(await call("203.0.113.9")).toBe(null);
    const refused = await call("203.0.113.9");
    expect(refused?.data).toMatchObject({ code: "rate_limited", status: 429 });
    expect(refused?.data.retryAfter).toBeGreaterThanOrEqual(1);
    expect(refused?.data.message).toContain("2 requests a minute");
    expect(await call("198.51.100.7")).toBe(null);
  });
});

describe("the limits", () => {
  test("match the plan's numbers per token", () => {
    expect(LIMITS).toMatchObject({ tokenRead: 600, tokenWrite: 120, tokenSearch: 60 });
    expect(LIMITS).toMatchObject({
      principalRead: 1200,
      principalWrite: 240,
      principalSearch: 120,
    });
    expect(LIMITS).toMatchObject({ personRead: 3000, personWrite: 600, personSearch: 240 });
    expect(LIMITS.anonymous).toBe(300);
  });

  test("a search counts toward the search limits of the token and its principal", async () => {
    const { t, ada } = await setup({});
    expect(await chargeToken(ada, "search")).toBe(null);
    expect(t.limiter.taken("tokenSearch", sha256Hex(ada))).toBe(1);
    expect(t.limiter.taken("principalSearch", "user:ada")).toBe(1);
  });
});

describe("the Upstash limiter", () => {
  const answer = (result: Partial<{ success: boolean; reset: number; reason: string }>) => ({
    limit: vi.fn(() =>
      Promise.resolve({ success: true, reset: 0, pending: Promise.resolve("bg"), ...result }),
    ),
  });

  test("turns the reset time into whole seconds to wait", async () => {
    const waited: Promise<unknown>[] = [];
    const ratelimit = answer({ success: false, reset: Date.now() + 11_500 });
    const limiter = ratelimitLimiter(
      LIMITS,
      () => ratelimit,
      (work) => waited.push(work),
    );
    expect(await limiter.take("tokenRead", "k")).toEqual({ ok: false, retryAfter: 12 });
    expect(ratelimit.limit).toHaveBeenCalledWith("k");
    expect(waited).toHaveLength(1);
    expect(await waited[0]).toBe("bg");
  });

  test("lets a request through, and the check throws, when Redis timed out", async () => {
    const limiter = ratelimitLimiter(
      LIMITS,
      () => answer({ reason: "timeout" }),
      () => undefined,
    );
    await expect(limiter.take("tokenRead", "k")).rejects.toThrow(/took over/);
    expect(
      await ratelimitLimiter(
        LIMITS,
        () => answer({}),
        () => undefined,
      ).take("tokenRead", "k"),
    ).toEqual({ ok: true });
  });

  test("keys each bucket under the deployment's host", () => {
    expect(rateLimitPrefix("dev.factory.birdwatch.com", "tokenRead")).toBe(
      "factory:rl:dev.factory.birdwatch.com:tokenRead",
    );
  });
});
