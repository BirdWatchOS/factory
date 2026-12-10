// Sign-ins, against stub tools that print what the real ones print. Each test runs the real
// helper.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { startWorld } from "./harness.mjs";
import { CLAUDE_GOOD_CODE, CLAUDE_LINK, CODEX_CODE, GITHUB_CODE } from "./stubs/secrets.mjs";

const SIGNED_OUT = { status: "signed_out", login: null, signIn: null, problem: null };

// Two GitHub accounts, and what git gets for each.
const OCTOCAT = { login: "octocat", id: 583231, name: "The Octocat" };
const OCTOCAT_GIT = {
  "user.name": "The Octocat",
  "user.email": "583231+octocat@users.noreply.github.com",
};
const MONA = { login: "mona", id: 42, name: null };
const MONA_GIT = { "user.name": "mona", "user.email": "42+mona@users.noreply.github.com" };

const login = (world, kind) => world.post(`/__factory/accounts/${kind}/login`);
const cancel = (world, kind) => world.post(`/__factory/accounts/${kind}/cancel`);
const logout = (world, kind) => world.post(`/__factory/accounts/${kind}/logout`);
const account = async (world, kind) => (await world.state()).accounts[kind];
// Everything the helper ran, as "<tool> <arguments>".
const commands = (world) => world.calls().map((call) => `${call.tool} ${call.args.join(" ")}`);
// The sign-in tools that were started, as the stubs saw them.
const signIns = (world, tool) =>
  world.calls(tool).filter((call) => call.args.join(" ").includes("login -"));
const untilStatus = (world, kind, status) =>
  world.until(async () => (await account(world, kind)).status === status, `${kind} ${status}`);
const untilProblem = (world, kind, problem) =>
  world.until(async () => (await account(world, kind)).problem === problem, `${kind} ${problem}`);
const untilLogged = (world, line) => world.until(() => world.logs().includes(line), `"${line}"`);
const logged = (world, kind) => world.logs().filter((line) => line.startsWith(`${kind} `));
const waiting = (world) => JSON.parse(readFileSync(world.stateFile, "utf8")).signIns;

// Starts a sign-in, and makes sure that one is waiting.
async function start(world, kind) {
  const started = await login(world, kind);
  assert.equal(started.json.account?.status, "pending", `${kind}: ${started.text}`);
  return started;
}

// A whole GitHub sign-in, by the account the scenario names (octocat when it names none).
async function signInToGitHub(world) {
  await start(world, "github");
  world.touch("finish-gh");
  await untilStatus(world, "github", "signed_in");
  world.untouch("finish-gh");
}

test("github: a code and the fixed link, then signed in once the person finishes", async (t) => {
  const world = await startWorld(t);
  const before = Date.now();
  const started = await login(world, "github");
  assert.equal(started.status, 200);
  const { signIn } = started.json.account;
  assert.deepEqual(started.json.account, {
    status: "pending",
    login: null,
    signIn: {
      id: signIn.id,
      url: "https://github.com/login/device",
      code: GITHUB_CODE,
      needsCode: false,
      expiresAt: signIn.expiresAt,
    },
    problem: null,
  });
  assert.match(signIn.id, /^[0-9a-f]{32}$/);
  // 15 minutes.
  assert.equal(Math.abs(signIn.expiresAt - before - 15 * 60_000) < 5000, true);
  assert.deepEqual(signIns(world, "gh")[0].args, [
    "auth",
    "login",
    "--hostname",
    "github.com",
    "--git-protocol",
    "https",
    "--web",
    "--insecure-storage",
    "--scopes",
    "workflow",
  ]);

  // The state repeats it, and so does a second login: the waiting sign-in is never replaced.
  assert.deepEqual(await account(world, "github"), started.json.account);
  assert.deepEqual((await login(world, "github")).json.account, started.json.account);
  assert.equal(signIns(world, "gh").length, 1);
  assert.deepEqual(waiting(world), ["github"]);

  world.touch("finish-gh");
  await untilStatus(world, "github", "signed_in");
  assert.deepEqual(await account(world, "github"), {
    status: "signed_in",
    login: "octocat",
    signIn: null,
    problem: null,
  });
  // git now uses gh's token, and commits have a name and GitHub's private address.
  assert.equal(commands(world).includes("gh auth setup-git --hostname github.com"), true);
  assert.deepEqual(world.gitConfig(), OCTOCAT_GIT);
  const state = JSON.parse(readFileSync(world.stateFile, "utf8"));
  assert.deepEqual([state.githubLogin, state.signIns], ["octocat", []]);
  assert.deepEqual(
    world.logs().filter((line) => line.startsWith("github")),
    ["github sign-in started", "github sign-in ended: signed_in"],
  );
  assert.deepEqual(world.running(), []);

  // Signed in already: login starts nothing.
  assert.equal((await login(world, "github")).json.account.status, "signed_in");
  assert.equal(signIns(world, "gh").length, 1);
});

for (const [kind, tool] of [
  ["github", "gh"],
  ["codex", "codex"],
]) {
  test(`${kind}: a tool that signs in but does not end is stopped, and the account is signed in`, async (t) => {
    const world = await startWorld(t, {
      limits: { toolEndMs: 100 },
      scenario: { [tool]: { stays: true } },
    });
    assert.equal((await login(world, kind)).json.account.status, "pending");
    world.touch(`finish-${tool}`);
    // The status command is what says so: the tool itself is still running.
    await untilStatus(world, kind, "signed_in");
    assert.deepEqual(world.running(), []);
    assert.equal(world.logs().includes(`${kind} sign-in ended: signed_in`), true);
    if (kind === "github") assert.equal(world.gitConfig()["user.name"], "The Octocat");
  });
}

test("github: two logins at the same moment get one sign-in", async (t) => {
  const world = await startWorld(t);
  const [first, second, third] = await Promise.all([
    login(world, "github"),
    login(world, "github"),
    login(world, "github"),
  ]);
  assert.equal(first.json.account.status, "pending");
  assert.equal(second.json.account.signIn.id, first.json.account.signIn.id);
  assert.equal(third.json.account.signIn.id, first.json.account.signIn.id);
  assert.equal(signIns(world, "gh").length, 1);
});

test("github: git's name and email are left alone when they are set", async (t) => {
  const world = await startWorld(t, { scenario: { gh: { user: MONA } } });
  world.setGitConfig({ "user.name": "Mine" });
  await signInToGitHub(world);
  // The name stays; the email was not set, so it is. No name on GitHub: the login would be used.
  assert.deepEqual(world.gitConfig(), { ...MONA_GIT, "user.name": "Mine" });
  assert.equal((await account(world, "github")).login, "mona");
  // A sign-out takes back only what the helper set.
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.gitConfig(), { "user.name": "Mine" });
});

test("github: the next account gets its own name and email in git", async (t) => {
  const world = await startWorld(t);
  await signInToGitHub(world);
  assert.deepEqual(world.gitConfig(), OCTOCAT_GIT);
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.gitConfig(), {});
  world.setScenario({ gh: { user: MONA } });
  await signInToGitHub(world);
  assert.deepEqual(world.gitConfig(), MONA_GIT);
  // What the person changes since then is their own, for every account that follows.
  world.setGitConfig({ ...MONA_GIT, "user.email": "me@example.com" });
  await logout(world, "github");
  assert.deepEqual(world.gitConfig(), { "user.email": "me@example.com" });
  world.setScenario({});
  await signInToGitHub(world);
  assert.deepEqual(world.gitConfig(), { ...OCTOCAT_GIT, "user.email": "me@example.com" });
});

test("github: a sign-in that GitHub has ended counts as signed out, and a new one can start", async (t) => {
  const world = await startWorld(t, { limits: { toolEndMs: 100 } });
  // gh still holds the token: "gh auth token" gives it, and only GitHub knows that it is dead.
  world.setSignedIn({ gh: [{ ...OCTOCAT, refused: true }] });
  assert.deepEqual(await account(world, "github"), SIGNED_OUT);
  const repos = await world.get("/__factory/github/repos");
  assert.deepEqual([repos.status, repos.json], [409, { error: "github_signed_out" }]);
  // gh cannot sign out of it either. There is nothing left to sign out of, so that is no failure.
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });

  const started = await start(world, "github");
  // GitHub gives no answer for a moment. The dead token must not count as the end of the sign-in
  // that waits: the helper would then stop it (toolEndMs).
  world.setScenario({ gh: { apiDown: true } });
  assert.deepEqual(await account(world, "github"), started.json.account);
  await sleep(400);
  assert.deepEqual(await account(world, "github"), started.json.account);
  // The person finishes, still with no answer from GitHub: gh has a new token, so it worked.
  world.touch("finish-gh");
  await untilStatus(world, "github", "signed_in");
  world.setScenario({});
  assert.deepEqual(await account(world, "github"), {
    status: "signed_in",
    login: "octocat",
    signIn: null,
    problem: null,
  });
});

test("github: another account after GitHub ended the first one, with a restart in between", async (t) => {
  const world = await startWorld(t);
  await signInToGitHub(world);
  world.setSignedIn({ gh: [{ ...OCTOCAT, refused: true }] });
  await world.stopHelper();
  await world.startHelper();
  assert.deepEqual(await account(world, "github"), SIGNED_OUT);
  world.setScenario({ gh: { user: MONA } });
  await signInToGitHub(world);
  assert.equal((await account(world, "github")).login, "mona");
  assert.deepEqual(world.gitConfig(), MONA_GIT);
  // gh holds both now. Signing out ends the one that works.
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.signedIn("gh"), [{ ...OCTOCAT, refused: true }]);
  assert.deepEqual(world.gitConfig(), {});
});

test("github: a git that cannot be started does not keep the sign-in waiting", async (t) => {
  const world = await startWorld(t);
  // A link to itself. Node throws for it, where it emits "error" for a file that is not there.
  const git = join(world.base, "bin", "git.mjs");
  rmSync(git);
  symlinkSync(git, git);
  await signInToGitHub(world);
  assert.deepEqual(waiting(world), []);
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });
});

for (const [kind, tool] of [
  ["github", "gh"],
  ["codex", "codex"],
  ["claude", "claude"],
]) {
  // With the normal time limits, so only the cancel can end the sign-in.
  test(`${kind}: cancel stops the tool and leaves nothing behind`, async (t) => {
    const world = await startWorld(t);
    await start(world, kind);
    assert.deepEqual(world.running(), signIns(world, tool));
    const cancelled = await cancel(world, kind);
    assert.deepEqual([cancelled.status, cancelled.json], [200, { account: SIGNED_OUT }]);
    assert.deepEqual(world.running(), []);
    assert.deepEqual(await account(world, kind), SIGNED_OUT);
    assert.deepEqual(waiting(world), []);
    assert.equal(world.logs().includes(`${kind} sign-in ended: cancelled`), true);
    // Cancel with nothing waiting is fine too.
    assert.deepEqual((await cancel(world, kind)).json, { account: SIGNED_OUT });
    // The next login is a new sign-in.
    await start(world, kind);
    assert.equal(signIns(world, tool).length, 2);
  });
}

test("github: a sign-in expires, and the next login clears the problem", async (t) => {
  const world = await startWorld(t, { limits: { githubSignInMs: 300 } });
  const started = await start(world, "github");
  await untilStatus(world, "github", "signed_out");
  assert.deepEqual(await account(world, "github"), { ...SIGNED_OUT, problem: "expired" });
  assert.deepEqual(world.running(), [], "the tool was stopped");
  assert.equal(world.logs().includes("github sign-in ended: expired"), true);
  const again = await login(world, "github");
  assert.equal(again.json.account.problem, null);
  assert.notEqual(again.json.account.signIn.id, started.json.account.signIn.id);
});

test("github: cancel clears the problem of the last sign-in", async (t) => {
  const world = await startWorld(t, { limits: { githubSignInMs: 200 } });
  await start(world, "github");
  await untilProblem(world, "github", "expired");
  assert.deepEqual((await cancel(world, "github")).json, { account: SIGNED_OUT });
});

// GitHub's codes live 899 s and the helper waits 900 s, so the real gh always ends first.
for (const [when, limits, problem, logged] of [
  ["as its code runs out has expired", { githubSignInMs: 5000 }, "expired", "expired"],
  ["long before that has failed", {}, "failed", "failed (exit 1)"],
]) {
  test(`github: a sign-in whose tool ends by itself ${when}`, async (t) => {
    const world = await startWorld(t, { limits, scenario: { gh: { endsAfterMs: 500 } } });
    await start(world, "github");
    await untilStatus(world, "github", "signed_out");
    assert.deepEqual(await account(world, "github"), { ...SIGNED_OUT, problem });
    assert.equal(world.logs().includes(`github sign-in ended: ${logged}`), true);
    assert.equal(signIns(world, "gh").length, 1, "its code was shown: no second start");
  });
}

test("github: a tool that prints no code within the limit is stopped, and the answer is 500", async (t) => {
  const world = await startWorld(t, {
    limits: { linkWaitMs: 300 },
    scenario: { gh: { silent: true } },
  });
  const started = await login(world, "github");
  assert.deepEqual([started.status, started.json], [500, { error: "failed" }]);
  assert.deepEqual(await account(world, "github"), { ...SIGNED_OUT, problem: "failed" });
  assert.deepEqual(world.running(), []);
  // The helper logs each start itself, so this sees a start even when the stub never ran.
  assert.deepEqual(logged(world, "github"), [
    "github sign-in started",
    "github sign-in ended: failed (no link in time)",
  ]);
});

// gh and codex ask for their code once, and give up when that one request fails.
for (const [kind, tool, code, why] of [
  ["github", "gh", GITHUB_CODE, "exit 1, HTTP 503"],
  ["codex", "codex", CODEX_CODE, "exit 1"],
]) {
  test(`${kind}: a tool that gives up before its code is started once more`, async (t) => {
    const world = await startWorld(t, { scenario: { [tool]: { exitEarly: 1 } } });
    const started = await start(world, kind);
    assert.equal(started.json.account.signIn.code, code);
    assert.equal(signIns(world, tool).length, 2);
    assert.equal(world.running().length, 1);
    assert.deepEqual(
      world.logs().filter((line) => line.startsWith(kind)),
      [
        `${kind} sign-in started`,
        `${kind} sign-in ended: failed (${why})`,
        `${kind} sign-in started`,
      ],
    );
  });

  test(`${kind}: a tool that gives up twice is 500`, async (t) => {
    const world = await startWorld(t, { scenario: { [tool]: { exitEarly: true } } });
    const started = await login(world, kind);
    assert.deepEqual([started.status, started.json], [500, { error: "failed" }]);
    assert.deepEqual(await account(world, kind), { ...SIGNED_OUT, problem: "failed" });
    assert.equal(signIns(world, tool).length, 2);
    assert.deepEqual(world.running(), []);
  });
}

test("github: between the two starts no problem shows, and the second start waits", async (t) => {
  // Statuses stay fresh, so GET /state answers from memory, well inside the pause.
  const world = await startWorld(t, {
    limits: { startAgainMs: 1500, statusFreshMs: 60_000 },
    scenario: { gh: { exitEarly: 1 } },
  });
  const asked = Date.now();
  const started = login(world, "github");
  await untilLogged(world, "github sign-in ended: failed (exit 1, HTTP 503)");
  assert.deepEqual(await account(world, "github"), SIGNED_OUT);
  assert.equal((await started).json.account.status, "pending");
  assert.ok(Date.now() - asked >= 1500, "the second start came after the pause");
});

test("github: no second start when the wait would be over first", async (t) => {
  const world = await startWorld(t, {
    limits: { linkWaitMs: 5000, startAgainMs: 6000 },
    scenario: { gh: { exitEarly: 1 } },
  });
  assert.equal((await login(world, "github")).status, 500);
  assert.deepEqual(logged(world, "github"), [
    "github sign-in started",
    "github sign-in ended: failed (exit 1, HTTP 503)",
  ]);
});

test("github: a code of the wrong shape is never shown", async (t) => {
  const world = await startWorld(t, {
    limits: { linkWaitMs: 1500 },
    scenario: { gh: { code: "00DA-32BC-99" } },
  });
  assert.equal((await login(world, "github")).status, 500);
});

test("github: signed in while GitHub does not answer, with the last login it gave", async (t) => {
  const world = await startWorld(t);
  world.setSignedIn({ gh: true });
  assert.deepEqual(await account(world, "github"), {
    status: "signed_in",
    login: "octocat",
    signIn: null,
    problem: null,
  });
  // "gh api user" fails now, but "gh auth token" still exits 0.
  world.setScenario({ gh: { apiDown: true } });
  assert.equal((await account(world, "github")).login, "octocat");
  // A new helper has only the state file to go by.
  await world.stopHelper();
  await world.startHelper();
  assert.deepEqual(await account(world, "github"), {
    status: "signed_in",
    login: "octocat",
    signIn: null,
    problem: null,
  });
  assert.equal(existsSync(world.stateFile), true);
});

test("github: signed in with no login known is still signed in", async (t) => {
  const world = await startWorld(t, { scenario: { gh: { apiDown: true } } });
  world.setSignedIn({ gh: true });
  assert.deepEqual(await account(world, "github"), {
    status: "signed_in",
    login: null,
    signIn: null,
    problem: null,
  });
});

test("sign-out: works when signed out, and for all three kinds", async (t) => {
  const world = await startWorld(t);
  for (const kind of ["github", "claude", "codex"]) {
    const out = await world.post(`/__factory/accounts/${kind}/logout`);
    assert.deepEqual([out.status, out.json], [200, { account: SIGNED_OUT }], kind);
  }
  world.setSignedIn({ gh: true, codex: true, claude: true });
  assert.deepEqual(
    Object.values((await world.state()).accounts).map((one) => one.status),
    ["signed_in", "signed_in", "signed_in"],
  );
  for (const kind of ["github", "claude", "codex"]) {
    const out = await world.post(`/__factory/accounts/${kind}/logout`);
    assert.deepEqual([out.status, out.json], [200, { account: SIGNED_OUT }], kind);
    assert.equal(world.logs().includes(`${kind} sign-out: signed_out`), true);
  }
  const ran = world.calls().map((call) => `${call.tool} ${call.args.join(" ")}`);
  assert.equal(ran.includes("gh auth logout --hostname github.com"), true);
  assert.equal(ran.includes("codex logout"), true);
  assert.equal(ran.includes("claude auth logout"), true);
  assert.equal(
    ran.some((line) => line.includes("--no-revoke")),
    false,
  );
  // The GitHub login is forgotten with the sign-in.
  assert.equal(JSON.parse(readFileSync(world.stateFile, "utf8")).githubLogin, null);
});

test("sign-out: a tool that stays signed in is reported as logout_failed", async (t) => {
  const world = await startWorld(t, {
    scenario: {
      gh: { logoutKeeps: true },
      codex: { logoutKeeps: true },
      claude: { logoutKeeps: true },
    },
  });
  world.setSignedIn({ gh: true, codex: true, claude: true });
  for (const kind of ["github", "claude", "codex"]) {
    const out = await world.post(`/__factory/accounts/${kind}/logout`);
    assert.equal(out.status, 200);
    assert.deepEqual(
      [out.json.account.status, out.json.account.problem],
      ["signed_in", "logout_failed"],
      kind,
    );
    assert.equal(world.logs().includes(`${kind} sign-out: logout_failed`), true);
  }
  assert.equal((await account(world, "github")).login, "octocat");
});

test("sign-out: stops a sign-in that is waiting", async (t) => {
  const world = await startWorld(t);
  await start(world, "codex");
  assert.deepEqual((await logout(world, "codex")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.running(), []);
});

test("sign-out: every GitHub account that gh holds", async (t) => {
  // The person added the second one in a terminal. gh then signs out none of them without a name.
  const world = await startWorld(t);
  world.setSignedIn({ gh: [MONA, OCTOCAT] });
  assert.equal((await account(world, "github")).login, "mona");
  assert.deepEqual((await logout(world, "github")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.signedIn("gh"), []);
  assert.equal(world.logs().includes("github sign-out: signed_out"), true);
  // One that stays is named, and the sign-out has failed.
  world.setScenario({ gh: { logoutKeeps: "octocat" } });
  world.setSignedIn({ gh: [MONA, OCTOCAT] });
  assert.deepEqual((await logout(world, "github")).json, {
    account: { status: "signed_in", login: "octocat", signIn: null, problem: "logout_failed" },
  });
  assert.deepEqual(world.signedIn("gh"), [OCTOCAT]);
  assert.equal(
    commands(world).some((line) => line.includes("--no-revoke")),
    false,
  );
});

test("a status command that gives no answer in time changes nothing", async (t) => {
  const world = await startWorld(t, { limits: { statusMs: 2000 } });
  world.setSignedIn({ codex: true });
  await untilStatus(world, "codex", "signed_in");
  const signedIn = await account(world, "codex");
  world.setScenario({ codex: { statusHangs: true } });
  assert.deepEqual(await account(world, "codex"), signedIn);
  // Nobody can say that this sign-out worked, so it did not.
  assert.deepEqual((await logout(world, "codex")).json, {
    account: { ...signedIn, problem: "logout_failed" },
  });
});

test("a sign-in that worked is signed in, also when the first status command hangs", async (t) => {
  const world = await startWorld(t, { limits: { statusMs: 3000 } });
  await start(world, "codex");
  const checks = () => commands(world).filter((line) => line === "codex login status").length;
  const before = checks();
  world.setScenario({ codex: { statusHangs: true } });
  world.touch("finish-codex");
  // The stub has read what to do before it notes its call.
  await world.until(() => checks() > before, "the status command");
  world.setScenario({});
  await world.until(() => waiting(world).length === 0, "the end of the sign-in");
  assert.deepEqual(await account(world, "codex"), {
    status: "signed_in",
    login: null,
    signIn: null,
    problem: null,
  });
  assert.equal(world.logs().includes("codex sign-in ended: signed_in"), true);
});

test("codex: the exact link and a code, then signed in", async (t) => {
  const world = await startWorld(t);
  const started = await login(world, "codex");
  const { signIn } = started.json.account;
  assert.deepEqual(started.json.account, {
    status: "pending",
    login: null,
    signIn: {
      id: signIn.id,
      url: "https://auth.openai.com/codex/device",
      code: CODEX_CODE,
      needsCode: false,
      expiresAt: signIn.expiresAt,
    },
    problem: null,
  });
  assert.deepEqual(signIns(world, "codex")[0].args, ["login", "--device-auth"]);
  assert.equal((await login(world, "codex")).json.account.signIn.id, signIn.id);
  world.touch("finish-codex");
  await untilStatus(world, "codex", "signed_in");
  assert.deepEqual(await account(world, "codex"), {
    status: "signed_in",
    login: null,
    signIn: null,
    problem: null,
  });
  assert.deepEqual(world.running(), []);
});

for (const [kind, limits] of [
  ["codex", { codexSignInMs: 300 }],
  ["claude", { claudeSignInMs: 300 }],
]) {
  test(`${kind}: a sign-in expires`, async (t) => {
    const world = await startWorld(t, { limits });
    await start(world, kind);
    await untilProblem(world, kind, "expired");
    assert.deepEqual(await account(world, kind), { ...SIGNED_OUT, problem: "expired" });
    assert.deepEqual(world.running(), []);
  });
}

// The tool itself has ended, but a process it started still holds its output open. Nothing says
// yet how the sign-in ended, and the limit and Cancel must still work.
test("codex: a process that the tool left behind ends with the sign-in", async (t) => {
  const world = await startWorld(t, {
    limits: { codexSignInMs: 5000 },
    scenario: { codex: { leavesAProcess: true } },
  });
  const onlyTheLeftover = () =>
    world.until(
      () => world.running().length === 1 && world.running()[0].tool === "leftover",
      "the tool to end",
    );
  await start(world, "codex");
  await onlyTheLeftover();
  await untilProblem(world, "codex", "expired");
  assert.deepEqual(world.running(), []);

  await start(world, "codex");
  await onlyTheLeftover();
  assert.deepEqual((await cancel(world, "codex")).json, { account: SIGNED_OUT });
  assert.deepEqual(world.running(), []);
});

test("codex: a link that is not the known one", async (t) => {
  const world = await startWorld(t, {
    limits: { linkWaitMs: 1500 },
    scenario: { codex: { link: "https://auth.openai.com.evil.example/codex/device" } },
  });
  const forged = await login(world, "codex");
  assert.deepEqual([forged.status, forged.json], [500, { error: "failed" }]);
  assert.equal((await account(world, "codex")).problem, "failed");
  assert.deepEqual(world.running(), []);
});

test("claude: a link and no code; the pasted code signs in", async (t) => {
  const world = await startWorld(t, { scenario: { claude: { splitLink: true } } });
  const before = Date.now();
  const started = await login(world, "claude");
  const { signIn } = started.json.account;
  assert.deepEqual(started.json.account, {
    status: "pending",
    login: null,
    // The link came in two pieces: the helper waited for the whole line.
    signIn: {
      id: signIn.id,
      url: CLAUDE_LINK,
      code: null,
      needsCode: true,
      expiresAt: signIn.expiresAt,
    },
    problem: null,
  });
  // 10 minutes.
  assert.equal(Math.abs(signIn.expiresAt - before - 10 * 60_000) < 5000, true);
  assert.deepEqual(signIns(world, "claude")[0].args, ["auth", "login", "--claudeai"]);

  const post = (body) => world.post("/__factory/accounts/claude/code", body);
  // A badly shaped code never reaches the tool: the sign-in keeps waiting.
  const shapeless = await post({ id: signIn.id, code: "no-hash-in-here" });
  assert.deepEqual([shapeless.status, shapeless.json], [400, { error: "invalid_code" }]);
  const wrongId = await post({ id: "0".repeat(32), code: CLAUDE_GOOD_CODE });
  assert.deepEqual([wrongId.status, wrongId.json], [409, { error: "no_sign_in" }]);
  assert.deepEqual(await account(world, "claude"), started.json.account);

  const done = await post({ id: signIn.id, code: CLAUDE_GOOD_CODE });
  assert.deepEqual(
    [done.status, done.json],
    [
      200,
      {
        account: { status: "signed_in", login: "person@example.com", signIn: null, problem: null },
      },
    ],
  );
  assert.deepEqual(world.running(), []);
  assert.deepEqual(
    world.logs().filter((line) => line.startsWith("claude")),
    ["claude sign-in started", "claude sign-in ended: signed_in"],
  );
  // The sign-in is over: its id works no more.
  assert.equal((await post({ id: signIn.id, code: CLAUDE_GOOD_CODE })).status, 409);
});

test("claude: a well shaped wrong code ends the sign-in with bad_code", async (t) => {
  const world = await startWorld(t);
  const started = await login(world, "claude");
  const wrong = await world.post("/__factory/accounts/claude/code", {
    id: started.json.account.signIn.id,
    code: "wrong-code#state",
  });
  assert.deepEqual(
    [wrong.status, wrong.json],
    [200, { account: { ...SIGNED_OUT, problem: "bad_code" } }],
  );
  assert.deepEqual(await account(world, "claude"), { ...SIGNED_OUT, problem: "bad_code" });
  assert.equal(world.logs().includes("claude sign-in ended: bad_code"), true);
  // A new sign-in is needed, and it clears the problem.
  const again = await login(world, "claude");
  assert.equal(again.json.account.status, "pending");
  assert.notEqual(again.json.account.signIn.id, started.json.account.signIn.id);
});

test("claude: no email in the status means no login", async (t) => {
  const world = await startWorld(t, { scenario: { claude: { email: null } } });
  world.setSignedIn({ claude: true });
  assert.deepEqual(await account(world, "claude"), {
    status: "signed_in",
    login: null,
    signIn: null,
    problem: null,
  });
});

test("claude: success is the status command's word, even when the tool does not end", async (t) => {
  const world = await startWorld(t, {
    limits: { codeWaitMs: 1500 },
    scenario: { claude: { staysAfterSignIn: true } },
  });
  const started = await login(world, "claude");
  const done = await world.post("/__factory/accounts/claude/code", {
    id: started.json.account.signIn.id,
    code: CLAUDE_GOOD_CODE,
  });
  assert.equal(done.json.account.status, "signed_in");
  assert.deepEqual(world.running(), [], "the tool was stopped after the wait");
});

test("claude: a tool that never ends after a code is stopped, as bad_code", async (t) => {
  const world = await startWorld(t, {
    limits: { codeWaitMs: 300 },
    scenario: { claude: { ignoresCode: true } },
  });
  const started = await login(world, "claude");
  const done = await world.post("/__factory/accounts/claude/code", {
    id: started.json.account.signIn.id,
    code: "any-code#state",
  });
  assert.deepEqual(done.json, { account: { ...SIGNED_OUT, problem: "bad_code" } });
  assert.deepEqual(world.running(), []);
});

test("claude: cancel does not wait for the check of a pasted code", async (t) => {
  // That check may take 30 s (codeWaitMs), and this tool never ends it.
  const world = await startWorld(t, { scenario: { claude: { ignoresCode: true } } });
  const started = await start(world, "claude");
  const pasted = world.post("/__factory/accounts/claude/code", {
    id: started.json.account.signIn.id,
    code: "any-code#state",
  });
  await world.until(() => world.touched("claude-has-the-code"), "the tool to get the code");
  const asked = Date.now();
  assert.deepEqual((await cancel(world, "claude")).json, { account: SIGNED_OUT });
  assert.equal(Date.now() - asked < 15_000, true, "cancelled at once");
  // The person's code gets its answer too.
  assert.deepEqual((await pasted).json, { account: SIGNED_OUT });
  assert.equal(world.logs().includes("claude sign-in ended: cancelled"), true);
  assert.deepEqual(world.running(), []);
});

test("the three kinds wait side by side", async (t) => {
  const world = await startWorld(t);
  const [github, claude, codex] = await Promise.all([
    login(world, "github"),
    login(world, "claude"),
    login(world, "codex"),
  ]);
  const state = await world.state();
  assert.deepEqual(state.accounts, {
    github: github.json.account,
    claude: claude.json.account,
    codex: codex.json.account,
  });
  assert.equal(world.running().length, 3);
  world.touch("finish-codex");
  await untilStatus(world, "codex", "signed_in");
  assert.equal((await account(world, "github")).status, "pending");
  assert.equal((await account(world, "claude")).status, "pending");
});

for (const signal of ["SIGTERM", "SIGKILL"]) {
  test(`a helper that ends (${signal}) while sign-ins wait: the next one says "stopped"`, async (t) => {
    const world = await startWorld(t);
    await start(world, "github");
    await start(world, "claude");
    assert.equal(world.running().length, 2);
    await world.stopHelper(signal);
    if (signal === "SIGTERM") assert.deepEqual(world.alive(), [], "the tools end with the helper");
    await world.startHelper();
    const state = await world.state();
    assert.deepEqual(state.accounts, {
      github: { ...SIGNED_OUT, problem: "stopped" },
      claude: { ...SIGNED_OUT, problem: "stopped" },
      codex: SIGNED_OUT,
    });
    await untilLogged(world, "github sign-in ended: stopped");
    await world.until(() => waiting(world).length === 0, "both to be noted as ended");
    // The next login clears it.
    assert.equal((await login(world, "github")).json.account.problem, null);
    assert.deepEqual((await cancel(world, "claude")).json, { account: SIGNED_OUT });
  });

  test(`github: a helper that ends (${signal}) before git is set up: the next one does it`, async (t) => {
    const world = await startWorld(t, { scenario: { gh: { setupGitWaits: true } } });
    const setUps = () =>
      commands(world).filter((line) => line === "gh auth setup-git --hostname github.com").length;
    await start(world, "github");
    world.touch("finish-gh");
    await world.until(() => setUps() === 1, "git to be set up");
    await world.stopHelper(signal);
    assert.deepEqual(waiting(world), ["github"]);
    assert.deepEqual(world.gitConfig(), {});
    world.setScenario({});
    await world.startHelper();
    await untilLogged(world, "github sign-in ended: signed_in");
    assert.equal(setUps(), 2);
    assert.deepEqual(world.gitConfig(), OCTOCAT_GIT);
    assert.deepEqual(waiting(world), []);
    assert.deepEqual(await account(world, "github"), {
      status: "signed_in",
      login: "octocat",
      signIn: null,
      problem: null,
    });
  });
}

test("a status answer is kept for 30 s, and asked again after a sign-in ends", async (t) => {
  const world = await startWorld(t, { limits: { statusFreshMs: 30_000 } });
  const checks = () =>
    world.calls("codex").filter((call) => call.args.join(" ") === "login status");
  await world.state();
  await world.state();
  await world.state();
  assert.equal(checks().length, 1, "asked once, at helper start");
  // Signed in behind the helper's back: it does not look again yet.
  world.setSignedIn({ codex: true });
  assert.equal((await account(world, "codex")).status, "signed_out");
  // A login asks the tool first, and finds it signed in.
  assert.equal((await login(world, "codex")).json.account.status, "signed_in");
  assert.equal(signIns(world, "codex").length, 0);
  assert.equal(checks().length, 2);
  // Right after a sign-out the tool is asked again.
  await world.post("/__factory/accounts/codex/logout");
  assert.equal(checks().length, 3);
  assert.equal((await account(world, "codex")).status, "signed_out");
});

test("repos: 409 when GitHub is signed out", async (t) => {
  const world = await startWorld(t);
  const answer = await world.get("/__factory/github/repos");
  assert.deepEqual([answer.status, answer.json], [409, { error: "github_signed_out" }]);
});

test("repos: most recently pushed first, at most 300, and 'more' when there may be more", async (t) => {
  const world = await startWorld(t, { scenario: { gh: { repoCount: 2 } } });
  world.setSignedIn({ gh: true });
  const two = await world.get("/__factory/github/repos");
  assert.deepEqual(
    [two.status, two.json],
    [
      200,
      {
        repos: [
          {
            repo: "octocat/repo-0",
            private: false,
            description: null,
            pushedAt: "2026-12-28T10:00:00Z",
          },
          {
            repo: "octocat/repo-1",
            private: true,
            description: "Repo number 1",
            pushedAt: "2026-12-27T10:00:00Z",
          },
        ],
        more: false,
      },
    ],
  );
  const pages = world
    .calls("gh")
    .filter((call) => call.args[1]?.startsWith("user/repos"))
    .map((call) => call.args[1])
    .sort();
  assert.deepEqual(pages, [
    "user/repos?per_page=100&sort=pushed&page=1",
    "user/repos?per_page=100&sort=pushed&page=2",
    "user/repos?per_page=100&sort=pushed&page=3",
  ]);

  for (const [count, expected, more] of [
    [0, 0, false],
    [100, 100, false],
    [150, 150, false],
    [299, 299, false],
    [300, 300, true],
    [450, 300, true],
  ]) {
    world.setScenario({ gh: { repoCount: count } });
    const { json } = await world.get("/__factory/github/repos");
    assert.deepEqual([json.repos.length, json.more], [expected, more], `${count} repos`);
    assert.equal(
      json.repos.every((repo, n) => repo.repo === `octocat/repo-${n}`),
      true,
    );
  }
});

test("repos: GitHub not answering is 500; a sign-in that went away is 409", async (t) => {
  const world = await startWorld(t, { scenario: { gh: { repoCount: 5, reposDown: true } } });
  world.setSignedIn({ gh: true });
  const down = await world.get("/__factory/github/repos");
  assert.deepEqual([down.status, down.json], [500, { error: "failed" }]);
  // Signed out behind the helper's back, between its check and the list.
  const fresh = await startWorld(t, { limits: { statusFreshMs: 30_000 } });
  fresh.setSignedIn({ gh: true });
  await fresh.post("/__factory/accounts/github/login");
  fresh.setSignedIn({ gh: false });
  const gone = await fresh.get("/__factory/github/repos");
  assert.deepEqual([gone.status, gone.json], [409, { error: "github_signed_out" }]);
});
