import * as viewerFns from "@birdwatch/factory-backend/board";
import * as apiFns from "@birdwatch/factory-backend/boardApi";
import * as fileFns from "@birdwatch/factory-backend/files";
import { api } from "@birdwatch/factory-backend/api";
import { sql } from "@birdwatch/factory-backend/db/sql";
import { sha256Hex } from "@birdwatch/factory-backend/lib/hash";
import { handleBoardApi } from "@birdwatch/factory-backend/http";
import { addBoard, addPerson, newTest, type Test } from "@birdwatch/factory-backend/test/setup";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { serveMcp } from "~/lib/mcp";

// The parity rule (docs/plans/board/12-completeness.md#agents-and-the-api): every board
// operation has an HTTP route and an MCP tool, unless it is on a written list of exceptions
// below. The operations in COVERED also run through both, against a real board on PGlite: the
// HTTP API with a token, and the MCP server with the official MCP client and the same token.
// Their answers must be the same, and each argument must change the answer, so a route or a
// tool that drops an argument fails here.

/**
 * Viewer functions (board.ts and files.ts) with no HTTP route or MCP tool today, and why.
 * Everything else in them must also be in boardApi.ts.
 */
const VIEWER_ONLY: Record<string, string> = {
  discardUploads:
    "the composer's Cancel on an upload; an agent's unfinished upload forms stop counting when they end",
  describe: "the file page's data; agents use download_file and list_files",
  settings: "whether the web app shows the attach button; agents get files_not_set_up",
  actors: "the viewer's names for actors; people lookup for agents comes with People and admin",
  browseChannels: "Browse channels, for joining; agents list channels with list_channels",
  sidebar: "the viewer's sidebar, with its read state",
  mentionables: "the viewer's @mention and picker lists",
  markChannelRead: "read marks are the viewer's today",
  markThreadRead: "read marks are the viewer's today",
  markInboxRead: "read marks are the viewer's today",
  linkSuggestions:
    "the link picker's suggestions from the roots this browser opened; agents find roots with search and read links with read_thread",
  searchWithTotal:
    "Mod+K's first page with its match count; agents page search with next, so GET /search and search keep { results, next }",
};

/** HTTP routes (boardApi.ts) with no MCP tool today, and why. */
const HTTP_ONLY: Record<string, string> = {
  createBoard: "owners make boards",
  createChannel: "start_thread makes a channel when it names a new one",
  updateChannel: "channel settings are people's (members.ts refuseProfile)",
  addMembers: "channel members are managed by people",
  removeMember: "channel members are managed by people",
  joinChannel: "joining and leaving channels are people's",
  leaveChannel: "joining and leaving channels are people's",
  channelInfo: "agents list channels with list_channels",
  channelMembers: "channel members are managed by people",
  activity: "agents wait for news with wait_for_changes",
  description: "agents read the description and its revision with read_thread",
  descriptionVersions: "the description history is for people, in the task panel",
  descriptionVersion: "the description history is for people, in the task panel",
  ask: "only a task run's token lists its tool, ask_for_input; mcp.test.ts checks that list",
};

/**
 * Tools that serve no route: the claim tools, kept listed until 2027-03-01 so an agent with a
 * cached tool list learns what to call instead. Each answers 410 removed.
 */
const REMOVED_TOOLS: Record<string, string> = {
  claim_task: "2027-03-01",
  update_claim: "2027-03-01",
  manage_task: "2027-03-01",
};

/** The MCP tools that serve each HTTP route. */
const TOOLS: Record<string, string[]> = {
  me: ["whoami"],
  boards: ["whoami"],
  channels: ["list_channels"],
  threads: ["list_threads"],
  thread: ["read_thread"],
  tasks: ["list_tasks"],
  events: ["wait_for_changes"],
  inbox: ["inbox"],
  search: ["search"],
  post: ["start_thread", "reply"],
  edit: ["edit_message"],
  remove: ["delete_message"],
  react: ["react"],
  labels: ["label_message"],
  createTask: ["create_task"],
  createBatch: ["create_tasks"],
  link: ["link"],
  unlink: ["unlink"],
  updateTask: ["update_task"],
  updateTasks: ["bulk_update_tasks"],
  setBlockers: ["update_task"],
  saveDescription: ["edit_task_description"],
  startUpload: ["start_upload", "upload_file"],
  finishUpload: ["finish_upload", "upload_file"],
  fileLink: ["download_file"],
  listFiles: ["list_files"],
};

type Args = Record<string, string | number | boolean | Record<string, string>>;
type Answer = Record<string, unknown>;

/**
 * One call, and the call it must answer differently from: the arguments that differ between
 * the two are the ones this case shows the route and the tool honour. An argument given as a
 * function is read from the previous case's answer (a paging cursor).
 */
interface Case {
  args: Record<
    string,
    string | number | boolean | Record<string, string> | ((previous: Answer) => string)
  >;
  versus: Args;
}

/** An operation that runs through both its route and its tool. */
interface Covered {
  tool: string;
  /** The route's path under /boards/<board>/ and its query, for these arguments. */
  route: (args: Args) => { path: string; query: Args };
  cases: Case[];
}

/** The fixture's long thread in #general on main: root 6, replies 7 to 11. */
const THREAD = "6";
/** The fixture's task on main, whose brief and chat carry files. */
const TASK = "16";
/** The fixture's files, by name: IDs of the shape the board makes (att_ and 16 base32 letters). */
const FILE = Object.fromEntries(
  ["alpha", "beta", "gamma", "delta", "vault", "brief", "chat", "side"].map((name) => [
    name,
    `att_${name.padEnd(16, "a")}`,
  ]),
) as Record<"alpha" | "beta" | "gamma" | "delta" | "vault" | "brief" | "chat" | "side", string>;

/** Every status, for the task list cases that look past the default (active). */
const ALL = { status: "all" };

const COVERED: Record<string, Covered> = {
  tasks: {
    tool: "list_tasks",
    route: ({ board: _board, labels, ...query }) => ({
      path: "tasks",
      query: {
        ...query,
        ...(labels && typeof labels === "object"
          ? { label: Object.entries(labels).map(([k, v]) => `${k}=${v}`)[0]! }
          : {}),
      },
    }),
    cases: [
      { args: ALL, versus: {} },
      { args: { ...ALL, priority: "urgent" }, versus: ALL },
      { args: { channel: "ops" }, versus: {} },
      { args: { ...ALL, labels: { area: "db" } }, versus: ALL },
      { args: { ...ALL, assignee: "user:ana" }, versus: ALL },
      { args: { ...ALL, creator: "user:ana" }, versus: ALL },
      { args: { ...ALL, blocked: true }, versus: ALL },
      { args: { run: "active" }, versus: {} },
      { args: { ...ALL, q: "review" }, versus: ALL },
      { args: { sort: "created_asc" }, versus: {} },
      { args: { board: "side" }, versus: {} },
      { args: { limit: 1 }, versus: {} },
      {
        args: { limit: 1, next: (previous) => previous.next as string },
        versus: { limit: 1 },
      },
    ],
  },
  thread: {
    tool: "read_thread",
    route: ({ board: _board, id, ...query }) => ({ path: `threads/${id}`, query }),
    cases: [
      { args: { id: THREAD }, versus: { id: "1" } },
      { args: { board: "side", id: "1" }, versus: { id: "1" } },
      { args: { id: THREAD, limit: 2 }, versus: { id: THREAD } },
      {
        args: { id: THREAD, limit: 2, before: (previous) => previous.older as string },
        versus: { id: THREAD, limit: 2 },
      },
      { args: { id: THREAD, limit: 2, after: THREAD }, versus: { id: THREAD, limit: 2 } },
      { args: { id: THREAD, limit: 2, around: "9" }, versus: { id: THREAD, limit: 2 } },
    ],
  },
  search: {
    tool: "search",
    route: ({ board: _board, ...query }) => ({ path: "search", query }),
    cases: [
      { args: { q: "orbit" }, versus: { q: "check" } },
      // A blank search finds nothing; the 200 characters count after trimming.
      { args: { q: "" }, versus: { q: "orbit" } },
      { args: { q: `${" ".repeat(10)}orbit ${"x".repeat(190)}` }, versus: { q: "orbit" } },
      { args: { q: "orbit", board: "side" }, versus: { q: "orbit" } },
      { args: { q: "orbit", channel: "ops" }, versus: { q: "orbit" } },
      { args: { q: "orbit", limit: 1 }, versus: { q: "orbit" } },
      {
        args: { q: "orbit", limit: 1, next: (previous) => previous.next as string },
        versus: { q: "orbit", limit: 1 },
      },
    ],
  },
  listFiles: {
    tool: "list_files",
    route: ({ board: _board, ...query }) => ({ path: "files", query }),
    cases: [
      { args: { channel: "general" }, versus: { channel: "ops" } },
      { args: { board: "side" }, versus: {} },
      { args: { root: TASK }, versus: {} },
      { args: { root: TASK, chatOnly: true }, versus: { root: TASK } },
      { args: { kind: "other" }, versus: {} },
      { args: { by: "user:ana" }, versus: {} },
      { args: { q: "beta" }, versus: {} },
      { args: { sort: "name" }, versus: {} },
      { args: { limit: 2 }, versus: {} },
      {
        args: { limit: 2, before: (previous) => previous.next as string },
        versus: { limit: 2 },
      },
    ],
  },
  // The JSON answer (?link=1), which download_file also gives; the clock is frozen, so the two
  // signed links are the same.
  fileLink: {
    tool: "download_file",
    route: ({ board: _board, id }) => ({ path: `files/${String(id)}`, query: { link: 1 } }),
    cases: [
      { args: { id: FILE.alpha }, versus: { id: FILE.gamma } },
      { args: { board: "side", id: FILE.side }, versus: { id: FILE.alpha } },
    ],
  },
};

/** The arguments a route's function takes, besides the token. */
function routeKeys(operation: string): string[] {
  const fn = (apiFns as unknown as Record<string, { args: { shape: Record<string, unknown> } }>)[
    operation
  ];
  return Object.keys(fn?.args.shape ?? {})
    .filter((key) => key !== "auth")
    .toSorted();
}

/** Adds a ready file row of `principal`'s on a board, as a finished upload leaves it. */
async function addFile(
  t: Test,
  board: string,
  id: string,
  name: string,
  type: string,
  principal: string,
) {
  await t.run(async (db) => {
    await db.exec(sql`insert into files (id, board_id, purpose, key, name, declared_type, type,
        size, state, uploaded_by, principal, created_at, ready_at)
      select ${id}, b.id, 'attachment', 'attachment/' || b.id || '/' || ${id}, ${name},
        ${type}, ${type}, 10, 'ready', ${principal}, ${principal},
        ${Date.now()}::bigint, ${Date.now()}::bigint
      from boards b where b.key = ${board}`);
  });
}

/** The test board: main (general, ops and the private vault, ana only) and side. */
async function fixture(t: Test) {
  await addBoard(t);
  await addBoard(t, "side");
  const toan = await addPerson(t, "toan", "owner");
  const ana = await addPerson(t, "ana");
  for (const path of ["general", "ops"])
    await toan.mutation(api.board.createChannel, { board: "main", path });
  await ana.mutation(api.board.createChannel, {
    board: "main",
    path: "vault",
    visibility: "private",
  });
  const post = (board: string, channel: string, text: string) =>
    toan.mutation(api.board.post, { board, channel, text });
  await post("main", "general", "orbit check");
  await post("main", "ops", "orbit check at noon");
  await post("main", "ops", "orbit check done");
  await post("main", "general", "check the logs");
  await post("side", "general", "orbit on the side board");
  await ana.mutation(api.board.post, { board: "main", channel: "vault", text: "orbit secret" });
  const { message: root } = await post("main", "general", "standup notes");
  expect(root.id).toBe(THREAD);
  for (let i = 1; i <= 5; i++)
    await toan.mutation(api.board.post, { board: "main", re: root.id, text: `note ${i}` });
  // Files, carried by messages: #general, #ops, the private vault, a task's brief and chat, and
  // the side board.
  const files: Array<[keyof typeof FILE, string, string, string]> = [
    ["alpha", "alpha.txt", "text/plain", "user:toan"],
    ["beta", "beta.md", "text/markdown", "user:toan"],
    ["gamma", "gamma.bin", "application/octet-stream", "user:toan"],
    ["delta", "delta.txt", "text/plain", "user:ana"],
    ["vault", "vault.txt", "text/plain", "user:ana"],
    ["brief", "brief.txt", "text/plain", "user:toan"],
    ["chat", "chat.txt", "text/plain", "user:toan"],
  ];
  for (const [key, name, type, principal] of files)
    await addFile(t, "main", FILE[key], name, type, principal);
  await addFile(t, "side", FILE.side, "side.txt", "text/plain", "user:toan");
  const attach = (client: typeof toan, args: Record<string, unknown>) =>
    client.mutation(api.board.post, { board: "main", ...args } as never);
  await attach(toan, {
    channel: "general",
    text: "two files",
    attachments: [FILE.alpha, FILE.beta],
  });
  await attach(toan, { channel: "ops", text: "a binary", attachments: [FILE.gamma] });
  await attach(ana, { channel: "general", text: "from ana", attachments: [FILE.delta] });
  await attach(ana, { channel: "vault", text: "hidden", attachments: [FILE.vault] });
  const { task } = await toan.mutation(api.board.createTask, {
    board: "main",
    title: "Ship it",
    text: "the brief",
    attachments: [FILE.brief],
  });
  expect(task.id).toBe(TASK);
  await attach(toan, { re: TASK, text: "in the chat", attachments: [FILE.chat] });
  // Tasks in other statuses, priorities and assignees, for list_tasks; the first task is linked
  // to a thread in #ops.
  const more = [
    {
      title: "Backlog idea",
      status: "backlog",
      priority: "urgent",
      assignee: "user:ana",
      labels: { area: "db" },
      blockedBy: [TASK],
    },
    { title: "Waiting for review", status: "in_review", priority: "low" },
    { title: "Shipped", status: "done" },
  ] as const;
  for (const args of more)
    await toan.mutation(api.board.createTask, { board: "main", ...args } as never);
  await toan.mutation(api.board.link, { board: "main", from: TASK, to: "2" });
  await toan.mutation(api.board.post, {
    board: "side",
    channel: "general",
    text: "a side file",
    attachments: [FILE.side],
  });
  await t.run(async (db) => {
    const token = (kind: "person" | "service", principal: string, secret: string) =>
      db.insert("tokens", {
        kind,
        name: principal,
        principal,
        hash: sha256Hex(secret),
        hint: "test",
        can: kind === "service" ? [{ channel: "*", can: ["read"] }] : null,
        createdBy: "user:toan",
        createdAt: Date.now(),
        lastUsedAt: null,
        revokedAt: null,
      });
    await token("person", "user:ana", "fpt_parity-ana");
    await token("service", "service:ci", "fsk_parity-ci");
  });
}

/**
 * The credentials each operation runs with: a person's token with an agent profile (how the
 * plugin connects), and a service key with read on every channel. The service is not in the
 * private channel, so the two get different answers.
 */
const CREDENTIALS = [
  { name: "a personal token with a profile", token: "fpt_parity-ana", profile: "claude" },
  { name: "a service key", token: "fsk_parity-ci", profile: undefined },
];

function headers(credential: (typeof CREDENTIALS)[number]): Record<string, string> {
  return {
    authorization: `Bearer ${credential.token}`,
    ...(credential.profile ? { "x-board-profile": credential.profile } : {}),
  };
}

async function viaHttp(
  credential: (typeof CREDENTIALS)[number],
  covered: Covered,
  args: Args,
): Promise<{ status: number; body: Answer }> {
  const { path, query } = covered.route(args);
  const url = new URL(
    `https://factory.test/api/v1/boards/${encodeURIComponent(String(args.board ?? "main"))}/${path}`,
  );
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
  const response = await handleBoardApi(new Request(url, { headers: headers(credential) }));
  return { status: response.status, body: (await response.json()) as Answer };
}

async function connect(credential: (typeof CREDENTIALS)[number]): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("https://factory.test/mcp"), {
    fetch: (url, init) => Promise.resolve(serveMcp(new Request(url, init))),
    requestInit: { headers: headers(credential) },
  });
  const client = new Client({ name: "parity-test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function viaMcp(client: Client, tool: string, args: Args): Promise<Answer> {
  const result = await client.callTool({ name: tool, arguments: args });
  const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
  expect(result.isError, `${tool} failed: ${text}`).toBeFalsy();
  return JSON.parse(text) as Answer;
}

/** The functions a module registers, by name. */
function registered(mod: Record<string, unknown>, visibility?: string): string[] {
  return Object.entries(mod)
    .filter(([, fn]) => {
      const f = fn as { visibility?: string; handler?: unknown } | undefined;
      return (
        typeof f === "object" &&
        f?.handler !== undefined &&
        (visibility === undefined || f.visibility === visibility)
      );
    })
    .map(([name]) => name)
    .toSorted();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the parity rule", () => {
  let tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> = [];

  beforeAll(async () => {
    const client = await connect(CREDENTIALS[0]!);
    tools = (await client.listTools()).tools;
  }, 60_000);

  it("every viewer operation has an HTTP route, or is a written exception", () => {
    const viewer = [
      ...registered(viewerFns as Record<string, unknown>, "public"),
      ...registered(fileFns as Record<string, unknown>, "public"),
    ].toSorted();
    const routes = new Set(registered(apiFns as Record<string, unknown>));
    expect(viewer.filter((name) => !routes.has(name))).toEqual(Object.keys(VIEWER_ONLY).toSorted());
  });

  it("every HTTP route has an MCP tool, or is a written exception, and every tool serves one", () => {
    const routes = registered(apiFns as Record<string, unknown>);
    const listed = new Set(tools.map((tool) => tool.name));
    expect(routes.filter((name) => !(name in TOOLS))).toEqual(Object.keys(HTTP_ONLY).toSorted());
    for (const [route, names] of Object.entries(TOOLS)) {
      expect(routes, `${route} is mapped to a tool but has no route`).toContain(route);
      for (const name of names) expect(listed, `${route}'s tool ${name}`).toContain(name);
    }
    expect(
      [...listed].filter((name) => !Object.values(TOOLS).flat().includes(name)).toSorted(),
    ).toEqual(Object.keys(REMOVED_TOOLS).toSorted());
  });

  describe.each(Object.entries(COVERED))("%s", (operation, covered) => {
    it("the tool takes every argument its route takes, and the cases exercise each one", () => {
      const keys = routeKeys(operation);
      const tool = tools.find((t) => t.name === covered.tool);
      expect(tool, `no MCP tool ${covered.tool}`).toBeDefined();
      expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual(keys);
      const exercised = new Set(
        covered.cases.flatMap((c) =>
          Object.keys({ ...c.args, ...c.versus }).filter(
            (key) => typeof c.args[key] === "function" || c.args[key] !== c.versus[key],
          ),
        ),
      );
      expect([...exercised].toSorted()).toEqual(keys);
    });

    it.each(CREDENTIALS)(
      "the route and the tool give the same answers, with $name",
      async (credential) => {
        // A frozen clock (Date only), so a signed link and its expiresAt are the same both ways.
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.parse("2026-12-20T12:00:00Z"));
        const t = await newTest();
        await fixture(t);
        const client = await connect(credential);
        let previous: Answer = {};
        for (const c of covered.cases) {
          const args = Object.fromEntries(
            Object.entries(c.args).map(([key, value]) => [
              key,
              typeof value === "function" ? value(previous) : value,
            ]),
          ) as Args;
          const http = await viaHttp(credential, covered, args);
          expect(http.status, JSON.stringify(http.body)).toBe(200);
          expect(await viaMcp(client, covered.tool, args), JSON.stringify(args)).toEqual(http.body);
          const versus = await viaHttp(credential, covered, c.versus);
          expect(versus.status).toBe(200);
          expect(
            http.body,
            `${JSON.stringify(args)} answers as ${JSON.stringify(c.versus)}`,
          ).not.toEqual(versus.body);
          previous = http.body;
        }
      },
      60_000,
    );
  });
});

describe("the file tools on a real board", () => {
  async function callTool(client: Client, name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    return { isError: result.isError === true, body: JSON.parse(text) as Answer };
  }

  it("download_file gives a member the link and an outsider of the private channel file_not_found", async () => {
    const t = await newTest();
    await fixture(t);
    const member = await callTool(await connect(CREDENTIALS[0]!), "download_file", {
      id: FILE.vault,
    });
    expect(member.isError).toBe(false);
    expect(member.body).toMatchObject({ file: { id: FILE.vault, name: "vault.txt" } });
    const outsider = await callTool(await connect(CREDENTIALS[1]!), "download_file", {
      id: FILE.vault,
    });
    expect(outsider).toEqual({
      isError: true,
      body: { status: 404, error: { code: "file_not_found", message: `No file ${FILE.vault}.` } },
    });
    // A file of another board through this board's route is not found either.
    const elsewhere = await callTool(await connect(CREDENTIALS[0]!), "download_file", {
      id: FILE.side,
    });
    expect(elsewhere.body).toMatchObject({ status: 404, error: { code: "file_not_found" } });
  }, 60_000);

  it("upload_file uploads through the form, and reply attaches it for read_thread", async () => {
    const t = await newTest();
    await fixture(t);
    // The S3 post goes to the fake store, as the browser's or curl's would.
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const fields: Record<string, string> = {};
      let bytes = new Uint8Array();
      for (const [key, value] of (init.body as FormData).entries()) {
        if (typeof value === "string") fields[key] = value;
        else bytes = new Uint8Array(await value.arrayBuffer());
      }
      await t.files.upload(fields, bytes);
      return new Response(null, { status: 204 });
    });
    const client = await connect(CREDENTIALS[0]!);
    const uploaded = await callTool(client, "upload_file", {
      name: "20k.log",
      type: "text/plain",
      text: "line one\nline two\n",
    });
    expect(uploaded.isError).toBe(false);
    const file = (uploaded.body as { file: { id: string; size: number; lines: number } }).file;
    expect(file).toMatchObject({ size: 18, lines: 2, type: "text/plain" });
    const replied = await callTool(client, "reply", { re: THREAD, attachments: [file.id] });
    expect(replied.isError).toBe(false);
    const thread = await callTool(client, "read_thread", { id: THREAD });
    const replies = (thread.body as { replies: Array<{ attachments?: Array<{ id: string }> }> })
      .replies;
    expect(replies.at(-1)?.attachments?.map((a) => a.id)).toEqual([file.id]);
    const link = await callTool(client, "download_file", { id: file.id });
    const url = new URL((link.body as { url: string }).url);
    expect(t.files.objects.get(url.pathname.slice(1))?.bytes).toEqual(
      new TextEncoder().encode("line one\nline two\n"),
    );
  }, 60_000);
});
