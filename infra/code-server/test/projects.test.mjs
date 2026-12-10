// Projects and clone jobs, against a stub git and a stand-in for T3 Code. Each test runs the
// real helper.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { startWorld } from "./harness.mjs";
import { GIT_PASSWORD, GIT_TOKEN, T3_SESSION_PREFIX } from "./stubs/secrets.mjs";

const add = (world, repo) => world.post("/__factory/projects", { repo });
const dismiss = (world, repo) => world.post("/__factory/projects/dismiss", { repo });
const project = async (world, repo) =>
  (await world.state()).projects.find((one) => one.repo === repo);
const untilStatus = (world, repo, status) =>
  world.until(async () => (await project(world, repo))?.status === status, `${repo} ${status}`);
// State says "ready" once T3 lists the project, a moment before the helper is done with its job.
// The log line comes after that.
async function untilReady(world, repo) {
  const line = `project ${repo}: ready`;
  await world.until(() => world.logs().includes(line), `"${line}"`);
  assert.equal((await project(world, repo)).status, "ready");
}
const jobsOnDisk = (world) =>
  existsSync(world.stateFile) ? JSON.parse(readFileSync(world.stateFile, "utf8")).jobs : [];
const tmpFolders = (world) => {
  const tmp = join(world.projectsDir, ".tmp");
  return existsSync(tmp) ? readdirSync(tmp) : [];
};
const clones = (world) => world.calls("git").filter((call) => call.args[0] === "clone");
const adds = (world) => world.calls("t3").filter((call) => call.args[0] === "project");

function ready(world, owner, name, more = {}) {
  return {
    path: join(world.projectsDir, owner, name),
    name,
    repo: `${owner}/${name}`,
    status: "ready",
    error: null,
    detail: null,
    managed: true,
    ...more,
  };
}

test("state lists T3's projects: no archived, deleted or T3-home entries", async (t) => {
  const world = await startWorld(t);
  const inProjects = (owner, name) => join(world.projectsDir, owner, name);
  for (const folder of [
    inProjects("octocat", "Hello-World"),
    inProjects("acme", "tool"),
    join(world.home, "elsewhere"),
  ]) {
    mkdirSync(folder, { recursive: true });
  }
  mkdirSync(join(world.t3Home, "scratch", "chat-1"), { recursive: true });
  world.setT3({
    projects: [
      world.t3Project(inProjects("octocat", "Hello-World")),
      world.t3Project(inProjects("octocat", "archived"), {
        archivedAt: "2026-12-10T08:00:00.000Z",
      }),
      world.t3Project(inProjects("octocat", "deleted"), { deletedAt: "2026-12-10T08:00:00.000Z" }),
      // T3's own "no project" area.
      world.t3Project(join(world.t3Home, "scratch", "chat-1"), { repositoryIdentity: null }),
      // Added in T3 itself, outside the projects folder, from another git host.
      world.t3Project(join(world.home, "elsewhere"), {
        title: "Somewhere else",
        repositoryIdentity: { provider: "gitlab", owner: "a", name: "b" },
      }),
      // Put in the projects folder by hand. Its place is not a GitHub repo's: T3 knows better.
      world.t3Project(inProjects("acme", "tool"), {
        repositoryIdentity: { provider: "gitlab", owner: "acme", name: "tool" },
      }),
      // Its folder was removed by hand.
      world.t3Project(inProjects("octocat", "gone")),
    ],
  });
  const state = await world.state();
  assert.equal(state.projectsError, null);
  assert.deepEqual(state.projects, [
    ready(world, "octocat", "Hello-World"),
    {
      path: join(world.home, "elsewhere"),
      name: "Somewhere else",
      repo: null,
      status: "ready",
      error: null,
      detail: null,
      managed: false,
    },
    ready(world, "acme", "tool", { repo: null }),
    ready(world, "octocat", "gone", {
      status: "error",
      error: "failed",
      detail: "The folder is missing on the server.",
    }),
  ]);
});

test("a repo T3 already has is ready at once, with no clone", async (t) => {
  const world = await startWorld(t);
  const path = join(world.projectsDir, "octocat", "Hello-World");
  mkdirSync(path, { recursive: true });
  world.setT3({ projects: [world.t3Project(path)] });
  const added = await add(world, "octocat/Hello-World");
  assert.deepEqual(
    [added.status, added.json],
    [200, { project: ready(world, "octocat", "Hello-World") }],
  );
  // GitHub ignores letter case, and so does the helper: no second folder.
  const other = await add(world, "OctoCat/hello-world.git");
  assert.deepEqual(other.json, { project: ready(world, "octocat", "Hello-World") });
  assert.deepEqual(clones(world), []);
  assert.deepEqual(adds(world), []);
  assert.deepEqual(readdirSync(join(world.projectsDir, "octocat")), ["Hello-World"]);
});

test("a folder that is on disk but not in T3 skips the clone and is added to T3", async (t) => {
  const world = await startWorld(t);
  const path = join(world.projectsDir, "octocat", "git-consortium");
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "mine.txt"), "kept");
  const added = await add(world, "octocat/git-consortium");
  assert.equal(added.status, 200);
  assert.equal(added.json.project.path, path);
  await untilReady(world, "octocat/git-consortium");
  assert.deepEqual(clones(world), []);
  assert.deepEqual(
    adds(world).map((call) => call.args),
    [["project", "add", path]],
  );
  assert.equal(readFileSync(join(path, "mine.txt"), "utf8"), "kept");
  assert.deepEqual(jobsOnDisk(world), []);
  assert.deepEqual((await world.state()).projects, [ready(world, "octocat", "git-consortium")]);
});

test("a new repo is cloned, moved into place and added to T3", async (t) => {
  const world = await startWorld(t);
  const added = await add(world, "octocat/slow-repo");
  const path = join(world.projectsDir, "octocat", "slow-repo");
  const cloning = {
    path,
    name: "slow-repo",
    repo: "octocat/slow-repo",
    status: "cloning",
    error: null,
    detail: null,
    managed: true,
  };
  assert.deepEqual([added.status, added.json], [200, { project: cloning }]);
  // While it clones: listed as cloning, written to the state file, and no folder yet.
  assert.deepEqual((await world.state()).projects, [cloning]);
  assert.deepEqual(jobsOnDisk(world), [
    { repo: "octocat/slow-repo", path, status: "cloning", error: null, detail: null },
  ]);
  // The stub notes its call before it makes its folder, so wait for the folder.
  await world.until(() => tmpFolders(world).length === 1, "the clone's folder");
  const [clone] = clones(world);
  const [tmp] = tmpFolders(world);
  assert.match(tmp, /^[0-9a-f]{32}$/);
  assert.deepEqual(clone.args, [
    "clone",
    "--progress",
    "--",
    "https://github.com/octocat/slow-repo.git",
    join(world.projectsDir, ".tmp", tmp),
  ]);
  assert.equal(existsSync(path), false);
  // A second request for it starts no second clone.
  assert.deepEqual((await add(world, "octocat/slow-repo")).json, { project: cloning });
  assert.deepEqual((await add(world, "Octocat/Slow-Repo")).json, { project: cloning });
  // Dismiss is for failed jobs only.
  assert.deepEqual((await dismiss(world, "octocat/slow-repo")).json, {});
  assert.equal((await project(world, "octocat/slow-repo")).status, "cloning");

  world.touch("release-slow-repo");
  await untilReady(world, "octocat/slow-repo");
  assert.deepEqual((await world.state()).projects, [ready(world, "octocat", "slow-repo")]);
  assert.equal(existsSync(join(path, ".git")), true);
  assert.deepEqual(tmpFolders(world), []);
  assert.deepEqual(jobsOnDisk(world), []);
  assert.equal(clones(world).length, 1);
  // No --title: T3 names the project after its folder.
  assert.deepEqual(
    adds(world).map((call) => call.args),
    [["project", "add", path]],
  );
  assert.deepEqual(
    world.logs().filter((line) => line.startsWith("project")),
    ["project octocat/slow-repo: started", "project octocat/slow-repo: ready"],
  );
});

test("every clone error, and dismiss", async (t) => {
  const world = await startWorld(t);
  const failed = (name, error, detail = null) => ({
    path: join(world.projectsDir, "octocat", name),
    name,
    repo: `octocat/${name}`,
    status: "error",
    error,
    detail,
    managed: true,
  });
  for (const name of ["missing-repo", "nohost-repo", "full-repo", "odd-repo"]) {
    assert.equal((await add(world, `octocat/${name}`)).json.project.status, "cloning");
    await untilStatus(world, `octocat/${name}`, "error");
  }
  const state = await world.state();
  assert.deepEqual(state.projects, [
    failed("missing-repo", "not_found_or_private"),
    failed("nohost-repo", "network"),
    failed("full-repo", "disk_full"),
    failed("odd-repo", "failed", "fatal: the remote https://***@example.com/x hung up, token ***"),
  ]);
  assert.equal(JSON.stringify(state).includes(GIT_PASSWORD), false);
  assert.equal(JSON.stringify(state).includes(GIT_TOKEN), false);
  // Nothing is left on disk: no half folder, no temporary folder; T3 was never asked.
  assert.deepEqual(tmpFolders(world), []);
  assert.equal(existsSync(join(world.projectsDir, "octocat")), false);
  assert.deepEqual(adds(world), []);
  assert.deepEqual(
    jobsOnDisk(world).map((job) => [job.repo, job.status, job.error]),
    [
      ["octocat/missing-repo", "error", "not_found_or_private"],
      ["octocat/nohost-repo", "error", "network"],
      ["octocat/full-repo", "error", "disk_full"],
      ["octocat/odd-repo", "error", "failed"],
    ],
  );
  assert.equal(
    world.logs().includes("project octocat/missing-repo: error not_found_or_private"),
    true,
  );

  // Dismiss forgets one; in any letter case; and twice is fine.
  assert.deepEqual((await dismiss(world, "OCTOCAT/Missing-Repo")).json, {});
  assert.deepEqual((await dismiss(world, "octocat/missing-repo")).json, {});
  assert.deepEqual((await dismiss(world, "octocat/never-asked")).json, {});
  assert.deepEqual(
    (await world.state()).projects.map((one) => one.name),
    ["nohost-repo", "full-repo", "odd-repo"],
  );
  assert.equal(jobsOnDisk(world).length, 3);

  // Asking again tries again.
  assert.equal((await add(world, "octocat/nohost-repo")).json.project.status, "cloning");
  await untilStatus(world, "octocat/nohost-repo", "error");
  assert.equal(clones(world).length, 5);
});

test("T3 not listing the project: 'project add' is tried again, then the job fails with t3", async (t) => {
  const world = await startWorld(t, { limits: { addRetries: 2 }, t3: { ignoresAdds: true } });
  await add(world, "octocat/never-listed");
  await untilStatus(world, "octocat/never-listed", "error");
  const path = join(world.projectsDir, "octocat", "never-listed");
  assert.deepEqual(await project(world, "octocat/never-listed"), {
    path,
    name: "never-listed",
    repo: "octocat/never-listed",
    status: "error",
    error: "t3",
    detail: null,
    managed: true,
  });
  // Once, then twice more.
  assert.deepEqual(
    adds(world).map((call) => call.args),
    [
      ["project", "add", path],
      ["project", "add", path],
      ["project", "add", path],
    ],
  );
  // The clone itself is kept: asking again goes straight to "project add".
  assert.equal(existsSync(join(path, ".git")), true);
  world.setT3({ ignoresAdds: false });
  await add(world, "octocat/never-listed");
  await untilReady(world, "octocat/never-listed");
  assert.equal(clones(world).length, 1);
  assert.deepEqual(jobsOnDisk(world), []);
});

test("'project add' that fails at first is tried again until T3 lists the folder", async (t) => {
  const world = await startWorld(t, { t3: { addFails: 2 } });
  await add(world, "octocat/third-time");
  await untilReady(world, "octocat/third-time");
  assert.equal(adds(world).length, 3);
});

test("a failed job that T3 lists after all is forgotten", async (t) => {
  const world = await startWorld(t, { limits: { addRetries: 0 }, t3: { ignoresAdds: true } });
  await add(world, "octocat/late");
  await untilStatus(world, "octocat/late", "error");
  // T3 catches up on its own (or the person adds the folder in T3).
  world.setT3({ projects: [world.t3Project(join(world.projectsDir, "octocat", "late"))] });
  assert.deepEqual((await world.state()).projects, [ready(world, "octocat", "late")]);
  assert.deepEqual(jobsOnDisk(world), []);
});

test("an archived T3 project is added again, which unarchives it", async (t) => {
  const world = await startWorld(t);
  const path = join(world.projectsDir, "octocat", "shelved");
  mkdirSync(path, { recursive: true });
  world.setT3({ projects: [world.t3Project(path, { archivedAt: "2026-12-10T08:00:00.000Z" })] });
  assert.deepEqual((await world.state()).projects, []);
  await add(world, "octocat/shelved");
  await untilReady(world, "octocat/shelved");
  assert.deepEqual(clones(world), []);
  assert.equal(world.t3State().projects[0].archivedAt, null);
});

test("a T3 project whose folder is gone: a clone that fails keeps its reason", async (t) => {
  const world = await startWorld(t);
  const repo = "octocat/missing-lost";
  const path = join(world.projectsDir, "octocat", "missing-lost");
  // T3 names no repo for it: the folder's place does.
  world.setT3({ projects: [world.t3Project(path)] });
  const row = (error, detail = null) =>
    ready(world, "octocat", "missing-lost", { status: "error", error, detail });
  const missing = row("failed", "The folder is missing on the server.");
  assert.deepEqual((await world.state()).projects, [missing]);

  const tryAgain = async () => {
    assert.equal((await add(world, repo)).json.project.status, "cloning");
    await world.until(() => jobsOnDisk(world)[0]?.status === "error", "the clone's end");
  };
  await tryAgain();
  // Every look says why, not only the first one.
  assert.deepEqual((await world.state()).projects, [row("not_found_or_private")]);
  assert.deepEqual((await world.state()).projects, [row("not_found_or_private")]);
  assert.equal(jobsOnDisk(world).length, 1);
  await dismiss(world, repo);
  assert.deepEqual((await world.state()).projects, [missing]);

  // The failed clone is done with once the folder is there.
  await tryAgain();
  mkdirSync(path, { recursive: true });
  assert.deepEqual((await world.state()).projects, [ready(world, "octocat", "missing-lost")]);
  assert.deepEqual(jobsOnDisk(world), []);
});

test("a T3 project whose folder is gone is cloned again", async (t) => {
  const world = await startWorld(t);
  const path = join(world.projectsDir, "octocat", "slow-lost");
  world.setT3({ projects: [world.t3Project(path)] });
  assert.equal(
    (await project(world, "octocat/slow-lost")).detail,
    "The folder is missing on the server.",
  );
  const added = await add(world, "octocat/slow-lost");
  assert.equal(added.json.project.status, "cloning");
  // One row, not two: T3's project shows as cloning while its folder comes back.
  const during = await world.state();
  assert.deepEqual(
    during.projects.map((one) => [one.repo, one.status]),
    [["octocat/slow-lost", "cloning"]],
  );
  world.touch("release-slow-lost");
  await untilReady(world, "octocat/slow-lost");
  assert.equal(existsSync(join(path, ".git")), true);
  assert.deepEqual(adds(world), [], "T3 has the project already");
  assert.deepEqual(jobsOnDisk(world), []);
});

test("at most 3 clones at a time", async (t) => {
  const world = await startWorld(t);
  for (const name of ["slow-1", "slow-2", "slow-3"]) {
    assert.equal((await add(world, `octocat/${name}`)).json.project.status, "cloning");
  }
  const fourth = await add(world, "octocat/slow-4");
  assert.deepEqual([fourth.status, fourth.json], [429, { error: "busy" }]);
  // One that is cloning can still be asked for again.
  assert.equal((await add(world, "octocat/slow-2")).json.project.status, "cloning");
  world.touch("release-slow-1");
  await untilReady(world, "octocat/slow-1");
  assert.equal((await add(world, "octocat/slow-4")).json.project.status, "cloning");
  assert.equal((await world.state()).projects.length, 4);
});

test("at most 100 projects", async (t) => {
  const world = await startWorld(t);
  const projects = [];
  for (let n = 0; n < 99; n += 1) {
    projects.push(world.t3Project(join(world.projectsDir, "octocat", `repo-${n}`)));
  }
  world.setT3({ projects });
  assert.equal((await add(world, "octocat/missing-100th")).json.project.status, "cloning");
  await untilStatus(world, "octocat/missing-100th", "error");
  // 99 in T3 and one failed job: full.
  const over = await add(world, "octocat/one-too-many");
  assert.deepEqual([over.status, over.json], [409, { error: "too_many" }]);
  assert.equal((await world.state()).projects.length, 100);
  // Trying the failed one again takes no new place, and dismissing it frees one.
  assert.equal((await add(world, "octocat/missing-100th")).status, 200);
  await untilStatus(world, "octocat/missing-100th", "error");
  await dismiss(world, "octocat/missing-100th");
  assert.equal((await add(world, "octocat/one-too-many")).status, 200);
});

for (const signal of ["SIGTERM", "SIGKILL"]) {
  test(`a helper that ends (${signal}) during a clone: the job is "stopped", nothing is left`, async (t) => {
    const world = await startWorld(t);
    await add(world, "octocat/slow-big");
    await add(world, "octocat/missing-one");
    await untilStatus(world, "octocat/missing-one", "error");
    const path = join(world.projectsDir, "octocat", "slow-big");
    const halfAPack = (folder) =>
      existsSync(join(world.projectsDir, ".tmp", folder, "half-a-pack"));
    await world.until(() => tmpFolders(world).some(halfAPack), "half a clone");

    await world.stopHelper(signal);
    if (signal === "SIGTERM") assert.deepEqual(world.alive(), [], "git ends with the helper");
    // The job is still unfinished on disk: only the next helper knows it was stopped.
    assert.equal(
      jobsOnDisk(world).find((job) => job.repo === "octocat/slow-big").status,
      "cloning",
    );
    // Something that is not the helper's own stays in .tmp.
    mkdirSync(join(world.projectsDir, ".tmp", "not-ours"));

    await world.startHelper();
    const state = await world.state();
    assert.deepEqual(
      state.projects.map((one) => [one.repo, one.status, one.error]),
      [
        ["octocat/slow-big", "error", "stopped"],
        ["octocat/missing-one", "error", "not_found_or_private"],
      ],
    );
    assert.deepEqual(tmpFolders(world), ["not-ours"]);
    assert.equal(existsSync(path), false, "no half folder");
    assert.equal(world.logs().includes("project octocat/slow-big: error stopped"), true);
    assert.equal(jobsOnDisk(world).find((job) => job.repo === "octocat/slow-big").error, "stopped");

    // Asking again clones again.
    assert.equal((await add(world, "octocat/slow-big")).json.project.status, "cloning");
    world.touch("release-slow-big");
    await untilReady(world, "octocat/slow-big");
    assert.equal(existsSync(join(path, ".git")), true);
  });
}

test("a clone that is killed from outside is 'stopped' too", async (t) => {
  const world = await startWorld(t);
  await add(world, "octocat/slow-victim");
  await world.until(() => clones(world).length === 1, "the clone");
  process.kill(clones(world)[0].pid, "SIGKILL");
  await untilStatus(world, "octocat/slow-victim", "error");
  assert.equal((await project(world, "octocat/slow-victim")).error, "stopped");
  assert.deepEqual(tmpFolders(world), []);
});

test("a clone that takes too long is stopped", async (t) => {
  const world = await startWorld(t, { limits: { cloneMs: 300 } });
  await add(world, "octocat/slow-forever");
  await untilStatus(world, "octocat/slow-forever", "error");
  assert.deepEqual(
    [
      (await project(world, "octocat/slow-forever")).error,
      (await project(world, "octocat/slow-forever")).detail,
    ],
    ["failed", "The clone took longer than 30 minutes."],
  );
  assert.deepEqual(world.running(), []);
  assert.deepEqual(tmpFolders(world), []);
});

test("a clone whose git ended, but left a process behind, is stopped too", async (t) => {
  const world = await startWorld(t, { limits: { cloneMs: 2000 } });
  await add(world, "octocat/leftover-clone");
  await untilStatus(world, "octocat/leftover-clone", "error");
  assert.deepEqual(world.running(), []);
  assert.deepEqual(tmpFolders(world), []);
});

test("T3 not answering: state comes back within the limit, with the last good list", async (t) => {
  // The status answers stay fresh, so the time measured below is the wait for T3 alone.
  const world = await startWorld(t, { limits: { t3ReadMs: 1000, statusFreshMs: 30_000 } });
  const path = join(world.projectsDir, "octocat", "Hello-World");
  mkdirSync(path, { recursive: true });
  world.setT3({ projects: [world.t3Project(path)] });
  const good = await world.until(async () => {
    const state = await world.state();
    return state.projectsError === null && state;
  }, "T3's list");
  assert.deepEqual(
    [good.projects, good.projectsError],
    [[ready(world, "octocat", "Hello-World")], null],
  );

  for (const [mode, error] of [
    ["down", "starting"],
    ["starting", "starting"],
    ["hold", "starting"],
    ["broken", "unavailable"],
  ]) {
    world.t3Mode = mode;
    const started = Date.now();
    const state = await world.state();
    assert.equal(Date.now() - started < 5000, true, `${mode}: answered in time`);
    assert.deepEqual([state.projects, state.projectsError], [good.projects, error], mode);
    // The id comes from T3's file, so it is there while T3 is not.
    assert.equal(state.environmentId, good.environmentId);
  }
  world.t3Mode = "up";
  world.setT3({ projects: [] });
  const back = await world.state();
  assert.deepEqual([back.projects, back.projectsError], [[], null]);
});

test("T3 down at helper start: no list yet, then the list", async (t) => {
  const world = await startWorld(t, { start: false });
  const path = join(world.projectsDir, "octocat", "Hello-World");
  mkdirSync(path, { recursive: true });
  world.setT3({ projects: [world.t3Project(path)] });
  world.t3Mode = "down";
  await world.startHelper();
  const state = await world.state();
  assert.deepEqual([state.projects, state.projectsError], [[], "starting"]);
  world.t3Mode = "up";
  assert.deepEqual((await world.state()).projects, [ready(world, "octocat", "Hello-World")]);
});

test("T3's list is read with one token, and a new one only after a 401", async (t) => {
  const world = await startWorld(t);
  const issued = () => world.calls("t3").filter((call) => call.args[1] === "session");
  for (let n = 0; n < 5; n += 1) assert.equal((await world.state()).projectsError, null);
  assert.equal(issued().length, 1);
  assert.deepEqual(issued()[0].args, [
    "auth",
    "session",
    "issue",
    "--token-only",
    "--ttl",
    "12h",
    "--scope",
    "orchestration:read",
    "--label",
    "Factory helper",
  ]);
  // T3 forgets the token (it expired, or T3's data was reset).
  world.setT3({ tokens: [] });
  assert.equal((await world.state()).projectsError, null);
  assert.equal(issued().length, 2);
  await world.state();
  assert.equal(issued().length, 2);
  // The token is in memory only.
  assert.equal(existsSync(world.stateFile), false);
  const disk = readdirSync(world.home, { recursive: true })
    .filter((name) => !name.startsWith(".t3") && !name.startsWith(".stub"))
    .join("\n");
  assert.equal(disk, "projects");
  assert.equal(world.t3State().tokens[0].startsWith(T3_SESSION_PREFIX), true);
});

test("a new token for T3's list may take longer than T3's answer may", async (t) => {
  // T3's command-line tool takes a second or more to start on a code server.
  const world = await startWorld(t, { limits: { t3ReadMs: 1000 } });
  world.setT3({ tokens: [], tokenTakesMs: 1500 });
  assert.equal((await world.state()).projectsError, null);
});

test("T3 giving no token is 'unavailable'", async (t) => {
  const world = await startWorld(t, { t3: { tokenFails: true } });
  assert.equal((await world.state()).projectsError, "unavailable");
  world.setT3({ tokenFails: false });
  assert.equal((await world.state()).projectsError, null);
});

test("a state file that cannot be written: the answer is 500 and no clone starts", async (t) => {
  const world = await startWorld(t);
  // The folder's place is taken by a file.
  writeFileSync(join(world.home, ".factory"), "not a folder");
  const answer = await add(world, "octocat/slow-unsaved");
  assert.deepEqual([answer.status, answer.json], [500, { error: "failed" }]);
  assert.deepEqual(clones(world), []);
  assert.deepEqual((await world.state()).projects, []);
  assert.equal(world.logs().includes("state file: could not be written"), true);
  // The file can be written again. The refused clone must not be in it: a restart would show it.
  rmSync(join(world.home, ".factory"));
  await world.post("/__factory/accounts/codex/login");
  assert.equal(existsSync(world.stateFile), true);
  assert.deepEqual(jobsOnDisk(world), []);
});

test("a link in the projects folder cannot lead a clone elsewhere", async (t) => {
  const world = await startWorld(t);
  const outside = join(world.base, "outside");
  mkdirSync(outside);
  symlinkSync(outside, join(world.projectsDir, "evil"));
  const answer = await add(world, "evil/repo");
  assert.deepEqual([answer.status, answer.json], [400, { error: "invalid_repo" }]);
  assert.deepEqual(readdirSync(outside), []);
  assert.deepEqual(clones(world), []);
  rmSync(join(world.projectsDir, "evil"));
});

test("a state file that was tampered with cannot point a job at another folder", async (t) => {
  const world = await startWorld(t, { start: false });
  mkdirSync(join(world.home, ".factory"));
  writeFileSync(
    world.stateFile,
    JSON.stringify({
      v: 1,
      githubLogin: "octocat",
      signIns: [],
      jobs: [
        { repo: "a/b", path: "/etc", status: "error", error: "failed", detail: "x" },
        {
          repo: "octocat/kept",
          path: join(world.projectsDir, "octocat", "kept"),
          status: "cloning",
        },
      ],
    }),
  );
  await world.startHelper();
  assert.deepEqual(
    (await world.state()).projects.map((one) => [one.path, one.error]),
    [[join(world.projectsDir, "octocat", "kept"), "stopped"]],
  );
});
