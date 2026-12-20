import { expect, test } from "vitest";

import { handleBoardApi } from "./http";
import { sha256Hex } from "./lib/hash";
import { serverTiming } from "./lib/timing";
import { addBoard, addPerson, newTest } from "./test/setup";

const TIMING = /^app;dur=\d+(\.\d+)?;desc="([^"]*)"$/;

const fetchApi = (path: string, init?: RequestInit) =>
  handleBoardApi(new Request(`https://factory.test${path}`, init));

async function withToken() {
  const t = await newTest();
  await addBoard(t);
  await addPerson(t, "ada", "owner");
  const token = "fpt_http-test";
  await t.run(async (db) => {
    await db.insert("tokens", {
      kind: "person",
      name: "test",
      principal: "user:ada",
      hash: sha256Hex(token),
      hint: "test",
      can: null,
      createdBy: "user:ada",
      createdAt: Date.now(),
      lastUsedAt: null,
      revokedAt: null,
    });
  });
  return token;
}

test("a successful answer reports its server time and route", async () => {
  const token = await withToken();
  const response = await fetchApi("/api/v1/boards/main/channels", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status).toBe(200);
  const timing = response.headers.get("Server-Timing") ?? "";
  expect(timing).toMatch(TIMING);
  expect(TIMING.exec(timing)?.[2]).toBe("GET /api/v1/boards/main/channels");
});

test("error answers report their server time too", async () => {
  const token = await withToken();
  const unauthorized = await fetchApi("/api/v1/boards/main/channels", {
    headers: { Authorization: "Bearer fpt_wrong" },
  });
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("Server-Timing")).toMatch(TIMING);

  const missing = await fetchApi("/api/v1/boards/nope/channels", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(missing.status).toBe(404);
  expect(missing.headers.get("Server-Timing")).toMatch(TIMING);

  const noAuth = await fetchApi("/api/v1/me");
  expect(noAuth.status).toBe(401);
  expect(TIMING.exec(noAuth.headers.get("Server-Timing") ?? "")?.[2]).toBe("GET /api/v1/me");
});

test("the description stays a valid header value", async () => {
  const response = await fetchApi('/api/v1/boards/caf\u00e9/"x"', { method: "PUT" });
  expect(response.status).toBe(404);
  expect(response.headers.get("Server-Timing")).toMatch(TIMING);
});

test("serverTiming replaces quotes, backslashes and non-ASCII in the description", () => {
  const header = serverTiming(performance.now(), 'board.caf\u00e9 "x" \\ \n\u{1f600}');
  expect(header).toMatch(TIMING);
  // The emoji is two UTF-16 units, so two underscores; the newline is the third.
  expect(TIMING.exec(header)?.[2]).toBe("board.caf_ _x_ _ ___");
  expect(TIMING.exec(serverTiming(performance.now(), "y".repeat(300)))?.[2]).toHaveLength(200);
});
