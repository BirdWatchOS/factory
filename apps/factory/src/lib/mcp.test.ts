import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RUN_TOOLS, serveMcp } from "~/lib/mcp";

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

async function connect(legacy: boolean, token = "fpt_test") {
  const transport = new StreamableHTTPClientTransport(new URL("https://factory.test/mcp"), {
    fetch: (url, init) => Promise.resolve(serveMcp(new Request(url, init))),
    requestInit: { headers: { authorization: `Bearer ${token}`, "x-board-profile": "claude" } },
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
        "bulk_update_tasks",
        "claim_task",
        "create_task",
        "create_tasks",
        "delete_message",
        "download_file",
        "edit_message",
        "edit_task_description",
        "finish_upload",
        "inbox",
        "label_message",
        "link",
        "list_channels",
        "list_files",
        "list_tasks",
        "list_threads",
        "manage_task",
        "react",
        "read_thread",
        "reply",
        "search",
        "start_thread",
        "start_upload",
        "unlink",
        "update_claim",
        "update_task",
        "upload_file",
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

describe("a task run's token (D150)", () => {
  it("lists only the run's tools, with ask_for_input, and no one else gets ask_for_input", async () => {
    const run = await connect(false, "ftt_run");
    expect((await run.listTools()).tools.map((t) => t.name).sort()).toEqual([...RUN_TOOLS].sort());
    const person = await connect(false);
    expect((await person.listTools()).tools.map((t) => t.name)).not.toContain("ask_for_input");
  });

  it("sends no profile, reads only me in whoami, and asks through tasks/<id>/ask", async () => {
    reply = () => ({ status: 200, body: { actor: "user:maya+task-run" } });
    const client = await connect(false, "ftt_run");
    await client.callTool({ name: "whoami", arguments: {} });
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/me"]);
    expect(calls[0]!.headers.get("x-board-profile")).toBe(null);
    calls = [];
    await client.callTool({ name: "ask_for_input", arguments: { id: "#12", question: "Tone?" } });
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ["POST", "/api/v1/boards/main/tasks/12/ask", { question: "Tone?" }],
    ]);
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

  it("creates a standalone task with its status, assignee, priority and blockers", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "create_task",
      arguments: {
        title: "Fix compaction",
        description: "Reproduce the failure",
        links: ["#42"],
        status: "backlog",
        assignee: "user:maya",
        priority: "high",
        blockedBy: ["7"],
      },
    });
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks");
    expect(calls[0]!.body).toEqual({
      title: "Fix compaction",
      description: "Reproduce the failure",
      links: ["#42"],
      status: "backlog",
      assignee: "user:maya",
      priority: "high",
      blockedBy: ["7"],
    });
  });

  it("maps an old brief to the description", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "create_task",
      arguments: { title: "Fix it", brief: "The brief", idempotencyKey: "k1" },
    });
    expect(calls[0]!.body).toEqual({
      title: "Fix it",
      description: "The brief",
      idempotencyKey: "k1",
    });
  });

  it("refuses a status or priority that is not one of the list, without calling the API", async () => {
    const client = await connect(false);
    for (const args of [
      { title: "T", status: "ready" },
      { title: "T", priority: "p1" },
    ]) {
      const result = await client.callTool({ name: "create_task", arguments: args });
      expect(result.isError).toBe(true);
    }
    expect(calls).toEqual([]);
  });

  it("lists tasks with the new filters", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "list_tasks",
      arguments: {
        status: "todo,in_progress",
        priority: "urgent",
        assignee: "me",
        creator: "user:toan",
        blocked: true,
        q: "compaction",
        sort: "priority",
        next: "c1",
        labels: { area: "db" },
      },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks");
    expect(Object.fromEntries(calls[0]!.query)).toEqual({
      status: "todo,in_progress",
      priority: "urgent",
      assignee: "me",
      creator: "user:toan",
      blocked: "true",
      q: "compaction",
      sort: "priority",
      next: "c1",
      label: "area=db",
    });
  });

  it("passes removed list parameters on, so the API refuses them by name", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "list_tasks",
      arguments: { state: "ready", for: "user:ana+claude", owner: "user:ana", cursor: "c1" },
    });
    expect(Object.fromEntries(calls[0]!.query)).toEqual({
      state: "ready",
      for: "user:ana+claude",
      owner: "user:ana",
      cursor: "c1",
    });
    await client.callTool({ name: "list_threads", arguments: { state: "ready" } });
    expect(Object.fromEntries(calls[1]!.query)).toEqual({ state: "ready" });
  });

  it("passes removed create fields on, so the API refuses them by name", async () => {
    reply = () => ({
      status: 400,
      body: { error: { code: "removed", message: "needs was removed: use blockedBy." } },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "create_task",
      arguments: { title: "T", needs: ["9"], for: "user:ana+claude", claim: true, lease: 900 },
    });
    expect(calls[0]!.body).toEqual({
      title: "T",
      needs: ["9"],
      for: "user:ana+claude",
      claim: true,
      lease: 900,
    });
    expect(result.isError).toBe(true);
    await client.callTool({
      name: "create_tasks",
      arguments: { tasks: [{ title: "A", needs: ["9"] }] },
    });
    expect(calls[1]!.body).toEqual({ tasks: [{ title: "A", needs: ["9"] }] });
  });

  it("update_task starts a task only if it still has the status read", async () => {
    reply = () => ({
      status: 409,
      body: {
        error: {
          code: "task_changed",
          message: "#12 changed since.",
          current: { id: "12", task: { status: "in_progress", assignee: "user:bo" } },
        },
      },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "update_task",
      arguments: { id: "12", status: "in_progress", expectStatus: "todo", expectAssignee: null },
    });
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks/12/update");
    expect(calls[0]!.body).toEqual({
      status: "in_progress",
      expectStatus: "todo",
      expectAssignee: null,
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatchObject({
      status: 409,
      error: { code: "task_changed", current: { task: { assignee: "user:bo" } } },
    });
  });

  it("update_task posts the changes, then the blockers, and answers the last task", async () => {
    reply = (call) => ({
      status: 200,
      body: { task: { id: "7", step: call.path.endsWith("/blockers") ? "blockers" : "update" } },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "update_task",
      arguments: {
        id: "#7",
        status: "in_review",
        assignee: null,
        priority: "low",
        blockedBy: { add: ["3"], remove: ["4"] },
      },
    });
    expect(calls.map((c) => c.path)).toEqual([
      "/api/v1/boards/main/tasks/7/update",
      "/api/v1/boards/main/tasks/7/blockers",
    ]);
    expect(calls[0]!.body).toEqual({ status: "in_review", assignee: null, priority: "low" });
    expect(calls[1]!.body).toEqual({ add: ["3"], remove: ["4"] });
    expect(text(result)).toEqual({ task: { id: "7", step: "blockers" } });
  });

  it("bulk_update_tasks posts every change in one call and answers each result", async () => {
    reply = () => ({
      status: 200,
      body: {
        results: [
          { id: "7", ok: true, task: { id: "7" } },
          { id: "8", ok: false, error: { code: "message_not_found", message: "No message #8." } },
        ],
      },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "bulk_update_tasks",
      arguments: {
        updates: [
          { id: "#7", status: "done", labels: { add: { area: "db" } } },
          { id: "8", assignee: null, expectPriority: "high" },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/boards/main/tasks/bulk"]);
    expect(calls[0]!.body).toEqual({
      updates: [
        { id: "7", status: "done", labels: { add: { area: "db" } } },
        { id: "8", assignee: null, expectPriority: "high" },
      ],
    });
    expect(text(result)).toMatchObject({ results: [{ ok: true }, { ok: false }] });
  });

  it("update_task with only blockers makes one call, and stops at a refused update", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "update_task",
      arguments: { id: "7", blockedBy: { add: ["3"] } },
    });
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/boards/main/tasks/7/blockers"]);
    calls = [];
    reply = () => ({
      status: 409,
      body: { error: { code: "task_changed", message: "#7 changed since.", current: {} } },
    });
    const refused = await client.callTool({
      name: "update_task",
      arguments: { id: "7", status: "done", blockedBy: { add: ["3"] } },
    });
    expect(refused.isError).toBe(true);
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/boards/main/tasks/7/update"]);
  });

  it("forwards batch briefs to the HTTP API", async () => {
    const client = await connect(false);
    await client.callTool({
      name: "create_tasks",
      arguments: {
        tasks: [
          { key: "first", title: "Reproduce", brief: "Run the failing case", links: ["42"] },
          { title: "Fix", blockedBy: [{ key: "first" }], status: "backlog", priority: "high" },
        ],
        idempotencyKey: "batch-1",
      },
    });
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks/batch");
    expect(calls[0]!.body).toEqual({
      tasks: [
        { key: "first", title: "Reproduce", brief: "Run the failing case", links: ["42"] },
        { title: "Fix", blockedBy: [{ key: "first" }], status: "backlog", priority: "high" },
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

  it("edit_task_description posts the text and revision to the description route", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "edit_task_description",
      arguments: { id: "#42", text: "- [x] done", revision: 3 },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.path).toBe("/api/v1/boards/main/tasks/42/description");
    expect(calls[0]!.body).toEqual({ text: "- [x] done", revision: 3 });
  });

  it("edit_task_description needs a revision, without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "edit_task_description",
      arguments: { id: "42", text: "x" },
    });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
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

  it("refuses a task without a title, without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "create_task",
      arguments: { brief: "Fix it" },
    });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it.each([
    ["claim_task", { id: "7" }, "To start work, call update_task"],
    ["update_claim", { id: "7", action: "complete", epoch: 2, token: "t" }, "Nothing to renew"],
    ["manage_task", { id: "7", action: "reopen" }, "Use update_task"],
  ])("the removed tool %s answers what to call instead", async (name, args, words) => {
    const client = await connect(false);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === name)?.description).toBe(
      "Removed: tasks have no claims. Use update_task.",
    );
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).toBe(true);
    const body = text(result) as { status: number; error: { code: string; message: string } };
    expect(body.status).toBe(410);
    expect(body.error.code).toBe("removed");
    expect(body.error.message).toContain("Claims were removed on 2026-12-20");
    expect(body.error.message).toContain(words);
    expect(calls).toEqual([]);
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
  edit_task_description: { id: "1", text: "x", revision: 0 },
  delete_message: { id: "1" },
  react: { id: "1", emoji: "eyes" },
  label_message: { id: "1", set: { kind: "bug" } },
  wait_for_changes: { after: "c1" },
  list_tasks: {},
  create_task: { title: "T" },
  create_tasks: { tasks: [{ title: "T" }] },
  link: { from: "1", to: "2" },
  unlink: { from: "1", to: "2" },
  update_task: { id: "1", status: "todo" },
  bulk_update_tasks: { updates: [{ id: "1", status: "todo" }] },
  claim_task: {},
  update_claim: { id: "1", action: "release", epoch: 1, token: "t" },
  manage_task: { id: "1", action: "reopen" },
  upload_file: { name: "a.log", type: "text/plain", text: "x" },
  start_upload: { name: "a.bin", type: "application/octet-stream", size: 1 },
  finish_upload: { id: "att_aaaaaaaaaaaaaaaa" },
  download_file: { id: "att_aaaaaaaaaaaaaaaa" },
  list_files: { channel: "general" },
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
  "download_file",
  "list_files",
  // The removed claim tools call nothing: each counts as a read.
  "claim_task",
  "update_claim",
  "manage_task",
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

describe("file tools", () => {
  const FILE = { id: "att_k3j7x2m4q7w5e5r6", name: "build.log", type: "text/plain", size: 5 };
  const FORM = {
    url: "https://files.test/upload",
    fields: {
      key: "incoming/b/att_k3j7x2m4q7w5e5r6",
      "Content-Type": "text/plain",
      policy: "cG9s",
    },
  };
  let uploads: Array<{ url: string; entries: Array<[string, FormDataEntryValue]> }> = [];
  let s3Status = 204;

  beforeEach(() => {
    uploads = [];
    s3Status = 204;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      uploads.push({ url: String(url), entries: [...(init.body as FormData).entries()] });
      return new Response(s3Status === 204 ? null : "<Error><Code>AccessDenied</Code></Error>", {
        status: s3Status,
      });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** The board API's answers: a pending upload form, then the finished file. */
  function boardAnswers(
    start: { status: number; body: unknown } = {
      status: 201,
      body: { id: FILE.id, state: "pending", expiresAt: "2026-12-20T12:10:00.000Z", ...FORM },
    },
  ) {
    reply = (call) =>
      call.path.endsWith("/finish") ? { status: 200, body: { file: FILE } } : start;
  }

  it("upload_file starts, posts the form to S3 (fields first, file last) and finishes, charged once", async () => {
    boardAnswers();
    const client = await connect(false);
    const result = await client.callTool({
      name: "upload_file",
      arguments: { name: "build.log", type: "text/plain", text: "hello", idempotencyKey: "u1" },
    });
    expect(result.isError).toBeFalsy();
    expect(text(result)).toEqual({ file: FILE });
    expect(calls.map((c) => [c.method, c.path])).toEqual([
      ["POST", "/api/v1/boards/main/files"],
      ["POST", `/api/v1/boards/main/files/${FILE.id}/finish`],
    ]);
    expect(calls[0]!.body).toEqual({
      name: "build.log",
      type: "text/plain",
      size: 5,
      idempotencyKey: "u1",
    });
    for (const call of calls) expect(call.preCharged).toBe(true);
    // One write for the tool; the API counts the upload start toward the upload limit.
    expect(limits.charges).toEqual([{ token: "fpt_test", charges: ["write"] }]);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.url).toBe(FORM.url);
    const names = uploads[0]!.entries.map(([name]) => name);
    expect(names).toEqual([...Object.keys(FORM.fields), "file"]);
    const file = uploads[0]!.entries.at(-1)![1] as File;
    expect(await file.text()).toBe("hello");
  });

  it("upload_file counts the size in UTF-8 bytes and refuses over 50 KB without calling anything", async () => {
    boardAnswers();
    const client = await connect(false);
    await client.callTool({
      name: "upload_file",
      arguments: { name: "a.txt", type: "text/plain", text: "é" },
    });
    expect((calls[0]!.body as { size: number }).size).toBe(2);
    calls = [];
    uploads = [];
    const big = await client.callTool({
      name: "upload_file",
      arguments: { name: "a.txt", type: "text/plain", text: "é".repeat(25_601) },
    });
    expect(big.isError).toBe(true);
    expect(text(big)).toEqual({
      status: 413,
      error: { code: "too_large", message: "Use start_upload for files over 50 KB." },
    });
    expect(calls).toEqual([]);
    expect(uploads).toEqual([]);
  });

  it("nothing reaches S3 when the tool's charge or the upload charge is refused", async () => {
    boardAnswers();
    limits.refuse = new BoardError({
      code: "rate_limited",
      message: "Slow down.",
      status: 429,
      retryAfter: 3,
    });
    const client = await connect(false);
    const args = { name: "a.txt", type: "text/plain", text: "x" };
    const refused = await client.callTool({ name: "upload_file", arguments: args });
    expect(text(refused)).toMatchObject({ status: 429 });
    expect(calls).toEqual([]);
    limits.refuse = null;
    const error = { code: "rate_limited", message: "3 uploads a minute.", retryAfter: 9 };
    boardAnswers({ status: 429, body: { error } });
    const overUploads = await client.callTool({ name: "upload_file", arguments: args });
    expect(overUploads.isError).toBe(true);
    expect(text(overUploads)).toEqual({ status: 429, error });
    expect(calls.map((c) => c.path)).toEqual(["/api/v1/boards/main/files"]);
    expect(uploads).toEqual([]);
  });

  it("upload_file answers a replay of a finished upload without uploading again", async () => {
    boardAnswers({
      status: 200,
      body: { id: FILE.id, state: "ready", file: FILE, replayed: true },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "upload_file",
      arguments: { name: "build.log", type: "text/plain", text: "hello", idempotencyKey: "u1" },
    });
    expect(text(result)).toEqual({ file: FILE });
    expect(uploads).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it("upload_file passes on S3's refusal and does not finish", async () => {
    boardAnswers();
    s3Status = 403;
    const client = await connect(false);
    const result = await client.callTool({
      name: "upload_file",
      arguments: { name: "a.txt", type: "text/plain", text: "x" },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toMatchObject({
      status: 502,
      error: { code: "upload_failed", message: expect.stringContaining("AccessDenied") as unknown },
    });
    expect(calls).toHaveLength(1);
  });

  it("start_upload returns the form with a curl command that sends the file last", async () => {
    boardAnswers({
      status: 201,
      body: {
        id: FILE.id,
        state: "pending",
        expiresAt: "2026-12-20T12:10:00.000Z",
        url: FORM.url,
        fields: { ...FORM.fields, quoted: "it's" },
      },
    });
    const client = await connect(false);
    const result = await client.callTool({
      name: "start_upload",
      arguments: {
        name: "big.mp4",
        type: "video/mp4",
        size: 20_000_000,
        media: { width: 1280, height: 720, durationMs: 9_000 },
      },
    });
    expect(calls[0]!.body).toEqual({
      name: "big.mp4",
      type: "video/mp4",
      size: 20_000_000,
      media: { width: 1280, height: 720, durationMs: 9_000 },
    });
    const answer = text(result) as { id: string; curl: string };
    expect(answer.id).toBe(FILE.id);
    expect(answer.curl).toBe(
      "curl -sS --fail-with-body --form-string 'key=incoming/b/att_k3j7x2m4q7w5e5r6' " +
        "--form-string 'Content-Type=text/plain' --form-string 'policy=cG9s' " +
        "--form-string 'quoted=it'\\''s' -F 'file=@<path>' 'https://files.test/upload'",
    );
    expect(uploads).toEqual([]);
  });

  it("finish_upload, download_file and list_files call their routes", async () => {
    reply = () => ({ status: 200, body: {} });
    const client = await connect(false);
    await client.callTool({ name: "finish_upload", arguments: { id: FILE.id } });
    await client.callTool({ name: "download_file", arguments: { board: "ops", id: FILE.id } });
    await client.callTool({
      name: "list_files",
      arguments: { root: "#42", chatOnly: true, kind: "text", q: "build", limit: 5 },
    });
    expect(calls.map((c) => [c.method, c.path])).toEqual([
      ["POST", `/api/v1/boards/main/files/${FILE.id}/finish`],
      ["GET", `/api/v1/boards/ops/files/${FILE.id}`],
      ["GET", "/api/v1/boards/main/files"],
    ]);
    expect(Object.fromEntries(calls[1]!.query)).toEqual({ link: "1" });
    expect(Object.fromEntries(calls[2]!.query)).toEqual({
      root: "42",
      chatOnly: "true",
      kind: "text",
      q: "build",
      limit: "5",
    });
  });

  it("refuses a file ID of the wrong shape without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({ name: "download_file", arguments: { id: "../etc" } });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it.each([
    ["start_thread", { channel: "db", title: "Logs" }, "messages"],
    ["reply", { re: "42" }, "messages"],
    ["create_task", { title: "Fix it" }, "tasks"],
    ["edit_message", { id: "42" }, "messages/42/edit"],
  ])("%s passes attachments on, and needs no text", async (name, args, route) => {
    const client = await connect(false);
    const result = await client.callTool({
      name,
      arguments: { ...args, attachments: [FILE.id] },
    });
    expect(result.isError).toBeFalsy();
    expect(calls[0]!.path).toBe(`/api/v1/boards/main/${route}`);
    expect(calls[0]!.body).toMatchObject({ attachments: [FILE.id] });
    expect(calls[0]!.body).not.toHaveProperty("text");
  });

  it("refuses more than 10 attachments without calling the API", async () => {
    const client = await connect(false);
    const result = await client.callTool({
      name: "reply",
      arguments: { re: "42", attachments: Array.from({ length: 11 }, () => FILE.id) },
    });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });
});
