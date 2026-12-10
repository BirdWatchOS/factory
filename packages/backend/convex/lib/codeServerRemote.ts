// What a code server's helper sends back, read and cleaned (docs/code/servers.md). The helper is
// the small program on each server that Factory talks to. It runs as the same Linux user as the
// coding agents, so its answers are not trusted: each one is rebuilt here field by field, unknown
// fields are dropped, and a link or a code that is not what the provider hands out never reaches
// the browser. Pure functions, so the tests call them directly; the calls to the helper are in
// codeServerRemote.ts.
import { type Infer, v } from "convex/values";

const nullableString = v.union(v.string(), v.null());

/** What a server can be signed in to: GitHub, Claude Code and Codex. */
export const kindV = v.union(v.literal("github"), v.literal("claude"), v.literal("codex"));
export type Kind = Infer<typeof kindV>;

const signInV = v.object({
  id: v.string(),
  url: v.string(),
  /** The one-time code to show. Null for Claude Code, where the person pastes a code instead. */
  code: nullableString,
  needsCode: v.boolean(),
  expiresAt: v.number(),
});
type SignIn = Infer<typeof signInV>;

export const accountV = v.object({
  status: v.union(v.literal("signed_out"), v.literal("pending"), v.literal("signed_in")),
  login: nullableString,
  /** Only while pending. */
  signIn: v.union(signInV, v.null()),
  /** How the last sign-in or sign-out ended when it did not work. */
  problem: v.union(
    v.literal("expired"),
    v.literal("failed"),
    v.literal("bad_code"),
    v.literal("stopped"),
    v.literal("logout_failed"),
    v.null(),
  ),
});
export type Account = Infer<typeof accountV>;

export const projectV = v.object({
  path: v.string(),
  name: v.string(),
  repo: nullableString,
  status: v.union(v.literal("ready"), v.literal("cloning"), v.literal("error")),
  /** Only with the status "error". */
  error: v.union(
    v.literal("not_found_or_private"),
    v.literal("disk_full"),
    v.literal("network"),
    v.literal("stopped"),
    v.literal("t3"),
    v.literal("failed"),
    v.null(),
  ),
  /** Only with the error "failed". */
  detail: nullableString,
  managed: v.boolean(),
});
export type Project = Infer<typeof projectV>;

export const stateV = v.object({
  environmentId: nullableString,
  accounts: v.object({ github: accountV, claude: accountV, codex: accountV }),
  projects: v.array(projectV),
  projectsError: v.union(v.literal("starting"), v.literal("unavailable"), v.null()),
});
export type State = Infer<typeof stateV>;

export const reposV = v.object({
  repos: v.array(
    v.object({
      repo: v.string(),
      private: v.boolean(),
      description: nullableString,
      /** When the repo was last pushed to, in epoch milliseconds. */
      pushedAt: v.union(v.number(), v.null()),
    }),
  ),
  more: v.boolean(),
});
export type Repos = Infer<typeof reposV>;

const ACCOUNT_STATUSES: readonly Account["status"][] = ["signed_out", "pending", "signed_in"];
const PROBLEMS: readonly NonNullable<Account["problem"]>[] = [
  "expired",
  "failed",
  "bad_code",
  "stopped",
  "logout_failed",
];
const PROJECT_STATUSES: readonly Project["status"][] = ["ready", "cloning", "error"];
const PROJECT_ERRORS: readonly NonNullable<Project["error"]>[] = [
  "not_found_or_private",
  "disk_full",
  "network",
  "stopped",
  "t3",
  "failed",
];
const PROJECTS_ERRORS: readonly NonNullable<State["projectsError"]>[] = ["starting", "unavailable"];

const MAX_LOGIN = 100;
const MAX_NAME = 200;
const MAX_PATH = 400;
const MAX_DETAIL = 300;
const MAX_DESCRIPTION = 300;
const MAX_ID = 200;
const MAX_LINK = 600;
const MAX_PROJECTS = 100;
const MAX_REPOS = 300;

const GITHUB_LINK = "https://github.com/login/device";
const GITHUB_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const CODEX_LINK = "https://auth.openai.com/codex/device";
const CODEX_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4,6}$/;
const CLAUDE_HOSTS = ["claude.ai", "claude.com"];
/** The helper makes a sign-in's id at random: printable characters without spaces. */
const SIGN_IN_ID = /^[\x21-\x7e]{1,100}$/;

const REPO_OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
/** An owner, a slash, a name and ".git" are never longer. */
const MAX_REPO = 39 + 1 + 100 + 4;

/** The helper's error codes look like this. Anything else in "error" is not a code. */
const ERROR_CODE = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * Half of a surrogate pair: not valid Unicode, which a Convex string must be. A cut can leave
 * one behind, and a helper can send one.
 */
const HALF_PAIR = /\p{Cs}/u;
const HALF_PAIRS = /\p{Cs}/gu;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : null;
}

/** Text to show, cut to max characters. Null when it is not text, or is empty. */
function shown(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value === "") return null;
  return value.slice(0, max).replace(HALF_PAIRS, "\ufffd");
}

/** Text that only works whole, such as a login, an id or a path: null when too long, never cut. */
function whole(value: unknown, max: number): string | null {
  if (typeof value !== "string" || value === "" || value.length > max) return null;
  return HALF_PAIR.test(value) ? null : value;
}

/**
 * "owner/name" by the helper's rules for a GitHub repo, with a trailing ".git" cut off. Null for
 * anything else.
 */
export function repoName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_REPO) return null;
  const parts = value.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0] ?? "";
  const name = (parts[1] ?? "").replace(/\.git$/, "");
  if (!REPO_OWNER.test(owner) || !REPO_NAME.test(name) || /^\.+$/.test(name)) return null;
  return `${owner}/${name}`;
}

/**
 * The code a person pasted to finish a Claude Code sign-in, without the space around it. Null
 * when it cannot be the full code, by the helper's own rule: one line of printable characters
 * without spaces, at most 1024 long, with a "#" inside.
 */
export function pastedCode(value: string): string | null {
  const code = value.trim();
  return code.length <= 1024 && /^[\x21-\x7e]+#[\x21-\x7e]+$/.test(code) ? code : null;
}

/**
 * Claude Code's sign-in link: https, the page /oauth/authorize on claude.ai or claude.com, with no
 * user name or password.
 */
function claudeLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_LINK) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  // host, not hostname: a port other than 443 fails too.
  if (url.protocol !== "https:" || !CLAUDE_HOSTS.includes(url.host)) return null;
  // Only the sign-in page: anyone can publish other pages on these hosts.
  if (url.pathname !== "/oauth/authorize") return null;
  if (url.username !== "" || url.password !== "") return null;
  // The parsed form goes back, so the link that was checked is the link the browser opens.
  return url.href.length > MAX_LINK ? null : url.href;
}

function cleanSignIn(kind: Kind, value: unknown): SignIn | null {
  const raw = record(value);
  if (!raw) return null;
  const { id, needsCode, expiresAt } = raw;
  if (typeof id !== "string" || !SIGN_IN_ID.test(id)) return null;
  if (typeof needsCode !== "boolean") return null;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  const code = typeof raw.code === "string" ? raw.code : "";
  if (kind === "github") {
    if (!GITHUB_CODE.test(code)) return null;
    // GitHub's sign-in page has one address, so the helper's link is not even read.
    return { id, url: GITHUB_LINK, code, needsCode, expiresAt };
  }
  if (kind === "codex") {
    if (raw.url !== CODEX_LINK || !CODEX_CODE.test(code)) return null;
    return { id, url: CODEX_LINK, code, needsCode, expiresAt };
  }
  const url = claudeLink(raw.url);
  // Claude Code has no code to show: the person gets one from Claude and pastes it.
  return url ? { id, url, code: null, needsCode, expiresAt } : null;
}

/**
 * One account as the helper reports it. An answer that cannot be read, or a sign-in whose link
 * or code fails the checks, comes back as signed out with the problem "failed".
 */
export function cleanAccount(kind: Kind, value: unknown): Account {
  const raw = record(value);
  const status = raw && oneOf(raw.status, ACCOUNT_STATUSES);
  if (!raw || !status)
    return { status: "signed_out", login: null, signIn: null, problem: "failed" };
  // A login names an account, so a cut one would name another: too long is no login.
  const login = whole(raw.login, MAX_LOGIN);
  const problem = raw.problem == null ? null : (oneOf(raw.problem, PROBLEMS) ?? "failed");
  if (status !== "pending") return { status, login, signIn: null, problem };
  const signIn = cleanSignIn(kind, raw.signIn);
  if (!signIn) return { status: "signed_out", login, signIn: null, problem: "failed" };
  return { status, login, signIn, problem };
}

/** One project. Null when its path, name or status is not usable: such a project is left out. */
export function cleanProject(value: unknown): Project | null {
  const raw = record(value);
  if (!raw) return null;
  const path = whole(raw.path, MAX_PATH);
  const name = shown(raw.name, MAX_NAME);
  const status = oneOf(raw.status, PROJECT_STATUSES);
  if (!path || !path.startsWith("/") || !name || !status) return null;
  const error = status === "error" ? (oneOf(raw.error, PROJECT_ERRORS) ?? "failed") : null;
  return {
    path,
    name,
    repo: repoName(raw.repo),
    status,
    error,
    detail: error === "failed" ? shown(raw.detail, MAX_DETAIL) : null,
    managed: raw.managed === true,
  };
}

/** The helper's whole state. Null when the answer is not a state at all. */
export function cleanState(value: unknown): State | null {
  const raw = record(value);
  const accounts = raw && record(raw.accounts);
  if (!raw || !accounts || !Array.isArray(raw.projects)) return null;
  const projects: Project[] = [];
  for (const item of raw.projects) {
    if (projects.length >= MAX_PROJECTS) break;
    const project = cleanProject(item);
    if (project) projects.push(project);
  }
  return {
    environmentId: whole(raw.environmentId, MAX_ID),
    accounts: {
      github: cleanAccount("github", accounts.github),
      claude: cleanAccount("claude", accounts.claude),
      codex: cleanAccount("codex", accounts.codex),
    },
    projects,
    projectsError:
      raw.projectsError == null
        ? null
        : (oneOf(raw.projectsError, PROJECTS_ERRORS) ?? "unavailable"),
  };
}

function epochMs(value: unknown): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The person's GitHub repos. Null when the answer is not a list of repos at all. */
export function cleanRepos(value: unknown): Repos | null {
  const raw = record(value);
  if (!raw || !Array.isArray(raw.repos)) return null;
  const repos: Repos["repos"] = [];
  let more = raw.more === true;
  for (const item of raw.repos) {
    const entry = record(item);
    const repo = entry && repoName(entry.repo);
    if (!entry || !repo) continue;
    if (repos.length >= MAX_REPOS) {
      more = true;
      break;
    }
    repos.push({
      repo,
      private: entry.private === true,
      description: shown(entry.description, MAX_DESCRIPTION),
      pushedAt: epochMs(entry.pushedAt),
    });
  }
  return { repos, more };
}

/** How a call to the helper ended. */
export type HelperOutcome =
  | { kind: "ok"; body: Record<string, unknown> }
  /** The helper is from before sign-ins and projects: the server has to be restarted once. */
  | { kind: "old" }
  | { kind: "unreachable" }
  /** The helper refused or failed, with its error code. */
  | { kind: "failure"; code: string };

/**
 * Reads one answer from the helper: the HTTP status and the body as text. Every call is read
 * this way.
 *
 *   2xx with a JSON object               ok
 *   404 with {"error": "not_found"}      old: the route does not exist yet
 *   another 4xx except 401, or 500       failure, with the helper's error code
 *   anything else                        unreachable: 401, 502, 503, or an answer that is not
 *                                        the helper's
 */
export function readOutcome(status: number, text: string): HelperOutcome {
  let body: Record<string, unknown> | null = null;
  try {
    body = record(JSON.parse(text));
  } catch {
    // Not JSON: the status alone decides.
  }
  if (status >= 200 && status < 300) return body ? { kind: "ok", body } : { kind: "unreachable" };
  const code =
    typeof body?.error === "string" && ERROR_CODE.test(body.error) ? body.error : "failed";
  if (status === 404 && code === "not_found") return { kind: "old" };
  if ((status >= 400 && status < 500 && status !== 401) || status === 500) {
    return { kind: "failure", code };
  }
  return { kind: "unreachable" };
}
