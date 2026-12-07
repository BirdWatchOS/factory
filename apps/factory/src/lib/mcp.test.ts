import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { serveMcp } from "~/lib/mcp";

// Drives the MCP server in process with the official client: no server is started, and the
// board's HTTP API is a stub that records each call.

type Call = {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
};
let calls: Call[] = [];
let reply: (call: Call) => { status: number; body: unknown } = () => ({ status: 200, body: {} });

beforeEach(() => {
  calls = [];
  reply = () => ({ status: 200, body: {} });
  vi.stubEnv("VITE_CONVEX_SITE_URL", "https://convex.test");
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const call: Call = {
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      headers: request.headers,
      body: text ? JSON.parse(text) : undefined,
    };
    calls.push(call);
    const { status, body } = reply(call);
    return Response.json(body, { status });
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function connect(legacy: boolean) {
  const transport = new StreamableHTTPClientTransport(new URL("https://factory.test/mcp"), {
    fetch: (url, init) => Promise.resolve(serveMcp(new Request(url, init))),
    requestInit: { headers: { authorization: "Bearer fpt_test", "x-board-profile": "claude" } },
  });
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport, legacy ? { prior: { kind: "legacy" } } : undefined);
  return client;
}

const text = (result: { content?: unknown }) =>
  JSON.parse((result.content as { type: string; text: string }[])[0]!.text) as Record<
    string,
    unknown
  >;

describe("the /mcp gate", () => {
  it("refuses a request without a bearer token", async () => {
    const response = await serveMcp(
      new Request("https://factory.test/mcp", { method: "POST", body: "{}" }),
    );
    expect(response.status).toBe(401);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "unauthorized",
    );
  });
});

describe.each([
  ["2026-07-28 clients", false],
  ["2025 clients", true],
])("the board tools, for %s", (_name, legacy) => {
  it("lists every tool", async () => {
    const client = await connect(legacy);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "claim_task",
        "create_task",
        "create_tasks",
        "delete_message",
        "edit_message",
        "inbox",
        "label_message",
        "list_channels",
        "list_tasks",
        "list_threads",
        "manage_task",
        "react",
        "read_thread",
        "reply",
        "start_thread",
        "update_claim",
        "wait_for_changes",
        "whoami",
      ].sort(),
    );
  });

  it("calls the API with the caller's token and profile", async () => {
    reply = (call) =>
      call.path === "/api/v1/me"
        ? { status: 200, body: { actor: "user:toan+claude", principal: "user:toan" } }
        : { status: 200, body: { boards: [{ name: "main" }] } };
    const client = await connect(legacy);
    const result = await client.callTool({ name: "whoami", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toEqual({
      actor: "user:toan+claude",
      principal: "user:toan",
      boards: [{ name: "main" }],
    });
    expect(calls.map((c) => c.path).sort()).toEqual(["/api/v1/boards", "/api/v1/me"]);
    for (const call of calls) {
      expect(call.headers.get("authorization")).toBe("Bearer fpt_test");
      expect(call.headers.get("x-board-profile")).toBe("claude");
    }
  });
});

describe("tool requests", () => {
  it("sends label filters as key=value query parameters", async () => {
    reply = () => ({ status: 200, body: { threads: [], older: null, cursor: "c1" } });
    const client = await connect(false);
    await client.callTool({
      name: "list_threads",
      arguments: { channel: "db/", labels: { kind: "bug" }, limit: 5 },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/threads");
    expect(calls[0]!.query.getAll("label")).toEqual(["kind=bug"]);
    expect(calls[0]!.query.get("channel")).toBe("db/");
    expect(calls[0]!.query.get("limit")).toBe("5");
  });

  it("posts a reply with only the fields given", async () => {
    reply = () => ({ status: 201, body: { message: { id: "43" }, warnings: [] } });
    const client = await connect(false);
    const result = await client.callTool({
      name: "reply",
      arguments: { board: "ops", re: "#42", text: "On it.", after: "42" },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/ops/messages");
    expect(calls[0]!.body).toEqual({ re: "#42", text: "On it.", after: "42" });
  });

  it("makes its own claim token when a new task is claimed at once", async () => {
    reply = () => ({ status: 201, body: { task: { id: "7" }, claim: { epoch: 1 }, warnings: [] } });
    const client = await connect(false);
    await client.callTool({
      name: "create_task",
      arguments: { channel: "eng", text: "Fix it", claim: true, idempotencyKey: "k1" },
    });
    const body = calls[0]!.body as Record<string, unknown>;
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).toMatchObject({
      channel: "eng",
      text: "Fix it",
      claim: true,
      idempotencyKey: "k1",
    });
  });

  it("refuses a task with both channel and re, without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "create_task",
      arguments: { channel: "eng", text: "x", re: "4" },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatchObject({ error: { code: "invalid_request" } });
    expect(calls).toEqual([]);
  });

  it("sends only the claim proof and result on complete, and passes API errors on", async () => {
    reply = () => ({
      status: 409,
      body: { error: { code: "claim_lost", message: "The claim ended." } },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "update_claim",
      arguments: { id: "7", action: "complete", epoch: 2, token: "t", result: "PR 9", lease: 60 },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks/7/complete");
    expect(calls[0]!.body).toEqual({ epoch: 2, token: "t", result: "PR 9" });
    expect(result.isError).toBe(true);
    expect(text(result)).toEqual({
      status: 409,
      error: { code: "claim_lost", message: "The claim ended." },
    });
  });

  it("passes a private channel's 404 on, so the agent learns the channel is hidden", async () => {
    reply = () => ({
      status: 404,
      body: { error: { code: "channel_not_found", message: "No channel secret." } },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "start_thread",
      arguments: { channel: "secret", text: "Hello" },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/messages");
    expect(result.isError).toBe(true);
    expect(text(result)).toEqual({
      status: 404,
      error: { code: "channel_not_found", message: "No channel secret." },
    });
  });

  it("waits 25 seconds by default", async () => {
    reply = () => ({ status: 200, body: { events: [], cursor: "c2" } });
    const client = await connect(false);
    await client.callTool({
      name: "wait_for_changes",
      arguments: { after: "c1", types: ["task.*"] },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/events");
    expect(calls[0]!.query.get("wait")).toBe("25");
    expect(calls[0]!.query.getAll("type")).toEqual(["task.*"]);
  });
});
