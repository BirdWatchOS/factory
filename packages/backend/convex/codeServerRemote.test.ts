// Pairing, sign-ins and projects on a code server: who may ask its helper, how each answer is
// read (old, unreachable, refused), and how everything the helper sends is cleaned before it
// reaches the browser. The helper is a fake fetch, so no server is called.
import { inspect } from "node:util";

import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import * as remoteModule from "./codeServerRemote";
import {
  cleanAccount,
  cleanProject,
  cleanRepos,
  cleanState,
  pastedCode,
  readOutcome,
  repoName,
} from "./lib/codeServerRemote";
import { seal } from "./lib/secrets";
import { addBoard, addPerson, newTest, type Test } from "./test.setup";

type Client = ReturnType<Test["withIdentity"]>;

/** The secret Factory would have made with the VM. Made up for the tests. */
const SECRET = "made-up-pairing-secret";
const HOST = "https://203.0.113.7";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
  signal: AbortSignal | undefined;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** The fake helper: every call Factory makes, and what it answers. A test replaces answer. */
const helper = {
  calls: [] as Call[],
  answer: (_call: Call): Response | Promise<Response> => json(200, {}),
};

beforeEach(() => {
  vi.stubEnv("FACTORY_SECRETS_KEY", Buffer.alloc(32, 7).toString("base64"));
  helper.calls = [];
  helper.answer = () => json(200, {});
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers,
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
      redirect: init.redirect,
      signal: init.signal ?? undefined,
    };
    helper.calls.push(call);
    return await helper.answer(call);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConvexError) return (error.data as { code: string }).code;
    throw error;
  }
  return "ok";
}

/** A board with an owner (olive) and two members, and ann's server, ready at HOST. */
async function setup() {
  const t = newTest();
  await addBoard(t);
  const owner = await addPerson(t, "olive", "owner");
  const ann = await addPerson(t, "ann");
  const bob = await addPerson(t, "bob");
  const id = await t.run(async (ctx) => {
    const now = Date.now();
    const cloudAccountId = await ctx.db.insert("cloudAccounts", {
      provider: "gcp",
      name: "Birdwatch AI",
      projectId: "test-project",
      clientEmail: "factory-admin@test-project.iam.gserviceaccount.com",
      zone: "us-central1-a",
      keyCipher: seal("{}"),
      createdBy: "user:olive",
      createdAt: now,
    });
    return await ctx.db.insert("codeServers", {
      name: "ann",
      owner: "user:ann",
      cloudAccountId,
      instanceName: "factory-code-ann-abc12",
      zone: "us-central1-a",
      machineType: "e2-standard-2",
      diskGb: 100,
      status: "ready",
      ip: "203.0.113.7",
      pairSecretCipher: seal(SECRET),
      phaseStartedAt: now,
      createdAt: now,
      updatedAt: now,
      readyAt: now,
    });
  });
  return { t, owner, ann, bob, id };
}

/** Every action, each with arguments that are fine for a server's owner. */
function actions(who: Pick<Client, "action">, id: Id<"codeServers">) {
  return {
    pair: () => who.action(api.codeServerRemote.pair, { id }),
    state: () => who.action(api.codeServerRemote.state, { id }),
    startSignIn: () => who.action(api.codeServerRemote.startSignIn, { id, kind: "github" }),
    finishSignIn: () =>
      who.action(api.codeServerRemote.finishSignIn, { id, signInId: "s-1", code: "abc#def" }),
    cancelSignIn: () => who.action(api.codeServerRemote.cancelSignIn, { id, kind: "codex" }),
    signOut: () => who.action(api.codeServerRemote.signOut, { id, kind: "claude" }),
    repos: () => who.action(api.codeServerRemote.repos, { id }),
    addProject: () =>
      who.action(api.codeServerRemote.addProject, { id, repo: "octocat/Hello-World" }),
    dismissProject: () =>
      who.action(api.codeServerRemote.dismissProject, { id, repo: "octocat/Hello-World" }),
  };
}

const SIGNED_OUT = { status: "signed_out", login: null, signIn: null, problem: null };
const FAILED = { status: "signed_out", login: null, signIn: null, problem: "failed" };
const HELLO = {
  path: "/home/factory/projects/octocat/Hello-World",
  name: "Hello-World",
  repo: "octocat/Hello-World",
  status: "ready",
  error: null,
  detail: null,
  managed: true,
};
const CLAUDE_LINK = "https://claude.ai/oauth/authorize?code=true&client_id=9d1c&state=4fGh";
const githubSignIn = (extra: Record<string, unknown> = {}) => ({
  id: "g-1",
  url: "https://github.com/login/device",
  code: "00DA-32BC",
  needsCode: false,
  expiresAt: 1_800_000_000_000,
  ...extra,
});
const codexSignIn = (extra: Record<string, unknown> = {}) => ({
  id: "x-1",
  url: "https://auth.openai.com/codex/device",
  code: "TJ3Y-Z4GT8",
  needsCode: false,
  expiresAt: 1_800_000_000_000,
  ...extra,
});
const claudeSignIn = (extra: Record<string, unknown> = {}) => ({
  id: "c-1",
  url: CLAUDE_LINK,
  code: null,
  needsCode: true,
  expiresAt: 1_800_000_000_000,
  ...extra,
});
const pending = (signIn: unknown) => ({ status: "pending", login: null, signIn, problem: null });

/** A good answer for every route, so the owner's calls go through. */
function goodAnswer(call: Call): Response {
  const path = new URL(call.url).pathname.replace("/__factory/", "");
  if (path === "state") {
    return json(200, {
      environmentId: "env-1",
      accounts: { github: SIGNED_OUT, claude: SIGNED_OUT, codex: SIGNED_OUT },
      projects: [HELLO],
      projectsError: null,
    });
  }
  if (path === "github/repos") return json(200, { repos: [], more: false });
  if (path === "projects") return json(200, { project: { ...HELLO, status: "cloning" } });
  if (path === "projects/dismiss") return json(200, {});
  if (path === "pair") return json(200, { token: "one-time-token" });
  return json(200, { account: SIGNED_OUT });
}

test("every action is for the server's own owner: a board owner and another member are refused", async () => {
  const { t, owner, ann, bob, id } = await setup();
  helper.answer = goodAnswer;
  const names = Object.keys(actions(ann, id));
  // Every public function of the module is in the list, so a new one cannot skip this test.
  const exported = Object.entries(remoteModule)
    .filter(([, value]) => typeof value === "function" && "isPublic" in value)
    .map(([name]) => name);
  expect(exported.toSorted()).toEqual(names.toSorted());

  for (const [name, call] of Object.entries(actions(owner, id))) {
    expect(await code(call()), `${name} as a board owner`).toBe("forbidden");
  }
  for (const [name, call] of Object.entries(actions(bob, id))) {
    expect(await code(call()), `${name} as another member`).toBe("forbidden");
  }
  for (const [name, call] of Object.entries(actions(t, id))) {
    expect(await code(call()), `${name} signed out`).toBe("unauthorized");
  }
  // None of them reached the server.
  expect(helper.calls).toEqual([]);

  for (const [name, call] of Object.entries(actions(ann, id))) {
    expect(await code(call()), `${name} as the server's owner`).toBe("ok");
  }
  expect(helper.calls.map((c) => [c.method, c.url.replace(HOST, ""), c.body])).toEqual([
    ["POST", "/__factory/pair", { label: "Factory (@ann)" }],
    ["GET", "/__factory/state", null],
    ["POST", "/__factory/accounts/github/login", {}],
    ["POST", "/__factory/accounts/claude/code", { id: "s-1", code: "abc#def" }],
    ["POST", "/__factory/accounts/codex/cancel", {}],
    ["POST", "/__factory/accounts/claude/logout", {}],
    ["GET", "/__factory/github/repos", null],
    ["POST", "/__factory/projects", { repo: "octocat/Hello-World" }],
    ["POST", "/__factory/projects/dismiss", { repo: "octocat/Hello-World" }],
  ]);
  // Each call goes to the server's own address, proves itself with the server's secret and
  // never follows a redirect.
  for (const call of helper.calls) {
    expect(call.url.startsWith(`${HOST}/__factory/`)).toBe(true);
    expect(call.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(call.redirect).toBe("error");
  }
});

test("the owner check comes before any other check", async () => {
  const { owner, bob, id } = await setup();
  for (const who of [owner, bob]) {
    expect(
      await code(who.action(api.codeServerRemote.addProject, { id, repo: "not a repo" })),
    ).toBe("forbidden");
    expect(
      await code(
        who.action(api.codeServerRemote.finishSignIn, { id, signInId: "s-1", code: "no hash" }),
      ),
    ).toBe("forbidden");
  }
  expect(helper.calls).toEqual([]);
});

test("a server that is not ready is not asked: state says unreachable, the rest say so", async () => {
  const { t, ann, id } = await setup();
  await t.mutation(internal.codeServers.patch, { id, status: "stopped" });
  const calls = actions(ann, id);
  expect(await calls.state()).toEqual({ reach: "unreachable", state: null });
  for (const [name, call] of Object.entries(calls)) {
    if (name === "state") continue;
    await expect(call(), name).rejects.toMatchObject({
      data: { code: "conflict", message: "The server is not ready yet." },
    });
  }
  expect(helper.calls).toEqual([]);
});

test("state returns the helper's answer cleaned, with null for every part that is not there", async () => {
  const { ann, id } = await setup();
  helper.answer = () =>
    json(200, {
      environmentId: "env-1",
      accounts: {
        github: { status: "signed_in", login: "octocat", signIn: null, problem: null },
        claude: pending(claudeSignIn()),
        // Only what the helper must send: the rest comes back as null.
        codex: { status: "signed_out" },
      },
      projects: [
        HELLO,
        { path: "/srv/work", name: "work", status: "cloning", managed: false },
        {
          path: "/home/factory/projects/octocat/Spoon-Knife",
          name: "Spoon-Knife",
          repo: "octocat/Spoon-Knife",
          status: "error",
          error: "failed",
          detail: "fatal: unable to checkout working tree",
          managed: true,
        },
      ],
    });
  expect(await ann.action(api.codeServerRemote.state, { id })).toStrictEqual({
    reach: "ok",
    state: {
      environmentId: "env-1",
      accounts: {
        github: { status: "signed_in", login: "octocat", signIn: null, problem: null },
        claude: pending(claudeSignIn()),
        codex: SIGNED_OUT,
      },
      projects: [
        HELLO,
        {
          path: "/srv/work",
          name: "work",
          repo: null,
          status: "cloning",
          error: null,
          detail: null,
          managed: false,
        },
        {
          path: "/home/factory/projects/octocat/Spoon-Knife",
          name: "Spoon-Knife",
          repo: "octocat/Spoon-Knife",
          status: "error",
          error: "failed",
          detail: "fatal: unable to checkout working tree",
          managed: true,
        },
      ],
      projectsError: null,
    },
  });
});

test("404 not_found means an old helper: state says old, and the rest say to restart the server", async () => {
  const { ann, id } = await setup();
  helper.answer = () => json(404, { error: "not_found" });
  const calls = actions(ann, id);
  expect(await calls.state()).toEqual({ reach: "old", state: null });
  for (const [name, call] of Object.entries(calls)) {
    // An old helper pairs like a new one, so a 404 for pairing is a plain refusal.
    if (name === "state" || name === "pair") continue;
    await expect(call(), name).rejects.toMatchObject({
      data: {
        code: "conflict",
        message: "Stop this server, then start it, to turn on sign-ins and projects.",
      },
    });
  }
});

test("502, 503, 401, a network error and an answer that is not the helper's mean unreachable", async () => {
  const { ann, id } = await setup();
  const answers: Array<[string, () => Response | Promise<Response>]> = [
    ["502 from Caddy", () => new Response("", { status: 502 })],
    ["503", () => json(503, { error: "pairing_not_configured" })],
    ["401", () => json(401, { error: "unauthorized" })],
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["a web page", () => new Response("<html>Welcome</html>", { status: 200 })],
    ["a list", () => json(200, [1, 2, 3])],
    ["a state without accounts", () => json(200, { projects: [] })],
    ["504", () => new Response("", { status: 504 })],
  ];
  for (const [what, answer] of answers) {
    helper.answer = answer;
    expect(await ann.action(api.codeServerRemote.state, { id }), what).toEqual({
      reach: "unreachable",
      state: null,
    });
  }
  // The other actions fail with one sentence. (Any JSON object is an answer to them, so the
  // state without accounts is left out.)
  for (const [what, answer] of answers.filter(([what]) => what !== "a state without accounts")) {
    helper.answer = answer;
    await expect(
      ann.action(api.codeServerRemote.startSignIn, { id, kind: "github" }),
      what,
    ).rejects.toMatchObject({
      data: {
        code: "server_unreachable",
        message: "The server did not answer. Try again in a moment.",
      },
    });
  }
  // An answer without a usable project or repo list is no answer either.
  helper.answer = () =>
    json(200, { project: { path: "relative/path", name: "x", status: "ready" } });
  expect(
    await code(ann.action(api.codeServerRemote.addProject, { id, repo: "octocat/Hello-World" })),
  ).toBe("server_unreachable");
  helper.answer = () => json(200, { repos: "none" });
  expect(await code(ann.action(api.codeServerRemote.repos, { id }))).toBe("server_unreachable");
});

/**
 * AbortSignal.timeout keeps real time in this test environment. This stand-in follows the fake
 * clock, and records the limit each call asked for.
 */
function fakeTimeouts() {
  return vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    const stop = new AbortController();
    setTimeout(
      () => stop.abort(Object.assign(new Error("timed out"), { name: "TimeoutError" })),
      ms,
    );
    return stop.signal;
  });
}

/** A helper that never answers: the call ends only when its time limit stops it. */
function neverAnswers(call: Call): Promise<Response> {
  return new Promise((_resolve, reject) => {
    call.signal?.addEventListener("abort", () => reject(call.signal?.reason));
  });
}

/**
 * Starts the fake clock, and returns the limits the calls ask for from then on. One call is made
 * first, because it loads the modules, which takes real time.
 */
async function startFakeClock(ann: Client, id: Id<"codeServers">) {
  await ann.action(api.codeServerRemote.state, { id });
  helper.calls = [];
  vi.useFakeTimers();
  return fakeTimeouts();
}

/** Runs what is already due, until the fake helper has been called. */
async function untilCalled(count: number) {
  for (let i = 0; i < 200 && helper.calls.length < count; i++) {
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(helper.calls).toHaveLength(count);
}

test("a helper that does not answer within 10 s is unreachable", async () => {
  const { ann, id } = await setup();
  const limits = await startFakeClock(ann, id);
  helper.answer = neverAnswers;

  let settled = false;
  const read = ann.action(api.codeServerRemote.state, { id }).finally(() => {
    settled = true;
  });
  await untilCalled(1);
  await vi.advanceTimersByTimeAsync(9_999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await read).toEqual({ reach: "unreachable", state: null });
  expect(helper.calls[0]?.signal?.aborted).toBe(true);

  const add = code(actions(ann, id).addProject());
  await untilCalled(2);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await add).toBe("server_unreachable");
  expect(limits.mock.calls).toEqual([[10_000], [10_000]]);
});

test("the four account calls wait 60 s, because the helper waits for the tool on the server", async () => {
  const { ann, id } = await setup();
  const limits = await startFakeClock(ann, id);
  const calls = actions(ann, id);
  const names = ["startSignIn", "finishSignIn", "cancelSignIn", "signOut"] as const;

  helper.answer = neverAnswers;
  for (const [index, name] of names.entries()) {
    let settled = false;
    const call = code(calls[name]()).finally(() => {
      settled = true;
    });
    await untilCalled(index + 1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(settled, name).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await call, name).toBe("server_unreachable");
  }
  expect(limits.mock.calls).toEqual([[60_000], [60_000], [60_000], [60_000]]);

  // A tool that printed no link: the helper says so after 20 s and more, and that is what the
  // person reads.
  helper.answer = () =>
    new Promise((resolve) => {
      setTimeout(() => resolve(json(500, { error: "failed" })), 25_000);
    });
  const slow = code(calls.startSignIn());
  await untilCalled(names.length + 1);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(await slow).toBe("server_failed");

  // The longest real answer: Claude's tool never took the pasted code, and its status command hung
  // twice after that.
  const account = { status: "signed_out", login: null, signIn: null, problem: "bad_code" };
  helper.answer = () =>
    new Promise((resolve) => {
      setTimeout(() => resolve(json(200, { account })), 53_000);
    });
  const longest = calls.finishSignIn();
  await untilCalled(names.length + 2);
  await vi.advanceTimersByTimeAsync(53_000);
  expect(await longest).toEqual(account);
});

test("an answer larger than any real one is not read to its end", async () => {
  const { ann, id } = await setup();
  const text = new TextEncoder();
  let pulled = 0;
  /** A state with spaces in it: 64 KB of them in each piece. Read whole, it is valid JSON. */
  const padded = (pieces: number) => () => {
    const parts = [
      text.encode('{"accounts":{},"projects":[]'),
      ...Array.from({ length: pieces }, () => new Uint8Array(64 * 1024).fill(32)),
      text.encode("}"),
    ];
    pulled = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          const part = parts[pulled++];
          if (part) controller.enqueue(part);
          else controller.close();
        },
      }),
      { status: 200 },
    );
  };

  // A quarter of a megabyte is read to its end.
  helper.answer = padded(4);
  expect((await ann.action(api.codeServerRemote.state, { id })).reach).toBe("ok");

  // Three megabytes are given up on after the first one, and the answer counts for nothing.
  helper.answer = padded(48);
  expect(await ann.action(api.codeServerRemote.state, { id })).toEqual({
    reach: "unreachable",
    state: null,
  });
  expect(pulled).toBeGreaterThan(15);
  expect(pulled).toBeLessThan(24);
});

test("the helper's refusals become plain sentences", async () => {
  const { ann, id } = await setup();
  const calls = actions(ann, id);
  const cases: Array<[number, string, () => Promise<unknown>, string, string]> = [
    [409, "github_signed_out", calls.repos, "conflict", "Sign in to GitHub first."],
    [400, "invalid_repo", calls.addProject, "invalid_request", "A repo looks like owner/name."],
    [
      429,
      "busy",
      calls.addProject,
      "conflict",
      "This server is already cloning three repos. Wait for one to finish.",
    ],
    [
      400,
      "invalid_code",
      calls.finishSignIn,
      "invalid_request",
      "That does not look like the full code. Copy all of it, including the # in the middle.",
    ],
    [
      409,
      "no_sign_in",
      calls.finishSignIn,
      "conflict",
      "This sign-in is not waiting any more. Start again.",
    ],
    [
      409,
      "too_many",
      calls.addProject,
      "conflict",
      "This server already has 100 projects. Remove one in T3 Code first.",
    ],
    // What Factory has no sentence for, and what is not a code at all.
    [
      500,
      "failed",
      calls.startSignIn,
      "server_failed",
      "The server could not do that. Try again in a moment.",
    ],
    [
      400,
      "invalid_request",
      calls.signOut,
      "server_failed",
      "The server could not do that. Try again in a moment.",
    ],
    [
      400,
      "constructor",
      calls.cancelSignIn,
      "server_failed",
      "The server could not do that. Try again in a moment.",
    ],
    [
      404,
      "<b>Not found</b>",
      calls.dismissProject,
      "server_failed",
      "The server could not do that. Try again in a moment.",
    ],
  ];
  /** The HTTP status that goes with each code: 502 means the server failed, not the request. */
  const statuses: Record<string, number> = {
    conflict: 409,
    invalid_request: 400,
    server_failed: 502,
  };
  for (const [status, error, call, failCode, message] of cases) {
    helper.answer = () => json(status, { error });
    await expect(call(), error).rejects.toMatchObject({
      data: { code: failCode, message, status: statuses[failCode] },
    });
  }
  // A refusal on the state route is no state: it never fails the read.
  helper.answer = () => json(429, { error: "busy" });
  expect(await calls.state()).toEqual({ reach: "unreachable", state: null });
});

test("no helper answer, pasted code or secret reaches an error text or a log line", async () => {
  const { ann, id } = await setup();
  const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const MARK = "HELPER-WORDS-7f3a";
  /** Shaped like one of the helper's error codes, so it is passed on as a code. */
  const CODE_MARK = "helper_words_7f3a";
  const PASTED = "pasted-4b1d#state-9c2e";
  const errors: unknown[] = [];
  const keep = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      errors.push(error);
    }
  };
  const finish = () =>
    ann.action(api.codeServerRemote.finishSignIn, { id, signInId: "c-1", code: PASTED });
  const answers: Array<() => Response | Promise<Response>> = [
    () => json(400, { error: MARK, detail: MARK }),
    () => json(400, { error: CODE_MARK }),
    () => json(409, { error: "no_sign_in", detail: MARK }),
    () => json(500, { error: "failed", output: MARK }),
    () => new Response(MARK, { status: 502 }),
    () => new Response(MARK, { status: 200 }),
    () => Promise.reject(new Error(`${MARK} Bearer ${SECRET}`)),
  ];
  for (const answer of answers) {
    helper.answer = answer;
    await keep(finish());
    await keep(ann.action(api.codeServerRemote.addProject, { id, repo: "octocat/Hello-World" }));
    await keep(ann.action(api.codeServerRemote.state, { id }));
  }
  // The pasted code did go to the helper, and every failing call was really made.
  expect(helper.calls.some((c) => (c.body as { code?: string } | null)?.code === PASTED)).toBe(
    true,
  );
  expect(errors).toHaveLength(answers.length * 2);

  // inspect shows an Error's message and stack, and the data a ConvexError carries.
  const said = inspect([errors, logs.flatMap((log) => log.mock.calls)], { depth: 8 });
  expect(said).toContain("The server could not do that. Try again in a moment.");
  for (const secret of [MARK, CODE_MARK, PASTED, "pasted-4b1d", SECRET, "Bearer"]) {
    expect(said).not.toContain(secret);
  }
});

test("a pasted code is checked before it is sent, and sent without the space around it", async () => {
  const { ann, id } = await setup();
  helper.answer = () =>
    json(200, { account: { status: "signed_in", login: "ann@example.com", problem: null } });
  const finish = (pasted: string) =>
    ann.action(api.codeServerRemote.finishSignIn, { id, signInId: "c-1", code: pasted });

  for (const bad of [
    "",
    "   ",
    "nohash",
    "#",
    "#state456",
    "abc123#",
    "two words#x",
    "line#one\nline#two",
    `${"a".repeat(1023)}#b`,
  ]) {
    await expect(finish(bad), JSON.stringify(bad)).rejects.toMatchObject({
      data: {
        code: "invalid_request",
        message:
          "That does not look like the full code. Copy all of it, including the # in the middle.",
      },
    });
  }
  expect(helper.calls).toEqual([]);

  expect(await finish("  abc123#state456\n")).toStrictEqual({
    status: "signed_in",
    login: "ann@example.com",
    signIn: null,
    problem: null,
  });
  expect(helper.calls.map((c) => c.body)).toEqual([{ id: "c-1", code: "abc123#state456" }]);
});

test("a repo is checked before it is sent, and sent as owner/name", async () => {
  const { ann, id } = await setup();
  helper.answer = goodAnswer;
  for (const bad of ["", "octocat", "a/b/c", "-octocat/x", "octocat/..", "octocat/a b", "../x"]) {
    for (const call of [
      ann.action(api.codeServerRemote.addProject, { id, repo: bad }),
      ann.action(api.codeServerRemote.dismissProject, { id, repo: bad }),
    ]) {
      await expect(call, JSON.stringify(bad)).rejects.toMatchObject({
        data: { code: "invalid_request", message: "A repo looks like owner/name." },
      });
    }
  }
  expect(helper.calls).toEqual([]);

  const added = await ann.action(api.codeServerRemote.addProject, {
    id,
    repo: " octocat/Hello-World.git ",
  });
  expect(added).toStrictEqual({ ...HELLO, status: "cloning" });
  expect(
    await ann.action(api.codeServerRemote.dismissProject, { id, repo: "octocat/Hello-World" }),
  ).toBeNull();
  expect(helper.calls.map((c) => c.body)).toEqual([
    { repo: "octocat/Hello-World" },
    { repo: "octocat/Hello-World" },
  ]);
});

test("the sign-in actions return the helper's account, cleaned for its kind", async () => {
  const { ann, id } = await setup();
  // The helper's link for GitHub is never used, and an extra field never comes through.
  helper.answer = () =>
    json(200, {
      account: {
        ...pending(githubSignIn({ url: "https://evil.example/login", token: "gho_x" })),
        token: "gho_x",
      },
      token: "gho_x",
    });
  expect(await ann.action(api.codeServerRemote.startSignIn, { id, kind: "github" })).toStrictEqual(
    pending(githubSignIn()),
  );

  // The same answer is no Codex sign-in: the link and the code are GitHub's.
  expect(await ann.action(api.codeServerRemote.startSignIn, { id, kind: "codex" })).toStrictEqual(
    FAILED,
  );

  helper.answer = () =>
    json(200, { account: pending(claudeSignIn({ url: "javascript:alert(1)" })) });
  expect(await ann.action(api.codeServerRemote.startSignIn, { id, kind: "claude" })).toStrictEqual(
    FAILED,
  );

  helper.answer = () =>
    json(200, { account: { status: "signed_in", login: "octocat", problem: "logout_failed" } });
  expect(await ann.action(api.codeServerRemote.signOut, { id, kind: "github" })).toStrictEqual({
    status: "signed_in",
    login: "octocat",
    signIn: null,
    problem: "logout_failed",
  });

  // An answer without an account is read as a sign-in that failed.
  helper.answer = () => json(200, {});
  expect(await ann.action(api.codeServerRemote.cancelSignIn, { id, kind: "codex" })).toStrictEqual(
    FAILED,
  );
});

test("repos returns the list cleaned, with the push time as a number", async () => {
  const { ann, id } = await setup();
  helper.answer = () =>
    json(200, {
      repos: [
        {
          repo: "octocat/Hello-World",
          private: false,
          description: "My first repository",
          pushedAt: "2026-12-09T08:15:30Z",
          cloneUrl: "https://x:y@evil.example/",
        },
        { repo: "octocat/secret", private: true, description: null, pushedAt: null },
        { repo: "octocat/bare" },
        { repo: "not a repo", private: false },
      ],
      more: false,
    });
  expect(await ann.action(api.codeServerRemote.repos, { id })).toStrictEqual({
    repos: [
      {
        repo: "octocat/Hello-World",
        private: false,
        description: "My first repository",
        pushedAt: Date.UTC(2026, 11, 9, 8, 15, 30),
      },
      { repo: "octocat/secret", private: true, description: null, pushedAt: null },
      { repo: "octocat/bare", private: false, description: null, pushedAt: null },
    ],
    more: false,
  });
});

// ---------------------------------------------------------------------------
// The cleaning rules, with what a hostile helper could send

test("a GitHub sign-in always gets GitHub's own link, and its code must be GitHub's shape", () => {
  for (const url of ["javascript:alert(1)", "https://github.com.evil.example/login/device", 7]) {
    expect(cleanAccount("github", pending(githubSignIn({ url })))).toStrictEqual(
      pending(githubSignIn()),
    );
  }
  for (const bad of ["00da-32bc", "00DA32BC", "00DA-32BCD", "00DA-32B", " 00DA-32BC", null, 7]) {
    expect(cleanAccount("github", pending(githubSignIn({ code: bad })))).toStrictEqual(FAILED);
  }
  expect(cleanAccount("github", pending(githubSignIn({ code: "<b>00DA-32BC</b>" })))).toStrictEqual(
    FAILED,
  );
});

test("a Codex sign-in needs exactly Codex's link and a code of its shape", () => {
  expect(cleanAccount("codex", pending(codexSignIn()))).toStrictEqual(pending(codexSignIn()));
  for (const code of ["TJ3Y-Z4GT", "TJ3Y-Z4GT8X"]) {
    expect(cleanAccount("codex", pending(codexSignIn({ code })))).toStrictEqual(
      pending(codexSignIn({ code })),
    );
  }
  for (const url of [
    "javascript:alert(1)",
    "https://auth.openai.com/codex/device/",
    "https://auth.openai.com/codex/device?next=https://evil.example",
    "https://auth.openai.com.evil.example/codex/device",
    "http://auth.openai.com/codex/device",
    null,
  ]) {
    expect(cleanAccount("codex", pending(codexSignIn({ url })))).toStrictEqual(FAILED);
  }
  for (const code of ["TJ3Y-Z4G", "TJ3Y-Z4GT8XY", "tj3y-z4gt8", "TJ3YZ4GT8", null]) {
    expect(cleanAccount("codex", pending(codexSignIn({ code })))).toStrictEqual(FAILED);
  }
});

test("a Claude Code sign-in needs an https link to the sign-in page on claude.ai or claude.com", () => {
  expect(cleanAccount("claude", pending(claudeSignIn()))).toStrictEqual(pending(claudeSignIn()));
  expect(
    cleanAccount(
      "claude",
      pending(claudeSignIn({ url: "https://claude.com/oauth/authorize?x=1" })),
    ),
  ).toStrictEqual(pending(claudeSignIn({ url: "https://claude.com/oauth/authorize?x=1" })));
  // Claude Code has no code to show, so one the helper sends is dropped.
  expect(
    cleanAccount("claude", pending(claudeSignIn({ code: "<img src=x onerror=alert(1)>" }))),
  ).toStrictEqual(pending(claudeSignIn()));
  // The link that comes back is the parsed one: what was checked is what the browser opens.
  expect(
    cleanAccount(
      "claude",
      pending(claudeSignIn({ url: " HTTPS://CLAUDE.AI/oauth/authorize?x=1 " })),
    ).signIn?.url,
  ).toBe("https://claude.ai/oauth/authorize?x=1");

  for (const url of [
    "javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "https://claude.ai.evil.example/oauth/authorize?x=1",
    "https://evil.example/claude.ai/oauth/authorize",
    "https://claude.ai@evil.example/oauth/authorize",
    "https://user:password@claude.ai/oauth/authorize",
    "https://claude.ai%2eevil.example/oauth/authorize",
    "https://claude.ai./oauth/authorize",
    "https://claude.ai:8443/oauth/authorize",
    "https://xn--claud-9ua.ai/oauth/authorize",
    "http://claude.ai/oauth/authorize",
    "//claude.ai/oauth/authorize",
    "claude.ai/oauth/authorize",
    "https://claude.ai/",
    "https://claude.ai/share/x",
    "https://claude.ai/artifact/x",
    "https://claude.ai/oauth/authorize/../../share/x",
    "https://claude.com/redirect/evil.example/oauth/authorize",
    `https://claude.ai/oauth/authorize?x=${"a".repeat(600)}`,
    "",
    null,
    { href: CLAUDE_LINK },
  ]) {
    expect(cleanAccount("claude", pending(claudeSignIn({ url }))), String(url)).toStrictEqual(
      FAILED,
    );
  }
});

test("an account keeps only its known fields, and anything unknown in them becomes failed", () => {
  // A sign-in is kept only while the account is pending.
  expect(
    cleanAccount("github", {
      status: "signed_in",
      login: "octocat",
      signIn: githubSignIn(),
      problem: null,
      token: "gho_secret",
    }),
  ).toStrictEqual({ status: "signed_in", login: "octocat", signIn: null, problem: null });
  // JSON can carry "__proto__" as a plain key. It is one more unknown field.
  const sneaky = JSON.parse(
    '{"status":"signed_out","__proto__":{"status":"signed_in","login":"root"},"constructor":7}',
  );
  expect(cleanAccount("github", sneaky)).toStrictEqual(SIGNED_OUT);
  expect(Object.keys(cleanAccount("github", sneaky)).toSorted()).toEqual([
    "login",
    "problem",
    "signIn",
    "status",
  ]);

  // An unknown problem code is "failed"; each listed one stays.
  expect(cleanAccount("codex", { ...SIGNED_OUT, problem: "exploded" }).problem).toBe("failed");
  expect(cleanAccount("codex", { ...SIGNED_OUT, problem: { code: "expired" } }).problem).toBe(
    "failed",
  );
  for (const problem of ["expired", "failed", "bad_code", "stopped", "logout_failed", null]) {
    expect(cleanAccount("codex", { ...SIGNED_OUT, problem }).problem).toBe(problem);
  }

  // An unknown status, or no account at all, is a sign-in that failed.
  for (const bad of [{ status: "root" }, { login: "octocat" }, null, undefined, "signed_in", []]) {
    expect(cleanAccount("github", bad)).toStrictEqual(FAILED);
  }
  // Pending without a usable sign-in is not pending.
  for (const signIn of [
    null,
    "soon",
    githubSignIn({ id: "" }),
    githubSignIn({ id: "two words" }),
    githubSignIn({ id: "x".repeat(101) }),
    githubSignIn({ needsCode: "no" }),
    githubSignIn({ expiresAt: "tomorrow" }),
    githubSignIn({ expiresAt: Number.POSITIVE_INFINITY }),
  ]) {
    expect(cleanAccount("github", pending(signIn))).toStrictEqual(FAILED);
  }

  // A login is text of at most 100 characters. A longer one is dropped, never cut: a cut login
  // would name another account.
  expect(cleanAccount("github", { status: "signed_in", login: "o".repeat(100) }).login).toBe(
    "o".repeat(100),
  );
  for (const login of ["o".repeat(101), 7, "", { name: "octocat" }, null]) {
    expect(cleanAccount("github", { status: "signed_in", login }).login).toBeNull();
  }
});

test("a project needs a path from the root; its other parts are cut or dropped", () => {
  expect(cleanProject({ ...HELLO, secret: "x", env: { TOKEN: "y" } })).toStrictEqual(HELLO);

  // A path without a leading slash, a path that is too long, or no path: no project.
  for (const path of [
    "home/factory/projects/octocat/Hello-World",
    "./Hello-World",
    "~/projects/x",
    "C:\\projects",
    `/${"a".repeat(400)}`,
    "",
    null,
    7,
  ]) {
    expect(cleanProject({ ...HELLO, path }), String(path)).toBeNull();
  }
  expect(cleanProject({ ...HELLO, path: `/${"a".repeat(399)}` })?.path).toHaveLength(400);
  for (const bad of [
    { ...HELLO, name: 7 },
    { ...HELLO, name: "" },
    { ...HELLO, status: "gone" },
  ]) {
    expect(cleanProject(bad)).toBeNull();
  }
  for (const bad of [null, "project", [HELLO]]) expect(cleanProject(bad)).toBeNull();

  expect(cleanProject({ ...HELLO, name: "n".repeat(500) })?.name).toBe("n".repeat(200));
  // A repo that is not owner/name becomes null; the project stays.
  for (const repo of [
    "octocat",
    "a/b/c",
    "octocat/..",
    "https://github.com/octocat/x",
    "o_o/x",
    7,
  ]) {
    expect(cleanProject({ ...HELLO, repo }), String(repo)).toStrictEqual({ ...HELLO, repo: null });
  }
  expect(cleanProject({ ...HELLO, managed: "yes" })?.managed).toBe(false);

  // An error only with the status "error": an unknown code is "failed", each listed one stays.
  const failed = { ...HELLO, status: "error", error: "failed", detail: "fatal: boom" };
  expect(cleanProject(failed)).toStrictEqual(failed);
  for (const error of ["not_found_or_private", "disk_full", "network", "stopped", "t3"]) {
    // A detail comes only with the error "failed".
    expect(cleanProject({ ...failed, error })).toStrictEqual({ ...failed, error, detail: null });
  }
  for (const error of ["exploded", null, undefined, 7]) {
    expect(cleanProject({ ...failed, error })?.error).toBe("failed");
  }
  expect(cleanProject({ ...failed, detail: "d".repeat(900) })?.detail).toBe("d".repeat(300));
  expect(cleanProject({ ...failed, detail: { text: "x" } })?.detail).toBeNull();
  expect(cleanProject({ ...HELLO, error: "disk_full", detail: "x" })).toStrictEqual(HELLO);
});

test("a state keeps at most 100 projects and only its known fields", () => {
  const many = Array.from({ length: 500 }, (_, i) => ({
    ...HELLO,
    path: `/p/${i}`,
    name: `p${i}`,
  }));
  const state = cleanState({
    environmentId: "env-1",
    accounts: { github: SIGNED_OUT, claude: SIGNED_OUT, codex: SIGNED_OUT, gitlab: SIGNED_OUT },
    // Unusable ones do not count toward the 100.
    projects: [{ ...HELLO, path: "no-slash" }, null, ...many],
    projectsError: "starting",
    tokens: ["gho_x"],
  });
  expect(state?.projects).toHaveLength(100);
  expect(state?.projects[0]?.path).toBe("/p/0");
  expect(state?.projects[99]?.path).toBe("/p/99");
  expect(Object.keys(state ?? {}).toSorted()).toEqual([
    "accounts",
    "environmentId",
    "projects",
    "projectsError",
  ]);
  expect(Object.keys(state?.accounts ?? {}).toSorted()).toEqual(["claude", "codex", "github"]);
  expect(state?.projectsError).toBe("starting");

  const base = { accounts: {}, projects: [] };
  // An account the helper left out is a sign-in that failed, never a missing value.
  expect(cleanState(base)).toStrictEqual({
    environmentId: null,
    accounts: { github: FAILED, claude: FAILED, codex: FAILED },
    projects: [],
    projectsError: null,
  });
  expect(cleanState({ ...base, projectsError: "unavailable" })?.projectsError).toBe("unavailable");
  expect(cleanState({ ...base, projectsError: "exploded" })?.projectsError).toBe("unavailable");
  for (const environmentId of [7, "", "e".repeat(201), { id: "env-1" }]) {
    expect(cleanState({ ...base, environmentId })?.environmentId).toBeNull();
  }
  for (const bad of [
    null,
    "state",
    [],
    {},
    { accounts: {} },
    { projects: [] },
    { accounts: [], projects: [] },
  ]) {
    expect(cleanState(bad)).toBeNull();
  }
});

test("a repo list keeps at most 300 repos, each a real owner/name", () => {
  const many = Array.from({ length: 400 }, (_, i) => ({
    repo: `octocat/r${i}`,
    private: i % 2 === 0,
  }));
  const cut = cleanRepos({ repos: many, more: false });
  expect(cut?.repos).toHaveLength(300);
  expect(cut?.repos[299]).toStrictEqual({
    repo: "octocat/r299",
    private: false,
    description: null,
    pushedAt: null,
  });
  // Cutting the list means there is more.
  expect(cut?.more).toBe(true);
  expect(cleanRepos({ repos: many.slice(0, 300), more: false })?.more).toBe(false);
  expect(cleanRepos({ repos: [], more: true })?.more).toBe(true);
  expect(cleanRepos({ repos: [], more: "yes" })?.more).toBe(false);

  const one = (extra: Record<string, unknown>) =>
    cleanRepos({ repos: [{ repo: "octocat/Hello-World", ...extra }] })?.repos[0];
  expect(one({ description: "d".repeat(900) })?.description).toBe("d".repeat(300));
  expect(one({ description: 7 })?.description).toBeNull();
  expect(one({ private: "yes" })?.private).toBe(false);
  expect(one({ pushedAt: "2026-12-09T08:15:30Z" })?.pushedAt).toBe(
    Date.UTC(2026, 11, 9, 8, 15, 30),
  );
  for (const pushedAt of ["yesterday", "", 1_800_000_000_000, null, "9".repeat(41)]) {
    expect(one({ pushedAt })?.pushedAt).toBeNull();
  }
  expect(
    cleanRepos({ repos: [{ repo: "octocat" }, { repo: "a/b/c" }, null, "octocat/x", { repo: 7 }] }),
  ).toStrictEqual({ repos: [], more: false });
  for (const bad of [null, [], {}, { repos: {} }, "repos"]) expect(cleanRepos(bad)).toBeNull();
});

test("text that is cut never ends in half a character, and half a character is never kept", () => {
  // An emoji is two code units: a cut in the middle leaves a replacement character.
  expect(cleanProject({ ...HELLO, name: `${"n".repeat(199)}\u{1F600}` })?.name).toBe(
    `${"n".repeat(199)}\ufffd`,
  );
  expect(
    cleanProject({ ...HELLO, status: "error", error: "failed", detail: "fatal: \ud83d boom" })
      ?.detail,
  ).toBe("fatal: \ufffd boom");
  // A login, an id or a path cannot be repaired, so it is dropped.
  expect(cleanAccount("github", { status: "signed_in", login: "octo\ud83dcat" }).login).toBeNull();
  expect(cleanProject({ ...HELLO, path: "/home/\ud83d" })).toBeNull();
  expect(
    cleanState({ accounts: {}, projects: [], environmentId: "env\udc00" })?.environmentId,
  ).toBeNull();
  expect(cleanProject({ ...HELLO, name: "caf\u00e9 \u{1F600}" })?.name).toBe("caf\u00e9 \u{1F600}");
});

test("a repo name follows the helper's rules, and a pasted code its rule", () => {
  expect(repoName("octocat/Hello-World")).toBe("octocat/Hello-World");
  expect(repoName("octocat/Hello-World.git")).toBe("octocat/Hello-World");
  expect(repoName("a/b")).toBe("a/b");
  expect(repoName(`${"a".repeat(39)}/${"b".repeat(100)}`)).toBe(
    `${"a".repeat(39)}/${"b".repeat(100)}`,
  );
  expect(repoName("octocat/.github")).toBe("octocat/.github");
  for (const bad of [
    "octocat",
    "octocat/",
    "/Hello-World",
    "a/b/c",
    "-octocat/x",
    "octo_cat/x",
    "octocat/.",
    "octocat/..",
    "octocat/...git",
    "octocat/.git",
    "octocat/a b",
    "octocat/x\n",
    "octocat/x?y",
    `${"a".repeat(40)}/x`,
    `a/${"b".repeat(101)}`,
    "https://github.com/octocat/Hello-World",
    7,
    null,
    ["octocat/x"],
  ]) {
    expect(repoName(bad), String(bad)).toBeNull();
  }

  expect(pastedCode("abc#def")).toBe("abc#def");
  expect(pastedCode("  abc#def\n")).toBe("abc#def");
  expect(pastedCode("a#b#c")).toBe("a#b#c");
  expect(pastedCode(`${"a".repeat(1022)}#b`)).toHaveLength(1024);
  for (const bad of [
    "",
    "abcdef",
    "#",
    "#abcdef",
    "abcdef#",
    "abc #def",
    "abc#d\tef",
    "abc#d\u00e9f",
    `${"a".repeat(1023)}#b`,
  ]) {
    expect(pastedCode(bad), JSON.stringify(bad)).toBeNull();
  }
});

test("an answer is read by its status first: ok, old, unreachable, or a refusal with its code", () => {
  expect(readOutcome(200, '{"a":1}')).toEqual({ kind: "ok", body: { a: 1 } });
  expect(readOutcome(200, "{}")).toEqual({ kind: "ok", body: {} });
  for (const text of ["", "<html>", "[1]", '"ok"', "null", "7"]) {
    expect(readOutcome(200, text)).toEqual({ kind: "unreachable" });
  }
  expect(readOutcome(404, '{"error":"not_found"}')).toEqual({ kind: "old" });
  // Another 404 is not the old helper speaking.
  expect(readOutcome(404, "")).toEqual({ kind: "failure", code: "failed" });
  expect(readOutcome(404, '{"error":"no_sign_in"}')).toEqual({
    kind: "failure",
    code: "no_sign_in",
  });
  // not_found is "old" only with the status that goes with it.
  expect(readOutcome(400, '{"error":"not_found"}')).toEqual({ kind: "failure", code: "not_found" });

  expect(readOutcome(409, '{"error":"github_signed_out"}')).toEqual({
    kind: "failure",
    code: "github_signed_out",
  });
  expect(readOutcome(429, '{"error":"busy"}')).toEqual({ kind: "failure", code: "busy" });
  expect(readOutcome(500, '{"error":"failed"}')).toEqual({ kind: "failure", code: "failed" });
  // What is not shaped like a code is not passed on.
  for (const error of [
    "Body Too Large",
    "a".repeat(41),
    "<script>",
    "",
    7,
    null,
    { code: "busy" },
  ]) {
    expect(readOutcome(400, JSON.stringify({ error }))).toEqual({
      kind: "failure",
      code: "failed",
    });
  }
  expect(readOutcome(413, "body too large")).toEqual({ kind: "failure", code: "failed" });

  for (const status of [401, 502, 503, 504, 301, 100, 0]) {
    expect(readOutcome(status, '{"error":"busy"}'), String(status)).toEqual({
      kind: "unreachable",
    });
  }
});

// New session and Open Code wait for pairing, which is in this file. Google's client library is slow
// to load on a fresh Convex machine, so this file must never load it, not even through another file.
test("the file loads without Google's library", async () => {
  let loaded = false;
  vi.resetModules();
  vi.doMock("@google-cloud/compute", () => {
    loaded = true;
    throw new Error("Google's library was loaded.");
  });
  try {
    expect(await import("./codeServerRemote")).toHaveProperty("pair");
    expect(loaded).toBe(false);
    // The trap works: the file that does use the library cannot load.
    await expect(import("./codeServersNode")).rejects.toThrow();
    expect(loaded).toBe(true);
  } finally {
    vi.doUnmock("@google-cloud/compute");
    vi.resetModules();
  }
});
