import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleRpc } from "~/server/rpc";

// Runs the /api/rpc handler with the backend stubbed: no database and no session store.

const backend = vi.hoisted(() => ({
  run: (_name: string): Promise<unknown> => Promise.resolve({ ok: 1 }),
  options: [] as unknown[],
  identity: null as { subject: string } | null,
  charges: [] as unknown[],
  refuse: null as unknown,
}));

vi.mock("@birdwatch/factory-backend/api", () => ({
  publicFunction: (name: string) =>
    ({ "board.me": "query", "board.search": "query", "board.post": "mutation" })[name]
      ? { kind: name === "board.post" ? "mutation" : "query", name }
      : null,
}));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  sessionFromHeaders: () =>
    Promise.resolve({ identity: backend.identity, setCookies: ["s=1; Path=/"] }),
}));

vi.mock("@birdwatch/factory-backend/rateLimits", () => ({
  chargeViewer: (input: unknown) => {
    backend.charges.push(input);
    return Promise.resolve(backend.refuse);
  },
}));

vi.mock("@birdwatch/factory-backend/functions", () => ({
  runFunction: (fn: { name: string }, _args: unknown, options: unknown) => {
    backend.options.push(options);
    return backend.run(fn.name);
  },
}));

const TIMING = /^app;dur=\d+(\.\d+)?;desc="([^"]*)"$/;

function call(body: unknown, headers: Record<string, string> = {}) {
  return handleRpc(
    new Request("https://factory.test/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

const desc = (response: Response) => TIMING.exec(response.headers.get("server-timing") ?? "")?.[2];

beforeEach(() => {
  backend.run = () => Promise.resolve({ ok: 1 });
  backend.identity = null;
  backend.charges = [];
  backend.options = [];
  backend.refuse = null;
});

describe("the audit log on /api/rpc", () => {
  it("gives the function the client's IP address and browser", async () => {
    backend.identity = { subject: "auth_ada" };
    await call(
      { kind: "mutation", name: "board.post", args: {}, origin: "tab-1" },
      { "x-real-ip": "203.0.113.9", "user-agent": "test-browser" },
    );
    expect(backend.options).toEqual([
      {
        identity: { subject: "auth_ada" },
        origin: "tab-1",
        request: { ip: "203.0.113.9", userAgent: "test-browser" },
      },
    ]);
  });
});

describe("Server-Timing on /api/rpc", () => {
  it("names the function on a successful answer", async () => {
    const response = await call({ kind: "query", name: "board.me", args: {}, origin: null });
    expect(response.status).toBe(200);
    expect(response.headers.get("server-timing")).toMatch(TIMING);
    expect(desc(response)).toBe("board.me");
  });

  it("names the function when it fails", async () => {
    backend.run = () =>
      Promise.reject(new BoardError({ code: "forbidden", message: "No.", status: 403 }));
    const response = await call({ kind: "mutation", name: "board.post", args: {}, origin: null });
    expect(response.status).toBe(403);
    expect(desc(response)).toBe("board.post");
  });

  it("says rpc when the request names no known function", async () => {
    const unknown = await call({ kind: "query", name: "board.caf\u00e9", args: {}, origin: null });
    expect(unknown.status).toBe(404);
    expect(desc(unknown)).toBe("rpc");
    const invalid = await call({ nope: true });
    expect(invalid.status).toBe(400);
    expect(desc(invalid)).toBe("rpc");
  });
});

describe("rate limits on /api/rpc", () => {
  it("charges a query as a read and a mutation as a write, by name", async () => {
    backend.identity = { subject: "auth_ada" };
    await call({ kind: "query", name: "board.search", args: {}, origin: null });
    await call({ kind: "mutation", name: "board.post", args: {}, origin: null });
    expect(backend.charges).toEqual([
      {
        identity: { subject: "auth_ada" },
        ip: expect.anything(),
        kind: "read",
        name: "board.search",
      },
      {
        identity: { subject: "auth_ada" },
        ip: expect.anything(),
        kind: "write",
        name: "board.post",
      },
    ]);
  });

  it("charges an IPv6 client by its /64 network, and passes the whole address on", async () => {
    await call(
      { kind: "query", name: "board.me", args: {}, origin: null },
      { "x-real-ip": "2001:db8:85a3:1:2:3:4:5" },
    );
    expect(backend.charges).toMatchObject([{ ip: "2001:0db8:85a3:0001:0000:0000:0000:0000" }]);
    expect(backend.options).toMatchObject([{ request: { ip: "2001:db8:85a3:1:2:3:4:5" } }]);
  });

  it("charges a call without a session to the client IP", async () => {
    await call(
      { kind: "query", name: "board.me", args: {}, origin: null },
      { "x-real-ip": "203.0.113.9" },
    );
    expect(backend.charges).toEqual([
      { identity: null, ip: "203.0.113.9", kind: "read", name: "board.me" },
    ]);
  });

  it("answers 429 with Retry-After and does not run the function", async () => {
    let ran = false;
    backend.run = () => {
      ran = true;
      return Promise.resolve({ ok: 1 });
    };
    backend.refuse = new BoardError({
      code: "rate_limited",
      message: "Too many requests for this address: 300 requests a minute.",
      status: 429,
      retryAfter: 7,
    });
    const response = await call({ kind: "query", name: "board.me", args: {}, origin: null });
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(response.headers.get("set-cookie")).toBe("s=1; Path=/");
    expect(desc(response)).toBe("board.me");
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: "rate_limited",
        message: "Too many requests for this address: 300 requests a minute.",
        status: 429,
        retryAfter: 7,
      },
    });
    expect(ran).toBe(false);
  });

  it("sends no Retry-After on other errors", async () => {
    backend.run = () =>
      Promise.reject(new BoardError({ code: "forbidden", message: "No.", status: 403 }));
    const response = await call({ kind: "mutation", name: "board.post", args: {}, origin: null });
    expect(response.headers.get("retry-after")).toBe(null);
  });
});
