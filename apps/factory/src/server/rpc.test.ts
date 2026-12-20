import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleRpc } from "~/server/rpc";

// Runs the /api/rpc handler with the backend stubbed: no database and no session store.

const backend = vi.hoisted(() => ({
  run: (_name: string): Promise<unknown> => Promise.resolve({ ok: 1 }),
}));

vi.mock("@birdwatch/factory-backend/api", () => ({
  publicFunction: (name: string) =>
    name === "board.me" || name === "board.post"
      ? { kind: name === "board.me" ? "query" : "mutation", name }
      : null,
}));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  sessionFromHeaders: () => Promise.resolve({ identity: null, setCookies: [] }),
}));

vi.mock("@birdwatch/factory-backend/functions", () => ({
  runFunction: (fn: { name: string }) => backend.run(fn.name),
}));

const TIMING = /^app;dur=\d+(\.\d+)?;desc="([^"]*)"$/;

function call(body: unknown) {
  return handleRpc(
    new Request("https://factory.test/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const desc = (response: Response) => TIMING.exec(response.headers.get("server-timing") ?? "")?.[2];

beforeEach(() => {
  backend.run = () => Promise.resolve({ ok: 1 });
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
