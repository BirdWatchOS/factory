// Projects on a code server: a GitHub repo, cloned into /home/factory/projects/<owner>/<repo>
// and added to T3 Code. T3's own list is the source of truth. The helper adds only its clone
// jobs that T3 does not list yet.
import { randomBytes } from "node:crypto";
import { mkdir, readdir, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";

import { HelperError } from "./errors.mjs";
import { cloneError } from "./git.mjs";
import { parseRepo } from "./input.mjs";
import { isInside, projectFolder, sameIgnoringCase } from "./paths.mjs";
import { closing, run } from "./run.mjs";

const MAX_CLONES = 3;
const MAX_PROJECTS = 100;
const TMP_NAME = /^[0-9a-f]{32}$/;
const FOLDER_MISSING = "The folder is missing on the server.";
const CLONE_TOO_LONG = "The clone took longer than 30 minutes.";
const FOLDER_NOT_PLACED = "The cloned folder could not be moved into place.";

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function createProjects(config, store, t3, log) {
  const { limits } = config;
  const root = config.projectsDir;
  const tmpRoot = join(root, ".tmp");
  const jobs = new Map(); // by repo in lower case: {repo, path, status, error, detail}
  let queue = Promise.resolve();

  const key = (repo) => repo.toLowerCase();
  const entries = (dir) => readdir(dir).catch(() => []);
  const isDir = (path) =>
    stat(path).then(
      (found) => found.isDirectory(),
      () => false,
    );

  // One add or dismiss at a time, so two requests for one repo never start two clones.
  function inTurn(step) {
    const result = queue.then(step);
    queue = result.catch(() => {});
    return result;
  }

  function save() {
    store.setJobs([...jobs.values()].map((job) => ({ ...job })));
  }

  function trySave() {
    try {
      save();
    } catch {
      log("state file: could not be written");
    }
  }

  // T3's list as people see it: no archived or deleted projects, and nothing under T3's own home
  // (its "no project" area).
  function visible(list) {
    return list.filter(
      (project) =>
        !project.archived &&
        !project.deleted &&
        project.path !== config.t3Home &&
        !isInside(config.t3Home, project.path),
    );
  }

  function jobView(job) {
    return {
      path: job.path,
      name: basename(job.path),
      repo: job.repo,
      status: job.status,
      error: job.error,
      detail: job.detail,
      managed: true,
    };
  }

  // The repo that add() puts in this folder: the owner/name of <projects>/<owner>/<name>. Null for
  // any other folder.
  function repoAt(path) {
    const repo = parseRepo(relative(root, path))?.repo ?? null;
    return repo !== null && join(root, repo) === path ? repo : null;
  }

  // T3 names no repo for a folder that is gone, for a minute or two after it is back, and for a
  // moment after T3 starts. The folder's place then says which repo it is.
  function t3View(project, folderExists) {
    const named = project.identified ? project.repo : repoAt(project.path);
    const view = (status, error, detail, repo = named) => ({
      path: project.path,
      name: project.title,
      repo,
      status,
      error,
      detail,
      managed: isInside(root, project.path),
    });
    if (folderExists) return view("ready", null, null);
    // The folder is gone. The job that clones it again shows as it is: cloning, or why it failed.
    const job = [...jobs.values()].find((other) => other.path === project.path);
    if (job !== undefined) return view(job.status, job.error, job.detail, job.repo);
    return view("error", "failed", FOLDER_MISSING);
  }

  // <projects>/<owner>/<name>, reusing a folder that differs only in letter case. The result
  // must be inside the projects folder: by its text, and by where the disk really puts it.
  async function folderFor(repo) {
    const owner = sameIgnoringCase(await entries(root), repo.owner) ?? repo.owner;
    const name = sameIgnoringCase(await entries(join(root, owner)), repo.name) ?? repo.name;
    const path = projectFolder(root, owner, name);
    if (path === null || !(await staysInside(path))) throw new HelperError(400, "invalid_repo");
    return path;
  }

  // A link inside the projects folder must not lead a clone to another place on the disk.
  async function staysInside(path) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot === null) return true; // no projects folder yet, so no links in it
    for (let at = path; isInside(root, at); at = dirname(at)) {
      const real = await realpath(at).catch(() => null);
      if (real !== null) return isInside(realRoot, real);
    }
    return true;
  }

  // Only the helper's own random folders in .tmp are ever deleted, never a path made from a
  // request.
  async function removeTmp(path) {
    if (dirname(path) !== tmpRoot || !TMP_NAME.test(basename(path))) return;
    await rm(path, { recursive: true, force: true }).catch(() => {});
  }

  // Into a random folder in .tmp first, then one rename (same disk): a clone that dies leaves no
  // half folder where a project should be. Resolves null, or {error, detail}.
  async function clone(repo, path) {
    const tmp = join(tmpRoot, randomBytes(16).toString("hex"));
    await mkdir(tmpRoot, { recursive: true });
    const address = `https://github.com/${repo.owner}/${repo.name}.git`;
    const cloned = await run(config.git, ["clone", "--progress", "--", address, tmp], {
      env: config.childEnv,
      cwd: config.home,
      timeoutMs: limits.cloneMs,
      graceMs: limits.killGraceMs,
      stdout: "ignore",
      maxBytes: 16384,
      tail: true,
    });
    if (cloned.code !== 0) {
      await removeTmp(tmp);
      if (cloned.timedOut) return { error: "failed", detail: CLONE_TOO_LONG };
      // Killed from outside, as when the helper's service stops.
      if (cloned.signal !== null) return { error: "stopped", detail: null };
      return cloneError(cloned.stderr);
    }
    try {
      await mkdir(dirname(path), { recursive: true });
      await rename(tmp, path);
    } catch {
      await removeTmp(tmp);
      // Someone put the folder there meanwhile: theirs is used.
      if (!(await isDir(path))) return { error: "failed", detail: FOLDER_NOT_PLACED };
    }
    return null;
  }

  async function isListed(path) {
    const read = await t3.projects();
    return read.ok && visible(read.projects).some((project) => project.path === path);
  }

  function fail(job, error, detail) {
    // The helper itself is ending: the job stays unfinished, and the next helper calls it stopped.
    if (closing()) return;
    job.status = "error";
    job.error = error;
    job.detail = detail;
    trySave();
    log(`project ${job.repo}: error ${error}`);
  }

  // The job, in the background: clone (unless the folder is there), then "project add" until T3
  // lists the folder. T3's list decides, never the command's text.
  async function work(job, repo) {
    try {
      if (!(await isDir(job.path))) {
        const failure = await clone(repo, job.path);
        if (failure !== null) return fail(job, failure.error, failure.detail);
      }
      for (let tries = 0; !(await isListed(job.path)); tries += 1) {
        if (tries > limits.addRetries) return fail(job, "t3", null);
        if (tries > 0) await sleep(limits.addRetryMs);
        await t3.addProject(job.path);
      }
      if (closing()) return;
      if (jobs.get(key(job.repo)) === job) jobs.delete(key(job.repo));
      trySave();
      log(`project ${job.repo}: ready`);
    } catch {
      fail(job, "failed", null);
    }
  }

  return {
    /**
     * At helper start: every job the last helper left unfinished was stopped, and what its clone
     * left in .tmp is deleted.
     */
    async start() {
      let stopped = false;
      for (const job of store.jobs()) {
        const unfinished = job.status === "cloning";
        jobs.set(
          key(job.repo),
          unfinished ? { ...job, status: "error", error: "stopped", detail: null } : { ...job },
        );
        if (!unfinished) continue;
        stopped = true;
        log(`project ${job.repo}: error stopped`);
      }
      if (stopped) trySave();
      for (const name of await entries(tmpRoot)) await removeTmp(join(tmpRoot, name));
    },

    /** The projects for GET /state: {projects, error}. */
    async list() {
      const read = await t3.projectsSoon();
      const listed = visible(read.ok ? read.projects : t3.lastGood());
      const paths = new Set(listed.map((project) => project.path));
      // The jobs as they are now, with T3's list: a job that ends during the wait below is in
      // neither, and its project would be missing from this answer.
      const open = [...jobs.values()].filter((job) => !paths.has(job.path)).map(jobView);
      const exists = await Promise.all(listed.map((project) => isDir(project.path)));
      if (read.ok) {
        // A failed job is done with once T3 lists its project and the folder is there.
        const there = new Set(listed.filter((_, index) => exists[index]).map((one) => one.path));
        let forgot = false;
        for (const [id, job] of jobs) {
          if (job.status !== "error" || !there.has(job.path)) continue;
          jobs.delete(id);
          forgot = true;
        }
        if (forgot) trySave();
      }
      const projects = [...listed.map((project, index) => t3View(project, exists[index])), ...open];
      return { projects: projects.slice(0, MAX_PROJECTS), error: read.ok ? null : read.error };
    },

    /**
     * Adds a repo as a project: "ready" when T3 has it already, else a job that clones it and
     * adds it to T3, as "cloning".
     */
    add(value) {
      const repo = parseRepo(value);
      if (repo === null) return Promise.reject(new HelperError(400, "invalid_repo"));
      return inTurn(async () => {
        const path = await folderFor(repo);
        const read = await t3.projectsSoon();
        const listed = visible(read.ok ? read.projects : t3.lastGood());
        const present = listed.find((project) => project.path === path);
        const existing = jobs.get(key(repo.repo));
        if (read.ok && present !== undefined && (await isDir(path))) {
          if (existing?.status === "error") {
            jobs.delete(key(repo.repo));
            trySave();
          }
          return t3View(present, true);
        }
        if (existing?.status === "cloning") return jobView(existing);
        const cloning = [...jobs.values()].filter((job) => job.status === "cloning").length;
        if (cloning >= MAX_CLONES) throw new HelperError(429, "busy");
        const paths = new Set(listed.map((project) => project.path));
        const waiting = [...jobs.values()].filter(
          (job) => job !== existing && !paths.has(job.path),
        ).length;
        if (present === undefined && listed.length + waiting >= MAX_PROJECTS) {
          throw new HelperError(409, "too_many");
        }
        const job = { repo: repo.repo, path, status: "cloning", error: null, detail: null };
        jobs.set(key(repo.repo), job);
        try {
          // On disk before the clone starts, so a restart knows what it stopped.
          save();
        } catch {
          if (existing === undefined) jobs.delete(key(repo.repo));
          else jobs.set(key(repo.repo), existing);
          // The store must forget the refused job too, or its next save writes it.
          trySave();
          throw new HelperError(500, "failed");
        }
        log(`project ${job.repo}: started`);
        work(job, repo);
        return jobView(job);
      });
    },

    /** Forgets a failed clone job. A job that is still cloning stays. */
    dismiss(value) {
      const repo = parseRepo(value);
      if (repo === null) return Promise.reject(new HelperError(400, "invalid_repo"));
      return inTurn(async () => {
        if (jobs.get(key(repo.repo))?.status === "error") {
          jobs.delete(key(repo.repo));
          trySave();
        }
        return {};
      });
    },
  };
}
