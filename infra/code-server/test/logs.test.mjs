// The log is the journal, which more people can read than the server's secrets. This test goes
// through everything the helper does, then checks that every log line is one of a few fixed
// lines, and that no code, link, token or tool output is in the log, in the state file, or in an
// answer that should not have it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { SECRET, startWorld } from "./harness.mjs";
import {
  CLAUDE_GOOD_CODE,
  CLAUDE_LINK,
  CODEX_CODE,
  GH_TOKEN,
  GIT_PASSWORD,
  GIT_TOKEN,
  GITHUB_CODE,
  PAIRING_TOKEN,
  T3_ERROR_TEXT,
  T3_SESSION_PREFIX,
} from "./stubs/secrets.mjs";

const KIND = "(github|claude|codex)";
const REPO = "[A-Za-z0-9-]+/[A-Za-z0-9._-]+";
const JOB_ERROR = "(not_found_or_private|disk_full|network|stopped|t3|failed)";

// Every line the helper may log. The only request text in them is a repo's name, which has
// passed the repo check, and the pairing label, which Factory writes.
const FIXED = [
  /^factory helper on http:\/\/127\.0\.0\.1:\d+$/,
  new RegExp(`^${KIND} sign-in started$`),
  new RegExp(`^${KIND} sign-in ended: (signed_in|cancelled|expired|bad_code|stopped)$`),
  new RegExp(
    `^${KIND} sign-in ended: failed \\((no link in time|exit (-?\\d+|SIG[A-Z0-9]+)(, HTTP \\d{3})?)\\)$`,
  ),
  new RegExp(`^${KIND} sign-out: (signed_out|logout_failed)$`),
  new RegExp(`^project ${REPO}: (started|ready|error ${JOB_ERROR})$`),
  /^pair: issued a pairing token \(Factory \(@[a-z0-9-]+\)\)$/,
  /^pair: T3 gave no pairing token$/,
  /^state file: could not be (written|read, starting empty)$/,
];

test("no secret in any log line, in the state file or in an answer", async (t) => {
  const world = await startWorld(t, { limits: { addRetries: 1 } });
  const answers = [];
  const call = async (method, path, more) => {
    const answer = await world.call(method, path, more);
    answers.push({ path, text: answer.text });
    return answer;
  };
  const post = (path, body = {}) => call("POST", path, { body });
  const state = async () => (await call("GET", "/__factory/state")).json;
  const untilAccount = (kind, status) =>
    world.until(async () => (await state()).accounts[kind].status === status, `${kind} ${status}`);
  const untilProject = (repo, status) =>
    world.until(
      async () => (await state()).projects.find((one) => one.repo === repo)?.status === status,
      `${repo} ${status}`,
    );
  const ids = [];

  // Requests that are refused, with secrets in the places a log line could pick them up.
  await call("GET", "/__factory/state", { secret: "a-wrong-secret-51c2" });
  await call("GET", `/__factory/${SECRET}`);
  await call("GET", `/__factory/state?secret=${SECRET}`);
  await post("/__factory/projects", `{"repo": "${GIT_TOKEN}`);
  await post("/__factory/projects", { repo: `octocat/${GIT_TOKEN}?` });
  await post("/__factory/accounts/claude/code", { id: "no-such-id-88f1", code: "stray#code-88f1" });

  // Pairing, working and failing. T3 prints its errors on stdout.
  assert.equal((await post("/__factory/pair", { label: "Factory (@toan)" })).status, 200);
  world.setT3({ pairingFails: true });
  assert.equal((await post("/__factory/pair", { label: "Factory (@toan)" })).status, 500);
  world.setT3({ pairingFails: false });

  // GitHub: gh gives up once, then a sign-in to its end. Then GitHub's API stops answering, so the
  // helper runs "gh auth token", which prints the token.
  world.setScenario({ gh: { exitEarly: 1 } });
  const github = await post("/__factory/accounts/github/login");
  assert.equal(github.json.account.signIn.code, GITHUB_CODE);
  ids.push(github.json.account.signIn.id);
  world.touch("finish-gh");
  await untilAccount("github", "signed_in");
  world.setScenario({ gh: { apiDown: true, repoCount: 3 } });
  assert.equal((await state()).accounts.github.login, "octocat");
  assert.equal(
    world.calls("gh").some((one) => one.args.join(" ") === "auth token --hostname github.com"),
    true,
  );
  assert.equal((await call("GET", "/__factory/github/repos")).json.repos.length, 3);

  // Codex: a sign-in, cancelled. Then one that the helper's restart stops (below).
  const codex = await post("/__factory/accounts/codex/login");
  assert.equal(codex.json.account.signIn.code, CODEX_CODE);
  ids.push(codex.json.account.signIn.id);
  await post("/__factory/accounts/codex/cancel");

  // Claude: a badly shaped code, a wrong code, then the right one.
  const first = await post("/__factory/accounts/claude/login");
  assert.equal(first.json.account.signIn.url, CLAUDE_LINK);
  ids.push(first.json.account.signIn.id);
  const firstId = first.json.account.signIn.id;
  await post("/__factory/accounts/claude/code", { id: firstId, code: "shapeless-code-71d" });
  const wrong = await post("/__factory/accounts/claude/code", {
    id: firstId,
    code: "wrong#code-52e",
  });
  assert.equal(wrong.json.account.problem, "bad_code");
  const second = await post("/__factory/accounts/claude/login");
  ids.push(second.json.account.signIn.id);
  const right = await post("/__factory/accounts/claude/code", {
    id: second.json.account.signIn.id,
    code: CLAUDE_GOOD_CODE,
  });
  assert.equal(right.json.account.status, "signed_in");

  // Projects: one that works, every error (git's last line holds a password and a token), one
  // that T3 never lists (its tool prints an error), and a dismiss.
  for (const name of ["fine-repo", "missing-repo", "nohost-repo", "full-repo", "odd-repo"]) {
    await post("/__factory/projects", { repo: `octocat/${name}` });
    await untilProject(`octocat/${name}`, name === "fine-repo" ? "ready" : "error");
  }
  world.setT3({ addFails: 9 });
  await post("/__factory/projects", { repo: "octocat/unlisted-repo" });
  await untilProject("octocat/unlisted-repo", "error");
  world.setT3({ addFails: 0 });
  await post("/__factory/projects/dismiss", { repo: "octocat/missing-repo" });

  // Sign-outs: one that works, one where the tool stays signed in.
  await post("/__factory/accounts/github/logout");
  world.setScenario({ claude: { logoutKeeps: true } });
  assert.equal(
    (await post("/__factory/accounts/claude/logout")).json.account.problem,
    "logout_failed",
  );

  // A sign-in that expires... none here: accounts.test.mjs has it. A restart with a sign-in and
  // a clone waiting: the next helper names both as stopped.
  const waiting = await post("/__factory/accounts/codex/login");
  ids.push(waiting.json.account.signIn.id);
  await post("/__factory/projects", { repo: "octocat/slow-repo" });
  await world.stopHelper();
  await world.startHelper();
  const after = await state();
  assert.equal(after.accounts.codex.problem, "stopped");
  assert.equal(after.projects.find((one) => one.repo === "octocat/slow-repo").error, "stopped");

  const lines = world.logs();
  for (const line of lines) {
    assert.equal(
      FIXED.some((fixed) => fixed.test(line)),
      true,
      `not a fixed line: ${line}`,
    );
  }
  // The run went through all of it.
  for (const line of [
    "pair: issued a pairing token (Factory (@toan))",
    "pair: T3 gave no pairing token",
    "github sign-in started",
    "github sign-in ended: failed (exit 1, HTTP 503)",
    "github sign-in ended: signed_in",
    "codex sign-in ended: cancelled",
    "claude sign-in ended: bad_code",
    "claude sign-in ended: signed_in",
    "github sign-out: signed_out",
    "claude sign-out: logout_failed",
    "codex sign-in ended: stopped",
    "project octocat/fine-repo: started",
    "project octocat/fine-repo: ready",
    "project octocat/missing-repo: error not_found_or_private",
    "project octocat/nohost-repo: error network",
    "project octocat/full-repo: error disk_full",
    "project octocat/odd-repo: error failed",
    "project octocat/unlisted-repo: error t3",
    "project octocat/slow-repo: error stopped",
  ]) {
    assert.equal(lines.includes(line), true, `missing: ${line}`);
  }

  const secrets = {
    "the helper's secret": SECRET,
    "a wrong secret": "a-wrong-secret-51c2",
    "GitHub's code": GITHUB_CODE,
    "Codex's code": CODEX_CODE,
    "Claude's link": CLAUDE_LINK,
    "the start of a link": "https://",
    "a pasted code": "#",
    "a pasted code without #": "shapeless-code-71d",
    "the right pasted code": CLAUDE_GOOD_CODE.split("#")[0],
    "gh's token": GH_TOKEN,
    "a token in git's output": GIT_TOKEN,
    "a password in git's output": GIT_PASSWORD,
    "the pairing token": PAIRING_TOKEN,
    "T3's session token": T3_SESSION_PREFIX,
    "T3's error output": T3_ERROR_TEXT,
    "a command line": " --",
    "git's output": "fatal",
    "the sign-in id of a request": "no-such-id-88f1",
  };
  for (const id of ids) secrets[`a sign-in's id (${ids.indexOf(id)})`] = id;
  const log = lines.join("\n");
  for (const [what, secret] of Object.entries(secrets)) {
    assert.equal(log.includes(secret), false, `the log holds ${what}`);
  }

  // The state file: clone jobs, the last GitHub login, the name and email git got from it, and the
  // kinds that wait. Nothing else.
  const file = readFileSync(world.stateFile, "utf8");
  assert.deepEqual(Object.keys(JSON.parse(file)), ["v", "githubLogin", "git", "signIns", "jobs"]);
  for (const [what, secret] of Object.entries(secrets)) {
    if (["a command line", "git's output", "the start of a link"].includes(what)) continue;
    assert.equal(file.includes(secret), false, `the state file holds ${what}`);
  }
  assert.equal(file.includes("https://***@example.com"), true, "git's last line, masked");

  // Answers: a token never leaves the server, but the pairing token in the pairing answer. The
  // link and the codes go to Factory, in the account that is signing in.
  for (const { path, text } of answers) {
    for (const what of [
      "the helper's secret",
      "gh's token",
      "a token in git's output",
      "a password in git's output",
      "T3's session token",
      "T3's error output",
    ]) {
      assert.equal(text.includes(secrets[what]), false, `${path} answers with ${what}`);
    }
    if (path !== "/__factory/pair") assert.equal(text.includes(PAIRING_TOKEN), false, path);
  }
});
