// What gh, codex, claude and T3 Code print or answer, as seen on a real code server (the texts
// are in tools.test.mjs). Pure functions: accounts.mjs and t3.mjs feed them the output.
import { basename } from "node:path";

import { parseRepo } from "./input.mjs";

export const GITHUB_DEVICE_URL = "https://github.com/login/device";
export const CODEX_DEVICE_URL = "https://auth.openai.com/codex/device";

// What the backend accepts (it cleans every answer again): longer values cannot be shown.
const LOGIN_MAX = 100;
const NAME_MAX = 200;
const PATH_MAX = 400;
const URL_MAX = 600;
const DESCRIPTION_MAX = 300;

const GITHUB_LOGIN = /^[A-Za-z0-9_-]{1,100}$/;

/** Codex prints colour escape codes even with NO_COLOR set. */
export function stripEscapes(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

// A chunk of output can end in the middle of a code or a link, so only whole lines count.
function wholeLines(text) {
  return stripEscapes(text.slice(0, text.lastIndexOf("\n") + 1));
}

function oneLine(value) {
  return typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim() : "";
}

function parseJson(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * "gh auth login --web", on stderr: {url, code} once the code's line is there, else null. The
 * link is fixed and never taken from the output.
 */
export function githubSignIn(stderr) {
  const match = /one-time code: ([A-Z0-9]{4}-[A-Z0-9]{4})(?![A-Z0-9-])/.exec(wholeLines(stderr));
  return match ? { url: GITHUB_DEVICE_URL, code: match[1] } : null;
}

/**
 * "codex login --device-auth", on stdout: {url, code}, else null. The link must be exactly the
 * known one; the code is on the line after "one-time code".
 */
export function codexSignIn(stdout) {
  const lines = wholeLines(stdout)
    .split("\n")
    .map((line) => line.trim());
  if (!lines.includes(CODEX_DEVICE_URL)) return null;
  const at = lines.findIndex((line) => line.includes("one-time code"));
  const match = at === -1 ? null : /\b([A-Z0-9]{4}-[A-Z0-9]{5})\b/.exec(lines[at + 1] ?? "");
  return match ? { url: CODEX_DEVICE_URL, code: match[1] } : null;
}

/**
 * "claude auth login --claudeai", on stdout: {url, code: null}, else null. Claude shows no code:
 * the person pastes one back from the page behind the link.
 */
export function claudeSignIn(stdout) {
  const match = /https:\/\/claude\.ai\/oauth\/authorize\?\S+/.exec(wholeLines(stdout));
  return match && match[0].length <= URL_MAX ? { url: match[0], code: null } : null;
}

/**
 * "HTTP 503" when a sign-in tool that gave up before its link says that its provider answered with
 * that error, as gh does. Else null: no answer came, or the tool is codex, which prints its errors
 * on stderr, where the helper does not look.
 */
export function httpError(output) {
  return /\bHTTP [1-5]\d\d\b/.exec(output)?.[0] ?? null;
}

/** "gh api user": {login, id, name}, or null when the output is not a GitHub account. */
export function githubUser(stdout) {
  const json = parseJson(stdout);
  if (typeof json?.login !== "string" || !GITHUB_LOGIN.test(json.login)) return null;
  const name = oneLine(json.name).slice(0, 100);
  return {
    login: json.login,
    id: Number.isSafeInteger(json.id) && json.id > 0 ? json.id : null,
    name: name === "" ? null : name,
  };
}

/**
 * "gh api user" that failed, from its stderr: true when GitHub itself refused the token. The person
 * ended the sign-in at GitHub, or GitHub did. gh still holds the token then.
 */
export function githubRefused(stderr) {
  return /\bHTTP 401\b/.test(stderr);
}

/**
 * "gh auth status --json hosts": the github.com accounts gh holds, by gh's own names for them. An
 * account that was renamed at GitHub keeps its old name there. No token is in this output.
 */
export function githubLogins(stdout) {
  const held = parseJson(stdout)?.hosts?.["github.com"];
  if (!Array.isArray(held)) return [];
  return held
    .map((one) => one?.login)
    .filter((login) => typeof login === "string" && GITHUB_LOGIN.test(login));
}

/**
 * What git signs commits with for a GitHub account: its name (or its login), and GitHub's
 * private "noreply" address, which needs the account's number.
 */
export function gitIdentity(user) {
  return {
    name: user.name ?? user.login,
    email: user.id === null ? null : `${user.id}+${user.login}@users.noreply.github.com`,
  };
}

/** "claude auth status --json": {signedIn, login}. The login is the email, when there is one. */
export function claudeStatus(stdout) {
  const json = parseJson(stdout);
  if (json?.loggedIn !== true) return { signedIn: false, login: null };
  const email = oneLine(json.email);
  return { signedIn: true, login: email !== "" && email.length <= LOGIN_MAX ? email : null };
}

/**
 * One page of "gh api user/repos", cut down by --jq to full_name, private, description and
 * pushed_at: {repos, full}, or null when the output is not a list. full: the page had 100 repos,
 * so there may be another page.
 */
export function reposPage(stdout) {
  let list;
  try {
    list = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const repos = [];
  for (const item of list) {
    const repo = parseRepo(item?.full_name);
    if (repo === null) continue;
    const description = oneLine(item.description).slice(0, DESCRIPTION_MAX);
    const pushedAt = typeof item.pushed_at === "string" ? item.pushed_at : "";
    repos.push({
      repo: repo.repo,
      private: item.private === true,
      description: description === "" ? null : description,
      pushedAt: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(pushedAt) ? pushedAt : null,
    });
  }
  return { repos, full: list.length >= 100 };
}

/**
 * T3's GET /api/projects answer as [{path, title, repo, identified, archived, deleted}], or null
 * when it is not a project list. repo: T3's repositoryIdentity when its provider is "github".
 * identified: T3 knows which repo the folder holds, on GitHub or elsewhere.
 */
export function t3Projects(body) {
  if (!Array.isArray(body?.projects)) return null;
  const projects = [];
  for (const item of body.projects) {
    const path = item?.workspaceRoot;
    if (typeof path !== "string" || !path.startsWith("/") || path.length > PATH_MAX) continue;
    const identity = item.repositoryIdentity;
    const repo =
      identity?.provider === "github" ? parseRepo(`${identity.owner}/${identity.name}`) : null;
    const title = oneLine(item.title).slice(0, NAME_MAX);
    projects.push({
      path,
      title: title === "" ? basename(path) : title,
      repo: repo?.repo ?? null,
      identified: identity !== null && identity !== undefined,
      archived: item.archivedAt !== null && item.archivedAt !== undefined,
      deleted: item.deletedAt !== null && item.deletedAt !== undefined,
    });
  }
  return projects;
}

/** "t3 auth session issue --token-only": the token, or null. It prints the token and line ends. */
export function t3Token(stdout) {
  const line = stdout.trim();
  return /^[\x21-\x7e]{20,4096}$/.test(line) ? line : null;
}

/**
 * "t3 auth pairing create --json": {token, expiresAt}, or null. Its --json shape is in
 * code/apps/server/src/cliAuthFormat.ts.
 */
export function t3Pairing(stdout) {
  const json = parseJson(stdout.slice(stdout.indexOf("{"), stdout.lastIndexOf("}") + 1));
  if (typeof json?.credential !== "string" || typeof json.expiresAt !== "string") return null;
  return { token: json.credential, expiresAt: json.expiresAt };
}

/** T3's environment id, from its file or its /.well-known answer: the id, or null. */
export function environmentIdFrom(value) {
  const id = typeof value === "string" ? value.trim() : "";
  return /^[A-Za-z0-9._:-]{1,100}$/.test(id) ? id : null;
}
