import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { cleanState, openStore } from "./store.mjs";

const ROOT = "/home/factory/projects";

const NO_GIT = { "user.name": null, "user.email": null };

test("the state file holds jobs, the GitHub login, git's name and waiting sign-ins, and nothing else", () => {
  const state = cleanState(
    {
      v: 1,
      githubLogin: "octocat",
      git: { "user.name": "The Octocat", "user.email": 7, "core.sshCommand": "x" },
      signIns: ["codex", "github", "telnet"],
      token: "gho_x",
      jobs: [
        {
          repo: "octocat/Hello-World",
          path: `${ROOT}/octocat/Hello-World`,
          status: "cloning",
          code: "X",
        },
        {
          repo: "octocat/gone",
          path: `${ROOT}/octocat/gone`,
          status: "error",
          error: "not_found_or_private",
          detail: "left over",
        },
        {
          repo: "o/odd",
          path: `${ROOT}/O/Odd`,
          status: "error",
          error: "failed",
          detail: "d".repeat(400),
        },
        { repo: "o/new", path: `${ROOT}/o/new`, status: "error", error: "made-up" },
      ],
    },
    ROOT,
  );
  assert.deepEqual(state, {
    githubLogin: "octocat",
    git: { "user.name": "The Octocat", "user.email": null },
    signIns: ["github", "codex"],
    jobs: [
      {
        repo: "octocat/Hello-World",
        path: `${ROOT}/octocat/Hello-World`,
        status: "cloning",
        error: null,
        detail: null,
      },
      {
        repo: "octocat/gone",
        path: `${ROOT}/octocat/gone`,
        status: "error",
        error: "not_found_or_private",
        detail: null,
      },
      {
        repo: "o/odd",
        path: `${ROOT}/O/Odd`,
        status: "error",
        error: "failed",
        detail: "d".repeat(300),
      },
      { repo: "o/new", path: `${ROOT}/o/new`, status: "error", error: "failed", detail: null },
    ],
  });
});

test("a job whose folder is not its repo's folder is dropped", () => {
  const job = (repo, path) => ({ repo, path, status: "cloning" });
  const state = cleanState(
    {
      jobs: [
        job("a/b", "/etc/passwd"),
        job("a/b", `${ROOT}/a`),
        job("a/b", `${ROOT}/a/b/c`),
        job("a/b", `${ROOT}/a/other`),
        job("a/b", `${ROOT}/.tmp/b`),
        job("a/b", `${ROOT}/a/../a/b/../../../.ssh`),
        job("../x", `${ROOT}/../x`),
        job("a/b.git", `${ROOT}/a/b`),
        job("a/b", 7),
        null,
        "a/b",
        job("a/b", `${ROOT}/A/B`),
        job("A/B", `${ROOT}/a/b`),
      ],
    },
    ROOT,
  );
  assert.deepEqual(state.jobs, [
    { repo: "a/b", path: `${ROOT}/A/B`, status: "cloning", error: null, detail: null },
  ]);
});

test("a broken state file is an empty state", () => {
  const empty = { githubLogin: null, git: NO_GIT, signIns: [], jobs: [] };
  assert.deepEqual(cleanState(null, ROOT), empty);
  assert.deepEqual(cleanState("text", ROOT), empty);
  const odd = { githubLogin: "a b", git: "user.name", signIns: "github", jobs: {} };
  assert.deepEqual(cleanState(odd, ROOT), empty);
});

test("the file is written with mode 0600 in a folder with mode 0700, and read back", (t) => {
  const base = mkdtempSync(join(tmpdir(), "factory-store-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const config = { stateFile: join(base, ".factory", "state.json"), projectsDir: join(base, "p") };
  const lines = [];
  const store = openStore(config, (line) => lines.push(line));
  assert.deepEqual(store.jobs(), []);
  store.setGithubLogin("octocat");
  store.setGitValue("user.name", "The Octocat");
  store.setWaiting("claude", true);
  store.setWaiting("github", true);
  store.setWaiting("claude", false);
  const job = {
    repo: "a/b",
    path: join(base, "p", "a", "b"),
    status: "cloning",
    error: null,
    detail: null,
  };
  store.setJobs([job]);
  assert.equal(statSync(config.stateFile).mode & 0o777, 0o600);
  assert.equal(statSync(join(base, ".factory")).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(readFileSync(config.stateFile, "utf8")), {
    v: 1,
    githubLogin: "octocat",
    git: { ...NO_GIT, "user.name": "The Octocat" },
    signIns: ["github"],
    jobs: [job],
  });

  const again = openStore(config, (line) => lines.push(line));
  assert.equal(again.githubLogin(), "octocat");
  assert.equal(again.gitValue("user.name"), "The Octocat");
  assert.equal(again.gitValue("user.email"), null);
  assert.deepEqual(again.waitingSignIns(), ["github"]);
  assert.deepEqual(again.jobs(), [job]);
  assert.deepEqual(lines, []);

  writeFileSync(config.stateFile, "{ not json");
  const broken = openStore(config, (line) => lines.push(line));
  assert.deepEqual(broken.jobs(), []);
  assert.deepEqual(lines, ["state file: could not be read, starting empty"]);
});
