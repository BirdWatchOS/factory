import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { serveMcp } from "~/lib/mcp";

// Drives the MCP server in process with the official client: no server is started, the board's
// HTTP API is a stub that records each call, and the rate limit charge is a stub that records
// each charge.

const boardApi = vi.hoisted(() => ({
  handle: (_request: Request, _options?: { preCharged?: boolean }): Promise<Response> =>
    Promise.resolve(new Response(null)),
}));

vi.mock("@birdwatch/factory-backend/http", () => ({
  handleBoardApi: (request: Request, options?: { preCharged?: boolean }) =>
    boardApi.handle(request, options),
}));

const limits = vi.hoisted(() => ({
  charges: [] as Array<{ token: string; charges: string[]; cost?: number }>,
  refuse: null as BoardError | null,
}));

vi.mock("@birdwatch/factory-backend/rateLimits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@birdwatch/factory-backend/rateLimits")>()),
  chargeToken: (token: string, charges: string[], cost?: number) => {
    limits.charges.push({ token, charges, cost });
    return Promise.resolve(limits.refuse);
  },
}));

type Call = {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  preCharged: boolean | undefined;
};
let calls: Call[] = [];
let reply: (call: Call) => { status: number; body: unknown } = () => ({ status: 200, body: {} });

beforeEach(() => {
  calls = [];
  limits.charges = [];
  limits.refuse = null;
  reply = () => ({ status: 200, body: {} });
  boardApi.handle = async (request, options) => {
    const url = new URL(request.url);
    const text = await request.text();
    const call: Call = {
      method: request.method,
      path: url.pathname,
      query: url.searchParams,
      headers: request.headers,
      body: text ? JSON.parse(text) : undefined,
      preCharged: options?.preCharged,
    };
    calls.push(call);
    const { status, body } = reply(call);
    return Response.json(body, { status });
  };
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
        "link",
        "list_channels",
        "list_tasks",
        "list_threads",
        "manage_task",
        "react",
        "read_thread",
        "reply",
        "search",
        "start_thread",
        "unlink",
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
  it.each(["1765000000000:1765000000000.001", 1765000000000])(
    "passes thread paging boundary %s unchanged",
    async (before) => {
      reply = () => ({ status: 200, body: { threads: [], older: null, cursor: "c1" } });
      const client = await connect(false);
      const result = await client.callTool({ name: "list_threads", arguments: { before } });
      expect(result.isError).toBeFalsy();
      expect(calls[0]!.query.get("before")).toBe(String(before));
    },
  );

  it("searches with only the arguments given, and passes next back unchanged", async () => {
    reply = () => ({ status: 200, body: { results: [], next: null } });
    const client = await connect(false);
    const result = await client.callTool({
      name: "search",
      arguments: { q: '"deploy failed" -staging depl*', channel: "db/", limit: 5, next: "eyJy" },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/search");
    expect(Object.fromEntries(calls[0]!.query)).toEqual({
      q: '"deploy failed" -staging depl*',
      channel: "db/",
      limit: "5",
      next: "eyJy",
    });
    expect(text(result)).toEqual({ results: [], next: null });
  });

  it("reads a thread page with only the arguments given", async () => {
    const page = { root: { id: "42" }, replies: [], older: "50", next: "60", replyCount: 450 };
    reply = () => ({ status: 200, body: page });
    const client = await connect(false);
    const result = await client.callTool({
      name: "read_thread",
      arguments: { id: "#42", around: "#55", limit: 10 },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("GET");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/threads/42");
    expect(Object.fromEntries(calls[0]!.query)).toEqual({ around: "55", limit: "10" });
    expect(text(result)).toEqual(page);
    calls.length = 0;
    await client.callTool({ name: "read_thread", arguments: { id: "42", before: page.older } });
    expect(Object.fromEntries(calls[0]!.query)).toEqual({ before: "50" });
  });

  it("passes a blank or padded search to the API, as GET /search takes it", async () => {
    reply = () => ({ status: 200, body: { results: [], next: null } });
    const client = await connect(false);
    const blank = await client.callTool({ name: "search", arguments: { q: "" } });
    expect(blank.isError).toBeFalsy();
    expect(calls[0]!.query.get("q")).toBe("");
    // The server trims before it counts the 200 characters.
    const padded = `     ${"x".repeat(200)}`;
    const long = await client.callTool({ name: "search", arguments: { q: padded } });
    expect(long.isError).toBeFalsy();
    expect(calls[1]!.query.get("q")).toBe(padded);
  });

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

  it("starts a titled thread with only the fields given", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "start_thread",
      arguments: { channel: "db", title: "Compaction failures", text: "What is failing?" },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/messages");
    expect(calls[0]!.body).toEqual({
      channel: "db",
      title: "Compaction failures",
      text: "What is failing?",
    });
  });

  it("creates a standalone task and maps its brief to text", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "create_task",
      arguments: {
        title: "Fix compaction",
        brief: "Reproduce the failure",
        links: ["#42"],
        lease: 60,
      },
    });
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks");
    expect(calls[0]!.body).toEqual({
      title: "Fix compaction",
      text: "Reproduce the failure",
      links: ["#42"],
    });
  });

  it("forwards batch briefs to the HTTP API", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "create_tasks",
      arguments: {
        tasks: [
          { key: "first", title: "Reproduce", brief: "Run the failing case", links: ["42"] },
          { title: "Fix", needs: [{ key: "first" }] },
        ],
        idempotencyKey: "batch-1",
      },
    });
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks/batch");
    expect(calls[0]!.body).toEqual({
      tasks: [
        { key: "first", title: "Reproduce", brief: "Run the failing case", links: ["42"] },
        { title: "Fix", needs: [{ key: "first" }] },
      ],
      idempotencyKey: "batch-1",
    });
  });

  it.each([
    ["link", "links"],
    ["unlink", "links/delete"],
  ])("%s posts the two root IDs", async (name, route) => {
    reply = () => ({
      status: 200,
      body: name === "link" ? { link: { id: "43" } } : { removed: true },
    });
    const client = await connect(false);
    const result = await client.callTool({ name, arguments: { from: "#42", to: "43" } });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe(`/api/v1/boards/main/${route}`);
    expect(calls[0]!.body).toEqual({ from: "#42", to: "43" });
    expect(text(result)).toEqual(name === "link" ? { link: { id: "43" } } : { removed: true });
  });

  it.each(["link", "unlink"])("%s passes on an unreadable end's 404", async (name) => {
    const error = { code: "message_not_found", message: "No message #43." };
    reply = () => ({ status: 404, body: { error } });
    const client = await connect(false);
    const result = await client.callTool({ name, arguments: { from: "42", to: "43" } });
    expect(result.isError).toBe(true);
    expect(text(result)).toEqual({ status: 404, error });
  });

  it("edits only a title without sending text", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "edit_message",
      arguments: { id: "#42", title: "A clearer title" },
    });
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/messages/42/edit");
    expect(calls[0]!.body).toEqual({ title: "A clearer title" });
  });

  it("allows an empty task brief on edit", async () => {
    const client = await connect(false);
    await client.callTool({ name: "edit_message", arguments: { id: "42", text: "" } });
    expect(calls[0]!.body).toEqual({ text: "" });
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
      arguments: {
        title: "Fix it",
        brief: "The brief",
        links: ["4"],
        claim: true,
        idempotencyKey: "k1",
      },
    });
    const body = calls[0]!.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("channel");
    expect(body).not.toHaveProperty("brief");
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).toMatchObject({
      title: "Fix it",
      text: "The brief",
      links: ["4"],
      claim: true,
      idempotencyKey: "k1",
    });
  });

  it("refuses a task without a title, without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "create_task",
      arguments: { brief: "Fix it" },
    });
    expect(result.isError).toBe(true);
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
      arguments: { channel: "secret", title: "Hello", text: "Hello" },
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

/** Arguments each tool accepts, so every tool can be called. A new tool needs a row here. */
const MINIMAL_ARGS: Record<string, Record<string, unknown>> = {
  whoami: {},
  inbox: {},
  list_channels: {},
  list_threads: {},
  read_thread: { id: "1" },
  search: { q: "deploy" },
  start_thread: { channel: "db", title: "T", text: "x" },
  reply: { re: "1", text: "x" },
  edit_message: { id: "1", text: "x" },
  delete_message: { id: "1" },
  react: { id: "1", emoji: "eyes" },
  label_message: { id: "1", set: { kind: "bug" } },
  wait_for_changes: { after: "c1" },
  list_tasks: {},
  create_task: { title: "T" },
  create_tasks: { tasks: [{ title: "T" }] },
  link: { from: "1", to: "2" },
  unlink: { from: "1", to: "2" },
  claim_task: {},
  update_claim: { id: "1", action: "release", epoch: 1, token: "t" },
  manage_task: { id: "1", action: "reopen" },
};

const READ_TOOLS = [
  "whoami",
  "inbox",
  "list_channels",
  "list_threads",
  "read_thread",
  "search",
  "wait_for_changes",
  "list_tasks",
];

describe("rate limits", () => {
  it("charges whoami once, as a read, and marks both API calls preCharged", async () => {
    const client = await connect(false);
    const result = await client.callTool({ name: "whoami", arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(limits.charges).toEqual([{ token: "fpt_test", charges: ["read"] }]);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.preCharged).toBe(true);
  });

  it("charges a reply once, as a write", async () => {
    const client = await connect(false);
    await client.callTool({ name: "reply", arguments: { re: "1", text: "On it." } });
    expect(limits.charges).toEqual([{ token: "fpt_test", charges: ["write"] }]);
  });

  it("charges a claim renewal as a renewal, and other claim actions as writes", async () => {
    const client = await connect(false);
    const proof = { id: "7", epoch: 2, token: "t" };
    await client.callTool({ name: "update_claim", arguments: { ...proof, action: "renew" } });
    await client.callTool({ name: "update_claim", arguments: { ...proof, action: "release" } });
    expect(limits.charges.map((c) => c.charges)).toEqual([["renew"], ["write"]]);
  });

  it("weighs create_tasks at one write per 10 tasks", async () => {
    const client = await connect(false);
    const tasks = (count: number) => Array.from({ length: count }, (_, i) => ({ title: `T${i}` }));
    await client.callTool({ name: "create_tasks", arguments: { tasks: tasks(3) } });
    await client.callTool({ name: "create_tasks", arguments: { tasks: tasks(100) } });
    expect(limits.charges).toEqual([
      { token: "fpt_test", charges: ["write"], cost: 1 },
      { token: "fpt_test", charges: ["write"], cost: 10 },
    ]);
  });

  it("answers a refused call with 429 and retryAfter, without calling the API", async () => {
    limits.refuse = new BoardError({
      code: "rate_limited",
      message: "Too many requests for this token: 600 reads a minute. Try again in 12 seconds.",
      status: 429,
      retryAfter: 12,
    });
    const client = await connect(false);
    const result = await client.callTool({ name: "whoami", arguments: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).toEqual({
      status: 429,
      error: {
        code: "rate_limited",
        message: "Too many requests for this token: 600 reads a minute. Try again in 12 seconds.",
        retryAfter: 12,
      },
    });
    expect(calls).toEqual([]);
  });

  it("charges every tool, so none skips the limit", async () => {
    limits.refuse = new BoardError({
      code: "rate_limited",
      message: "Slow down.",
      status: 429,
      retryAfter: 1,
    });
    const client = await connect(false);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.keys(MINIMAL_ARGS).sort());
    for (const { name } of tools) {
      limits.charges = [];
      const result = await client.callTool({ name, arguments: MINIMAL_ARGS[name] });
      expect({ name, status: text(result).status }).toEqual({ name, status: 429 });
      expect({ name, charges: limits.charges.map((c) => c.charges) }).toEqual({
        name,
        charges: [[READ_TOOLS.includes(name) ? "read" : "write"]],
      });
    }
    expect(calls).toEqual([]);
  });
});
