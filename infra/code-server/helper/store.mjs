// The helper's own notes: /home/factory/.factory/state.json (mode 0600, in a folder with mode
// 0700). It holds the clone jobs, the last GitHub login, the name and email it gave git, and which
// kinds had a sign-in waiting, so a restart can say what it stopped. Never a token, a code or a
// link.
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, sep } from "node:path";

import { parseRepo } from "./input.mjs";
import { isInside } from "./paths.mjs";

export const KINDS = ["github", "claude", "codex"];
export const JOB_ERRORS = [
  "not_found_or_private",
  "disk_full",
  "network",
  "stopped",
  "t3",
  "failed",
];
const MAX_JOBS = 100;
// The settings the helper gives git after a GitHub sign-in.
const GIT_KEYS = ["user.name", "user.email"];

// A job's folder must be the one its repo gives: <projects>/<owner>/<name>, in any letter case.
function jobPathFits(projectsDir, path, repo) {
  if (typeof path !== "string" || !isInside(projectsDir, path)) return false;
  const parts = relative(projectsDir, path).split(sep);
  return (
    parts.length === 2 &&
    parts[0].toLowerCase() === repo.owner.toLowerCase() &&
    parts[1].toLowerCase() === repo.name.toLowerCase()
  );
}

function cleanJob(raw, projectsDir) {
  const repo = parseRepo(raw?.repo);
  if (repo === null || repo.repo !== raw.repo || !jobPathFits(projectsDir, raw.path, repo)) {
    return null;
  }
  if (raw.status === "cloning") {
    return { repo: repo.repo, path: raw.path, status: "cloning", error: null, detail: null };
  }
  const error = JOB_ERRORS.includes(raw.error) ? raw.error : "failed";
  const detail = error === "failed" && typeof raw.detail === "string" ? raw.detail : null;
  return {
    repo: repo.repo,
    path: raw.path,
    status: "error",
    error,
    detail: detail === null ? null : detail.slice(0, 300),
  };
}

/**
 * What the state file may hold, whatever it holds: the user's coding agents can write the file
 * too, so every value is checked and anything odd is dropped.
 */
export function cleanState(raw, projectsDir) {
  const login = raw?.githubLogin;
  const jobs = [];
  for (const item of Array.isArray(raw?.jobs) ? raw.jobs.slice(0, MAX_JOBS) : []) {
    const job = cleanJob(item, projectsDir);
    if (
      job !== null &&
      !jobs.some((other) => other.repo.toLowerCase() === job.repo.toLowerCase())
    ) {
      jobs.push(job);
    }
  }
  return {
    githubLogin: typeof login === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(login) ? login : null,
    git: Object.fromEntries(
      GIT_KEYS.map((key) => [key, typeof raw?.git?.[key] === "string" ? raw.git[key] : null]),
    ),
    signIns: KINDS.filter((kind) => Array.isArray(raw?.signIns) && raw.signIns.includes(kind)),
    jobs,
  };
}

/** Opens the state file. A missing or broken file is an empty state. */
export function openStore({ stateFile, projectsDir }, log) {
  let state;
  try {
    state = cleanState(JSON.parse(readFileSync(stateFile, "utf8")), projectsDir);
  } catch (error) {
    if (error?.code !== "ENOENT") log("state file: could not be read, starting empty");
    state = cleanState(null, projectsDir);
  }

  // Written to a new file, then moved over the old one, so a crash never leaves half a file.
  function save() {
    const dir = dirname(stateFile);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const fresh = `${stateFile}.new`;
    rmSync(fresh, { force: true });
    writeFileSync(fresh, `${JSON.stringify({ v: 1, ...state }, null, 2)}\n`, { mode: 0o600 });
    renameSync(fresh, stateFile);
  }

  // For notes the helper can live without: a full disk must not break a sign-in.
  function trySave() {
    try {
      save();
    } catch {
      log("state file: could not be written");
    }
  }

  return {
    jobs: () => state.jobs,
    /** Throws when the file cannot be written: a job is on disk before its clone starts. */
    setJobs(jobs) {
      state.jobs = jobs;
      save();
    },
    githubLogin: () => state.githubLogin,
    setGithubLogin(login) {
      if (state.githubLogin === login) return;
      state.githubLogin = login;
      trySave();
    },
    /** The value the helper itself gave git for this setting, or null. */
    gitValue: (key) => state.git[key],
    setGitValue(key, value) {
      if (state.git[key] === value) return;
      state.git = { ...state.git, [key]: value };
      trySave();
    },
    waitingSignIns: () => state.signIns,
    setWaiting(kind, waiting) {
      if (state.signIns.includes(kind) === waiting) return;
      state.signIns = KINDS.filter((k) => (k === kind ? waiting : state.signIns.includes(k)));
      trySave();
    },
  };
}
