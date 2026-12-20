import * as viewerFns from "@birdwatch/factory-backend/board";
import * as apiFns from "@birdwatch/factory-backend/boardApi";
import { api } from "@birdwatch/factory-backend/api";
import { args as routeArgs } from "@birdwatch/factory-backend/lib/args";
import { sha256Hex } from "@birdwatch/factory-backend/lib/hash";
import { handleBoardApi } from "@birdwatch/factory-backend/http";
import { addBoard, addPerson, newTest, type Test } from "@birdwatch/factory-backend/test/setup";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { beforeAll, describe, expect, it } from "vitest";

import { serveMcp } from "~/lib/mcp";

// The parity rule (docs/plans/board/12-completeness.md#agents-and-the-api): every board
// operation has an HTTP route and an MCP tool, unless it is on a written list of exceptions
// below. The operations in COVERED also run through both, against a real board on PGlite: the
// HTTP API with a token, and the MCP server with the official MCP client and the same token.
// Their answers must be the same, and each argument must change the answer, so a route or a
// tool that drops an argument fails here.

/**
 * Viewer functions (board.ts) with no HTTP route or MCP tool today, and why. Everything else in
 * board.ts must also be in boardApi.ts.
 */
const VIEWER_ONLY: Record<string, string> = {
  actors: "the viewer's names for actors; people lookup for agents comes with People and admin",
  browseChannels: "Browse channels, for joining; agents list channels with list_channels",
  sidebar: "the viewer's sidebar, with its read state",
  mentionables: "the viewer's @mention and picker lists",
  markChannelRead: "read marks are the viewer's today",
  markThreadRead: "read marks are the viewer's today",
  markInboxRead: "read marks are the viewer's today",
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
  claim: ["claim_task"],
  claimNext: ["claim_task"],
  renew: ["update_claim"],
  release: ["update_claim"],
  complete: ["update_claim"],
  fail: ["update_claim"],
  block: ["update_claim", "manage_task"],
  unblock: ["manage_task"],
  reopen: ["manage_task"],
  assign: ["manage_task"],
  needs: ["manage_task"],
  cancel: ["manage_task"],
};

type Args = Record<string, string | number>;
type Answer = Record<string, unknown>;

/**
 * One call, and the call it must answer differently from: the arguments that differ between
 * the two are the ones this case shows the route and the tool honour. An argument given as a
 * function is read from the previous case's answer (a paging cursor).
 */
interface Case {
  args: Record<string, string | number | ((previous: Answer) => string)>;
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

const COVERED: Record<string, Covered> = {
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
};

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

describe("the parity rule", () => {
  let tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> = [];

  beforeAll(async () => {
    const client = await connect(CREDENTIALS[0]!);
    tools = (await client.listTools()).tools;
  }, 60_000);

  it("every viewer operation has an HTTP route, or is a written exception", () => {
    const viewer = registered(viewerFns as Record<string, unknown>, "public");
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
    expect([...listed].filter((name) => !Object.values(TOOLS).flat().includes(name))).toEqual([]);
  });

  describe.each(Object.entries(COVERED))("%s", (operation, covered) => {
    it("the tool takes every argument its route takes, and the cases exercise each one", () => {
      const routeKeys = Object.keys(routeArgs[operation as keyof typeof routeArgs]).toSorted();
      const tool = tools.find((t) => t.name === covered.tool);
      expect(tool, `no MCP tool ${covered.tool}`).toBeDefined();
      expect(Object.keys(tool?.inputSchema.properties ?? {}).toSorted()).toEqual(routeKeys);
      const exercised = new Set(
        covered.cases.flatMap((c) =>
          Object.keys({ ...c.args, ...c.versus }).filter(
            (key) => typeof c.args[key] === "function" || c.args[key] !== c.versus[key],
          ),
        ),
      );
      expect([...exercised].toSorted()).toEqual(routeKeys);
    });

    it.each(CREDENTIALS)(
      "the route and the tool give the same answers, with $name",
      async (credential) => {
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
