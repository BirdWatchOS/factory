// The helper's HTTP side: the public health route, the secret, the old pairing route, bad input
// for every route, and what GET /state looks like. Each test runs the real helper.
import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { ENVIRONMENT_ID, SECRET, startWorld } from "./harness.mjs";
import { PAIRING_TOKEN, T3_ERROR_TEXT } from "./stubs/secrets.mjs";

const SIGNED_OUT = { status: "signed_out", login: null, signIn: null, problem: null };

// The helper asks every tool for its status when it starts, and gets a token for T3's list.
// Anything else it runs is something a request made it do.
function actions(world) {
  const routine = [
    "gh api user",
    "gh auth token --hostname github.com",
    "codex login status",
    "claude auth status --json",
    "t3 auth session issue --token-only --ttl 12h --scope orchestration:read --label Factory helper",
  ];
  return world
    .calls()
    .map((call) => `${call.tool} ${call.args.join(" ")}`)
    .filter((line) => !routine.includes(line));
}

// Every route that needs the secret, with a body it accepts.
const ROUTES = [
  ["POST", "/__factory/pair", {}],
  ["GET", "/__factory/state", undefined],
  ["POST", "/__factory/accounts/github/login", {}],
  ["POST", "/__factory/accounts/claude/login", {}],
  ["POST", "/__factory/accounts/codex/login", {}],
  ["POST", "/__factory/accounts/claude/code", { id: "x", code: "a#b" }],
  ["POST", "/__factory/accounts/github/cancel", {}],
  ["POST", "/__factory/accounts/claude/cancel", {}],
  ["POST", "/__factory/accounts/codex/cancel", {}],
  ["POST", "/__factory/accounts/github/logout", {}],
  ["POST", "/__factory/accounts/claude/logout", {}],
  ["POST", "/__factory/accounts/codex/logout", {}],
  ["GET", "/__factory/github/repos", undefined],
  ["POST", "/__factory/projects", { repo: "octocat/Hello-World" }],
  ["POST", "/__factory/projects/dismiss", { repo: "octocat/Hello-World" }],
];

test("health is public, and setup turns true when setup.sh's marker file is there", async (t) => {
  const world = await startWorld(t);
  const before = await world.get("/__factory/health", { secret: null });
  assert.equal(before.status, 200);
  assert.deepEqual(before.json, {
    ok: true,
    server: true,
    ref: "main",
    commit: "abc123",
    setup: false,
  });
  writeFileSync(world.readyFile, "");
  assert.equal((await world.get("/__factory/health", { secret: null })).json.setup, true);
  world.t3Mode = "down";
  const down = await world.get("/__factory/health", { secret: null });
  assert.deepEqual([down.status, down.json.ok, down.json.server], [200, true, false]);
});

test("every route but health refuses a missing or wrong secret with 401", async (t) => {
  const world = await startWorld(t);
  for (const [method, path, body] of ROUTES) {
    for (const secret of [null, "wrong-secret", `${SECRET}x`, ""]) {
      const answer = await world.call(method, path, { body, secret });
      assert.deepEqual([answer.status, answer.json], [401, { error: "unauthorized" }], path);
    }
    const basic = await world.call(method, path, {
      body,
      secret: null,
      headers: { authorization: `Basic ${SECRET}` },
    });
    assert.equal(basic.status, 401, path);
  }
  // Nothing was started for any of them.
  assert.deepEqual(actions(world), []);
  assert.equal((await world.state()).projects.length, 0);
});

test("without a secret hash in the metadata, every route but health answers 503", async (t) => {
  const world = await startWorld(t);
  world.secretHash = null;
  for (const [method, path, body] of ROUTES) {
    const answer = await world.call(method, path, { body });
    assert.deepEqual([answer.status, answer.json], [503, { error: "pairing_not_configured" }]);
  }
  assert.equal((await world.get("/__factory/health", { secret: null })).status, 200);
  world.secretHash = "not-a-hash";
  assert.equal((await world.get("/__factory/state")).status, 503);
});

test("unknown routes and wrong methods are 404, with or without the secret", async (t) => {
  const world = await startWorld(t);
  const unknown = [
    ["GET", "/"],
    ["GET", "/__factory"],
    ["GET", "/__factory/"],
    ["GET", "/__factory/nope"],
    ["GET", "/__factory/state/"],
    ["POST", "/__factory/state"],
    ["POST", "/__factory/health"],
    ["GET", "/__factory/pair"],
    ["GET", "/__factory/projects"],
    ["DELETE", "/__factory/projects"],
    ["GET", "/__factory/accounts/github/login"],
    ["POST", "/__factory/accounts/gitlab/login"],
    ["POST", "/__factory/accounts/github/code"],
    ["POST", "/__factory/accounts/codex/code"],
    ["POST", "/__factory/accounts/github"],
    ["POST", "/__factory/accounts/github/login/extra"],
    ["POST", "/__factory/github/repos"],
    ["GET", "/__factory/projects/dismiss"],
    ["GET", "/api/projects"],
  ];
  for (const [method, path] of unknown) {
    for (const secret of [SECRET, null]) {
      const answer = await world.call(method, path, { secret });
      assert.deepEqual([answer.status, answer.json], [404, { error: "not_found" }], path);
    }
  }
  // A query string is not part of the route.
  assert.equal((await world.get("/__factory/health?x=1", { secret: null })).status, 200);
});

test("pair answers as before: a token, and its old error texts", async (t) => {
  const world = await startWorld(t);
  const paired = await world.post("/__factory/pair", { label: "Factory (@toan)" });
  assert.deepEqual(
    [paired.status, paired.json],
    [200, { token: PAIRING_TOKEN, expiresAt: "2030-01-01T00:10:00.000Z" }],
  );
  assert.deepEqual(world.calls("t3").at(-1).args, [
    "auth",
    "pairing",
    "create",
    "--json",
    "--ttl",
    "10m",
    "--label",
    "Factory (@toan)",
  ]);
  assert.equal((await world.call("POST", "/__factory/pair")).status, 200, "no body at all");
  assert.equal(world.calls("t3").at(-1).args.at(-1), "Factory");

  const notJson = await world.post("/__factory/pair", "{");
  assert.deepEqual([notJson.status, notJson.json], [400, { error: "invalid JSON" }]);
  const badLabel = await world.post("/__factory/pair", { label: 7 });
  assert.deepEqual([badLabel.status, badLabel.json], [400, { error: "label must be a string" }]);
  const big = await world.post("/__factory/pair", { label: "x".repeat(5000) });
  assert.deepEqual([big.status, big.json], [413, { error: "body too large" }]);

  // T3 prints its errors on stdout. Neither that text nor the command line reaches the log.
  world.setT3({ pairingFails: true });
  const failed = await world.post("/__factory/pair", { label: "a-label-to-look-for" });
  assert.deepEqual([failed.status, failed.json], [500, { error: "internal_error" }]);
  const log = world.logs().join("\n");
  assert.equal(log.includes(T3_ERROR_TEXT), false);
  assert.equal(log.includes("a-label-to-look-for"), false);
  assert.equal(log.includes("--label"), false);
  assert.equal(log.includes(PAIRING_TOKEN), false);
  assert.equal(world.logs().includes("pair: T3 gave no pairing token"), true);
  assert.equal(world.logs().includes("pair: issued a pairing token (Factory (@toan))"), true);
});

test("a body over 4 KB is refused on every route that reads one", async (t) => {
  const world = await startWorld(t);
  const big = JSON.stringify({ repo: "octocat/Hello-World", pad: "x".repeat(4096) });
  for (const [method, path] of ROUTES) {
    if (method !== "POST" || path === "/__factory/pair") continue;
    const answer = await world.post(path, big);
    assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_request" }], path);
    // Without a Content-Length too: the helper counts what arrives.
    const chunks = [big.slice(0, 2000), big.slice(2000)];
    const stream = new ReadableStream({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk === undefined) controller.close();
        else controller.enqueue(new TextEncoder().encode(chunk));
      },
    });
    const response = await fetch(`${world.url}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}` },
      body: stream,
      duplex: "half",
    });
    assert.equal(response.status, 400, path);
  }
  // 4 KB itself is fine.
  const empty = JSON.stringify({ repo: "a/..", pad: "" });
  const fits = JSON.stringify({ repo: "a/..", pad: "x".repeat(4096 - empty.length) });
  assert.equal(Buffer.byteLength(fits), 4096);
  assert.deepEqual((await world.post("/__factory/projects", fits)).json, { error: "invalid_repo" });
  assert.deepEqual(actions(world), [], "no tool was started");
});

test("a body that is not a JSON object is 400 invalid_request", async (t) => {
  const world = await startWorld(t);
  for (const [method, path] of ROUTES) {
    if (method !== "POST" || path === "/__factory/pair") continue;
    for (const body of ["[]", "null", '"text"', "7", "{", "repo=a/b"]) {
      const answer = await world.post(path, body);
      assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_request" }], path);
    }
  }
  assert.deepEqual(actions(world), [], "no tool was started");
});

test("bad repo names are 400 invalid_repo and make nothing on disk", async (t) => {
  const world = await startWorld(t);
  const bad = [
    "../x",
    "--help/x",
    "a/..",
    "a/.git",
    "-a/x",
    "a/b/c",
    "a/b c",
    "a",
    "",
    "a/",
    "/etc/passwd",
    "https://github.com/a/b",
    7,
    null,
    ["a/b"],
    { owner: "a", name: "b" },
  ];
  for (const path of ["/__factory/projects", "/__factory/projects/dismiss"]) {
    for (const repo of bad) {
      const answer = await world.post(path, { repo });
      assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_repo" }], `${repo}`);
    }
    const none = await world.post(path, {});
    assert.deepEqual([none.status, none.json], [400, { error: "invalid_repo" }]);
  }
  assert.deepEqual(readdirSync(world.projectsDir), []);
  assert.deepEqual(readdirSync(world.home).sort(), [".stub", ".t3", "projects"]);
  assert.deepEqual(actions(world), []);
  assert.deepEqual((await world.state()).projects, []);
});

test("bad input for the Claude code route", async (t) => {
  const world = await startWorld(t);
  const post = (body) => world.post("/__factory/accounts/claude/code", body);
  for (const body of [{}, { code: "a#b" }, { id: 7, code: "a#b" }, { id: null, code: "a#b" }]) {
    const answer = await post(body);
    assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_request" }]);
  }
  for (const code of [
    undefined,
    7,
    "",
    "no-hash",
    "#x",
    "x#",
    "a b#c",
    "a#b\n",
    "a".repeat(1025),
  ]) {
    const answer = await post({ id: "x", code });
    assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_code" }], `${code}`);
  }
  // A well shaped code, but no sign-in is waiting.
  const none = await post({ id: "x", code: "a#b" });
  assert.deepEqual([none.status, none.json], [409, { error: "no_sign_in" }]);
  assert.deepEqual(actions(world), []);
});

test("state: its shape on a fresh server", async (t) => {
  const world = await startWorld(t);
  const answer = await world.get("/__factory/state");
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.json, {
    environmentId: ENVIRONMENT_ID,
    accounts: { github: SIGNED_OUT, claude: SIGNED_OUT, codex: SIGNED_OUT },
    projects: [],
    projectsError: null,
  });
  assert.deepEqual(Object.keys(answer.json.accounts), ["github", "claude", "codex"]);
});

test("tools get a clean environment, and are never run through a shell", async (t) => {
  const world = await startWorld(t);
  await world.state();
  await world.post("/__factory/accounts/github/login");
  await world.post("/__factory/accounts/github/cancel");
  await world.post("/__factory/projects", { repo: "octocat/ok" });
  await world.until(async () => (await world.state()).projects[0]?.status === "ready", "ready");
  const calls = world.calls();
  assert.equal(calls.length > 8, true);
  for (const call of calls) {
    const { HOME, GIT_TERMINAL_PROMPT, NO_COLOR, TERM, PATH, ...rest } = call.env;
    assert.deepEqual([HOME, GIT_TERMINAL_PROMPT, NO_COLOR, TERM], [world.home, "0", "1", "dumb"]);
    assert.equal(PATH, process.env.PATH);
    // Only T3's own tool gets more: its home and the telemetry switches from the unit.
    assert.deepEqual(
      rest,
      call.tool === "t3"
        ? { T3CODE_HOME: world.t3Home, T3CODE_TELEMETRY_ENABLED: "false", DO_NOT_TRACK: "1" }
        : {},
      call.tool,
    );
  }
});
