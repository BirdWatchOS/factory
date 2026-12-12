// Pure helpers for the Servers and Cloud accounts sections: a server's size as text, status
// badges, which row actions apply, the optimistic status change, the pairing address for Code,
// and a first check of a key file and the other cloud account fields before they are sent. Then
// what a server's card shows: its state, when its state is read again, the words for each
// sign-in and project, the repo a person typed or picked, and the note that tells T3 Code what
// to open. Last, what T3 Code is told in the browser: who is signed in, a sign-out, a deleted
// server, and which servers are your own.
import { pastedCode, repoName } from "@birdwatch/factory-backend/convex/lib/codeServerRemote";
import { matchSorter } from "match-sorter";

import type { ChipTone } from "~/components/chip";

import type {
  AccountKind,
  CodeServerRow,
  ServerAccount,
  ServerProject,
  ServerRead,
  ServerState,
} from "./queries";

export type ServerStatus = CodeServerRow["status"];

/** The machine sizes the backend allows (MACHINE_TYPES in codeServers.ts), as text. */
const MACHINE_SIZES = [
  { type: "e2-standard-2", vcpu: 2, memoryGb: 8 },
  { type: "e2-standard-4", vcpu: 4, memoryGb: 16 },
  { type: "e2-standard-8", vcpu: 8, memoryGb: 32 },
] as const;

export const DEFAULT_ZONE = "us-central1-a";

/** "4 vCPU, 16 GB", or the machine type itself when it is not one of the listed sizes. */
export function machineText(machineType: string): string {
  const size = MACHINE_SIZES.find((each) => each.type === machineType);
  return size ? `${size.vcpu} vCPU, ${size.memoryGb} GB` : machineType;
}

/** "4 vCPU, 16 GB, 100 GB disk". */
export function sizeText(machineType: string, diskGb: number): string {
  return `${machineText(machineType)}, ${diskGb} GB disk`;
}

/** The status badge: its words, its color, and whether work is under way (a spinner). */
export const STATUS_BADGE: Record<ServerStatus, { label: string; tone: ChipTone; busy: boolean }> =
  {
    creating: { label: "Creating", tone: "info", busy: true },
    setting_up: { label: "Setting up", tone: "info", busy: true },
    starting: { label: "Starting", tone: "info", busy: true },
    ready: { label: "Ready", tone: "success", busy: false },
    stopping: { label: "Stopping", tone: "warning", busy: true },
    stopped: { label: "Stopped", tone: "neutral", busy: false },
    deleting: { label: "Deleting", tone: "warning", busy: true },
    error: { label: "Error", tone: "error", busy: false },
  };

export interface ServerActions {
  /** Open Code: only the server's own owner can pair with it, and only when it is ready. */
  open: boolean;
  start: boolean;
  stop: boolean;
  refresh: boolean;
  remove: boolean;
}

/** The row actions that apply to a server in its status, as the backend allows them. */
export function serverActions(server: { status: ServerStatus; mine: boolean }): ServerActions {
  const status = server.status;
  return {
    open: server.mine && status === "ready",
    start: status === "stopped" || status === "error",
    stop: status === "ready" || status === "setting_up" || status === "error",
    refresh: status !== "creating" && status !== "deleting",
    // While the machine is being created, the backend deletes it once the create finishes.
    remove: status !== "deleting",
  };
}

/** What start, stop and delete change at once, as the backend's mutations write it. */
export const PENDING_STATUS = {
  start: { status: "starting", message: "Starting the machine" },
  stop: { status: "stopping", message: "Stopping the machine" },
  remove: { status: "deleting", message: "Deleting the machine" },
} as const satisfies Record<string, { status: ServerStatus; message: string }>;

/** The rows with one server moved to a new status and message. Other rows keep their identity. */
export function withServerStatus<
  Row extends { id: string; status: ServerStatus; message: string | null },
>(rows: Row[], id: string, change: { status: ServerStatus; message: string }): Row[] {
  return rows.map((row) =>
    row.id === id ? { ...row, status: change.status, message: change.message } : row,
  );
}

/** The address in Code that pairs with a server: T3 Code's own pairing takes the token. */
export function pairUrl({ host, label, token }: { host: string; label: string; token: string }) {
  return `/code/pair?host=${encodeURIComponent(host)}&label=${encodeURIComponent(label)}#token=${encodeURIComponent(token)}`;
}

export type KeyFileCheck =
  | { ok: true; projectId: string; clientEmail: string }
  | { ok: false; problem: string };

/**
 * A first look at a Google Cloud service account key file, with the backend's own words
 * (lib/gcp.ts parseKey). The backend checks it again, and with Google, when it is added.
 */
export function checkKeyFile(text: string): KeyFileCheck {
  if (!text.trim()) return { ok: false, problem: "Choose the key file, or paste its text." };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, problem: "The key is not JSON. Paste the whole key file." };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, problem: "This is not a service account key file." };
  }
  const key = parsed as Record<string, unknown>;
  if (key.type !== "service_account") {
    return { ok: false, problem: "This is not a service account key file." };
  }
  if (typeof key.project_id !== "string" || typeof key.client_email !== "string") {
    return { ok: false, problem: "The key file has no project_id or client_email." };
  }
  if (typeof key.private_key !== "string" || !key.private_key.includes("PRIVATE KEY")) {
    return { ok: false, problem: "The key file has no private key." };
  }
  return { ok: true, projectId: key.project_id, clientEmail: key.client_email };
}

const ZONE = /^[a-z]+-[a-z]+[0-9]+-[a-z]$/;
const SERVICE_ACCOUNT = /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/;

/** The backend's zone rule, for an answer before sending. */
export function zoneProblem(zone: string): string | null {
  return ZONE.test(zone.trim()) ? null : "A zone looks like us-central1-a.";
}

/** The optional VM service account: empty, or an email ending in .iam.gserviceaccount.com. */
export function vmServiceAccountProblem(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed || SERVICE_ACCOUNT.test(trimmed)) return null;
  return "Use an email ending in .iam.gserviceaccount.com, or leave it empty.";
}

// ---------- a server's card: its sign-ins and projects ----------

/** The sign-ins, in the order a card lists them, with the names people know them by. */
export const ACCOUNT_KINDS = [
  "github",
  "claude",
  "codex",
] as const satisfies readonly AccountKind[];

export const ACCOUNT_NAME: Record<AccountKind, string> = {
  github: "GitHub",
  claude: "Claude Code",
  codex: "Codex",
};

/**
 * For a few minutes after a start, a server can still run the helper from before sign-ins and
 * projects, or not answer yet. The card then says it is updating, not that something is wrong.
 */
const READY_GRACE_MS = 10 * 60_000;
/**
 * How often the state is read again while a sign-in or a clone is under way, and after a read
 * that got no answer.
 */
const WAITING_REFETCH_MS = 3000;
/**
 * How often it is read again while a freshly started server does not answer yet, and while T3
 * Code has not given its project list.
 */
const UPDATING_REFETCH_MS = 10_000;
/** How many reads in a row can go unanswered before the card says so. */
const MAX_MISSED = 3;

/** Whether the server turned Ready less than 10 minutes ago. */
export function readyRecently(readyAt: number | null, now: number): boolean {
  return readyAt !== null && now - readyAt < READY_GRACE_MS;
}

/** The sentences a card shows in place of its sign-ins and projects. */
export const CARD_TEXT = {
  stopped: "Stopped. Start it to work in your projects.",
  checking: "Checking sign-ins and projects…",
  updating: "Updating this server. Sign-ins and projects show here in a few minutes.",
  old: "Stop this server, then start it, to turn on sign-ins and projects.",
  unreachable: "Could not reach this server.",
} as const;

export type ServerCardView =
  /** Not Ready: the server's own progress or error line, or what to do with a stopped one. */
  | { kind: "message"; text: string | null; error: boolean }
  /** Ready, and the first read is on its way. */
  | { kind: "checking" }
  /** Ready for less than 10 minutes, and the server's helper is old or does not answer yet. */
  | { kind: "updating" }
  /** The helper is from before sign-ins and projects: the server needs one stop and start. */
  | { kind: "old" }
  | { kind: "unreachable" }
  | { kind: "ok"; state: ServerState };

/**
 * What a server's card shows under its name. read is the state query: its data, and whether it
 * failed without any. A read that fails counts as a server that cannot be reached.
 */
export function serverCardView(
  server: Pick<CodeServerRow, "status" | "message" | "readyAt">,
  read: { data: ServerRead | undefined; failed: boolean },
  now: number,
): ServerCardView {
  if (server.status === "stopped")
    return { kind: "message", text: CARD_TEXT.stopped, error: false };
  if (server.status !== "ready") {
    return { kind: "message", text: server.message, error: server.status === "error" };
  }
  const { data } = read;
  if (data?.reach === "ok" && data.state) return { kind: "ok", state: data.state };
  if (!data && !read.failed) return { kind: "checking" };
  if (readyRecently(server.readyAt, now)) return { kind: "updating" };
  return data?.reach === "old" ? { kind: "old" } : { kind: "unreachable" };
}

/** A read as the cache keeps it. missed: how many reads since then got no answer. */
export type KeptRead = ServerRead & { missed?: number };

/**
 * What the cache keeps after a read. One lost answer is not a lost server: the last good state
 * stays for up to MAX_MISSED of them in a row, so the dialog the person is in stays open.
 */
export function keepState(last: KeptRead | undefined, next: KeptRead): KeptRead {
  const missed = (last?.missed ?? 0) + 1;
  return next.reach === "unreachable" && last?.state && missed <= MAX_MISSED
    ? { ...last, missed }
    : next;
}

/**
 * When to read a Ready server's state again on a timer, in milliseconds, or false for never:
 * every 3 seconds while a sign-in waits for the person, a repo is cloning or the last read got
 * no answer; every 10 seconds while T3 Code has not given its project list, and while the server
 * does not give its state and turned Ready less than 10 minutes ago.
 */
export function stateRefetchMs(
  data: KeptRead | undefined,
  readyAt: number | null,
  now: number,
): number | false {
  if (data?.reach === "ok" && data.state) {
    const { accounts, projects, projectsError } = data.state;
    const waiting =
      ACCOUNT_KINDS.some((kind) => accounts[kind].status === "pending") ||
      projects.some((project) => project.status === "cloning");
    if (waiting || data.missed) return WAITING_REFETCH_MS;
    return projectsError ? UPDATING_REFETCH_MS : false;
  }
  return readyRecently(readyAt, now) ? UPDATING_REFETCH_MS : false;
}

/** The cached read with one account replaced by what an action returned. */
export function withAccount(
  read: ServerRead,
  kind: AccountKind,
  account: ServerAccount,
): ServerRead {
  if (!read.state) return read;
  return {
    ...read,
    state: { ...read.state, accounts: { ...read.state.accounts, [kind]: account } },
  };
}

// ---------- sign-ins ----------

/** A sign-in's state on the card. */
export function accountStatusText(account: ServerAccount): string {
  if (account.status === "pending") return "Waiting for you to finish";
  if (account.status !== "signed_in") return "Not signed in";
  return account.login ? `Signed in as ${account.login}` : "Signed in";
}

/** The one button a sign-in has on the card. */
export function accountAction(account: ServerAccount): "sign_in" | "continue" | "sign_out" {
  if (account.status === "pending") return "continue";
  return account.status === "signed_in" ? "sign_out" : "sign_in";
}

/** Whether a coding agent can work on the server: Claude Code or Codex is signed in. One is enough. */
export function agentSignedIn(state: ServerState): boolean {
  return (
    state.accounts.claude.status === "signed_in" || state.accounts.codex.status === "signed_in"
  );
}

export interface SignInText {
  title: string;
  /** What the sign-in lets the server do, said before the person does it. */
  note: string;
  /** The step with the code: one to copy for GitHub and Codex, one to paste for Claude Code. */
  code: string;
  /** The step with the link to the provider's page, and the words on its button. */
  open: string;
  openButton: string;
  /** What the provider's page asks that may surprise. */
  after: string | null;
  /** Shown while the provider has not answered. Claude Code waits for the pasted code instead. */
  waiting: string | null;
}

/** The sign-in dialog's words for each kind. */
export const SIGN_IN_TEXT: Record<AccountKind, SignInText> = {
  github: {
    title: "Sign in to GitHub",
    note: "This signs this server in to GitHub as you. Coding agents and terminals on this server can then read and change every repo your GitHub account can reach, until you sign out.",
    code: "Copy this code",
    open: "Open GitHub and paste it",
    openButton: "Open GitHub",
    after: "GitHub will ask you to authorize GitHub CLI. That is the tool on your server.",
    waiting: "Waiting for GitHub…",
  },
  codex: {
    title: "Sign in to Codex",
    note: "This signs this server in to Codex as you. Coding agents on this server then use your ChatGPT plan.",
    code: "Copy this code",
    open: "Open the Codex sign-in page, sign in with ChatGPT, and enter the code",
    openButton: "Open sign-in page",
    after:
      "ChatGPT takes the code only when device code sign-in is turned on in its security settings. In a company workspace, an admin turns it on. If it was off, cancel here and sign in again.",
    waiting: "Waiting for Codex…",
  },
  claude: {
    title: "Sign in to Claude Code",
    note: "This signs this server in to Claude Code as you. Coding agents on this server then use your Claude plan.",
    code: "Paste the code it shows you",
    open: "Open the Claude sign-in page and sign in",
    openButton: "Open sign-in page",
    after: null,
    waiting: null,
  },
};

export type PastedCodeCheck = { ok: true; code: string } | { ok: false; problem: string };

/**
 * A first look at the code a person pasted to finish a Claude Code sign-in, by the backend's own
 * rule and with its sentence (codeServerRemote.ts). The backend checks it again.
 */
export function checkPastedCode(text: string): PastedCodeCheck {
  const code = pastedCode(text);
  if (code) return { ok: true, code };
  return {
    ok: false,
    problem:
      "That does not look like the full code. Copy all of it, including the # in the middle.",
  };
}

/** "Signed in to GitHub as toan", "Signed in to Codex": what the dialog says before it closes. */
export function signedInText(kind: AccountKind, login: string | null): string {
  const name = ACCOUNT_NAME[kind];
  return kind === "github" && login ? `Signed in to ${name} as ${login}` : `Signed in to ${name}`;
}

/** What to say when the server is still signed in after a sign-out. */
export function signOutFailedText(kind: AccountKind): string {
  return `Could not sign out of ${ACCOUNT_NAME[kind]}. Try again.`;
}

const NOT_FINISHED = { text: "The sign-in did not finish.", action: "Try again" };

/**
 * How the last sign-in ended when it did not work, with the button that starts a new one. Null
 * when there is nothing to say: "logout_failed" is about a sign-out, and is told when it happens.
 */
export function signInProblem(
  problem: ServerAccount["problem"],
): { text: string; action: string } | null {
  switch (problem) {
    case "expired":
      return { text: "This code expired.", action: "Get a new code" };
    case "failed":
    case "stopped":
      return NOT_FINISHED;
    case "bad_code":
      return { text: "That code did not work.", action: "Start again" };
    default:
      return null;
  }
}

export type SignInStep =
  | { kind: "done" }
  /** The server is being asked for a link and a code. */
  | { kind: "starting" }
  /** The link and the code are there: the person finishes on the provider's site, at link. */
  | { kind: "waiting"; signIn: NonNullable<ServerAccount["signIn"]>; link: string }
  /** The sign-in could not be started, or ended without working. action starts a new one. */
  | { kind: "problem"; text: string; action: string }
  /** Signed out, and nothing waits: someone stopped the sign-in. */
  | { kind: "idle" };

/**
 * What the sign-in dialog shows for an account. call is the request that starts a sign-in:
 * whether it is on its way, and the sentence it failed with.
 */
export function signInStep(
  account: ServerAccount,
  call: { starting: boolean; error: string | null },
): SignInStep {
  if (account.status === "signed_in") return { kind: "done" };
  if (call.starting) return { kind: "starting" };
  if (account.status === "pending" && account.signIn) {
    const link = signInLink(account.signIn.url);
    // No link to open means no way to finish this sign-in.
    return link
      ? { kind: "waiting", signIn: account.signIn, link }
      : { kind: "problem", ...NOT_FINISHED };
  }
  if (call.error) return { kind: "problem", text: call.error, action: "Try again" };
  const problem = signInProblem(account.problem);
  return problem ? { kind: "problem", ...problem } : { kind: "idle" };
}

/**
 * A sign-in link, when it is an https address. The backend returns only links it has checked;
 * anything else here means a mistake, and it is never opened.
 */
export function signInLink(url: string): string | null {
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

// ---------- projects ----------

/** What a failed project says when T3 Code lists it but its folder is gone (the helper's words). */
const FOLDER_MISSING = "The folder is missing on the server.";

/** A project's name on the card: its repo, or its folder when it has none. */
export function projectLabel(project: Pick<ServerProject, "repo" | "path">): string {
  return project.repo ?? project.path;
}

/** Why a project is not there, in the words of the card. Null for one that has no error. */
export function projectErrorText(project: ServerProject, github: ServerAccount): string | null {
  if (project.status !== "error") return null;
  switch (project.error) {
    case "not_found_or_private":
      // The clone may have run before this sign-in, or as another account, so this never says
      // that GitHub refused the account signed in now.
      return github.status === "signed_in"
        ? `The server could not open ${projectLabel(project)} on GitHub. Try again. If it fails again, check the name, or ask for access for ${github.login ?? "your account"}.`
        : "This repo is private, or it does not exist. Sign in to GitHub first.";
    case "disk_full":
      return "The server's disk is full. Free up space on it in T3 Code and try again, or add another server.";
    case "network":
      return "The server could not reach GitHub. Try again.";
    case "stopped":
      return "The server restarted while cloning. Try again.";
    case "t3":
      return "T3 Code did not take the project. Try again.";
    default:
      // Nothing was cloned when the folder of a project T3 Code lists is gone.
      if (project.detail === FOLDER_MISSING) return FOLDER_MISSING;
      return project.detail ? `Cloning failed: ${project.detail}` : "Cloning failed.";
  }
}

/**
 * The buttons a project's row has. Try again clones the repo again, so it needs one. Dismiss
 * forgets a failed clone; a project that T3 Code lists stays until it is removed in T3 Code.
 */
export function projectActions(project: ServerProject): {
  newSession: boolean;
  retry: boolean;
  dismiss: boolean;
} {
  const failed = project.status === "error" && project.repo !== null;
  return {
    newSession: project.status === "ready",
    retry: failed,
    dismiss: failed && project.detail !== FOLDER_MISSING,
  };
}

/**
 * The cached read with a project an action returned: in place of the row for the same folder,
 * or as a new last row.
 */
export function withProject(read: ServerRead, project: ServerProject): ServerRead {
  if (!read.state) return read;
  const known = read.state.projects.some((each) => each.path === project.path);
  const projects = known
    ? read.state.projects.map((each) => (each.path === project.path ? project : each))
    : [...read.state.projects, project];
  return { ...read, state: { ...read.state, projects } };
}

/** The cached read without the failed clone of a repo, once it was dismissed. */
export function withoutFailedClone(read: ServerRead, repo: string): ServerRead {
  if (!read.state) return read;
  const wanted = repo.toLowerCase();
  const projects = read.state.projects.filter(
    (each) => !(projectActions(each).dismiss && each.repo?.toLowerCase() === wanted),
  );
  return { ...read, state: { ...read.state, projects } };
}

/** Why the project list may be out of date. Null when T3 Code gave it. */
export function projectsErrorText(error: ServerState["projectsError"]): string | null {
  if (error === "starting") return "T3 Code is still starting on this server.";
  if (error === "unavailable") {
    return "T3 Code is not answering on this server. This list may be out of date.";
  }
  return null;
}

/** The backend's sentence for text that names no repo (codeServerRemote.ts). */
export const REPO_PROBLEM = "A repo looks like owner/name.";

/** A page address or a clone address on github.com: the owner, the repo, then anything a link adds. */
const GITHUB_ADDRESS =
  /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/?#\s]+)\/([^/?#\s]+)(?:[/?#]\S*)?$/i;

/**
 * The repo a person typed or pasted, as "owner/name": owner/name itself, or a github.com
 * address. Null for anything else. The backend takes only owner/name, by the same rule.
 */
export function parseRepo(text: string): string | null {
  const trimmed = text.trim();
  const address = GITHUB_ADDRESS.exec(trimmed);
  return repoName(address ? `${address[1]}/${address[2]}` : trimmed);
}

/**
 * The repos to list for what is in the search box, in the order they came (most recently pushed
 * first): all of them for an empty box, else those whose name contains the text. A pasted
 * address is searched by its owner/name.
 */
export function filterRepos<Repo extends { repo: string }>(
  repos: readonly Repo[],
  text: string,
): Repo[] {
  const query = parseRepo(text) ?? text.trim();
  if (!query) return [...repos];
  return matchSorter([...repos], query, {
    keys: ["repo"],
    threshold: matchSorter.rankings.CONTAINS,
    // match-sorter puts the best match first; this list keeps GitHub's order.
    sorter: (matches) => matches,
  });
}

/**
 * The repo to offer as 'Add "owner/name"' above the list: what is in the box, when it names a
 * repo that the list does not have. Names are compared without case, as GitHub does.
 */
export function repoToAdd(repos: readonly { repo: string }[], text: string): string | null {
  const repo = parseRepo(text);
  if (!repo) return null;
  const wanted = repo.toLowerCase();
  return repos.some((each) => each.repo.toLowerCase() === wanted) ? null : repo;
}

/** Whether a repo is a project on the server already, ready or still cloning. */
export function isAdded(projects: readonly ServerProject[], repo: string): boolean {
  const wanted = repo.toLowerCase();
  return projects.some(
    (project) => project.status !== "error" && project.repo?.toLowerCase() === wanted,
  );
}

// ---------- the note for T3 Code ----------

/**
 * Where T3 Code looks for the note: the tab's sessionStorage. Factory and /code share one
 * origin, so a note written here is there when /code opens in the same tab.
 */
export const OPEN_NOTE_KEY = "factory:code:open";

/**
 * The note that tells T3 Code what to open once the browser is paired: the server, and the
 * project's folder for New session (none for Open Code). It goes in sessionStorage, so the
 * project's folder and repo never show in the address; the pairing address names the server, as
 * it always did (pairUrl). T3 Code reads the note in code/apps/web/src/factory/openNote.ts and
 * drops one it cannot read, so the shape is fixed.
 */
export function openNote(input: {
  /** The server's address, exactly as pairing returned it. */
  host: string;
  /** T3 Code's id for the server, from the server's state. Null when it is not known. */
  environmentId: string | null;
  /** The server's name. */
  server: string;
  /** The project to start a session in. Null to open T3 Code without one. */
  project: Pick<ServerProject, "path" | "repo" | "name"> | null;
  now: number;
}): string {
  return JSON.stringify({
    v: 1,
    host: input.host,
    // T3 Code takes null, not an empty id.
    environmentId: input.environmentId?.trim() ? input.environmentId : null,
    folder: input.project?.path ?? null,
    server: input.server,
    title: input.project ? (input.project.repo ?? input.project.name) : null,
    at: input.now,
  });
}

// ---------- what T3 Code is told in the browser ----------
// T3 Code reads these in code/apps/web/src/factory/forgetOtherPerson.ts and ownServers.ts. Tests
// there check that the names here match its own.

/**
 * The cookie that names the signed-in person on every page of /code (routes/code.$.ts). When it
 * names someone other than the person whose data T3 Code keeps in this browser, T3 Code deletes
 * that data before it starts: another person's servers, tokens, drafts and settings.
 */
export const CODE_PERSON_COOKIE = "factory_code_person";

/**
 * The Set-Cookie value for the person a session token belongs to: the token's subject, Better
 * Auth's id for the person. Null when the token has none. The token is not checked here: getToken
 * has just fetched it for this request, and the cookie decides only what this person's own
 * browser forgets. Not HttpOnly, so T3 Code can read it.
 */
export function codePersonCookie(token: string): string | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  let subject: unknown;
  try {
    // The payload is base64url: atob reads it once each - and _ is turned into + and /.
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    subject = (claims as { sub?: unknown }).sub;
  } catch {
    return null;
  }
  if (typeof subject !== "string" || !subject) return null;
  return `${CODE_PERSON_COOKIE}=${encodeURIComponent(subject)}; Path=/code; Secure; SameSite=Strict`;
}

/**
 * Written by every Sign out in Factory (lib/sign-out.ts). T3 Code's open tabs then load again,
 * land on the sign-in page, and so close their connections to the person's servers.
 */
export const CODE_SIGNED_OUT_KEY = "factory:code:signed-out";

/**
 * localStorage, for the notes below. A getter, because a browser that blocks storage throws at the
 * first touch. Tests pass their own.
 */
export type NoteStorage = () => Pick<Storage, "getItem" | "setItem">;

/** Leaves the sign-out note for T3 Code's open tabs. */
export function noteSignedOut(storage: NoteStorage, now: number): void {
  try {
    storage().setItem(CODE_SIGNED_OUT_KEY, String(now));
  } catch {
    // Storage can be blocked. Those tabs then stay as they are until they load again.
  }
}

/**
 * Where Delete leaves a note for T3 Code in localStorage, one per deleted server of your own. The
 * next page of /code in this browser removes the server from its saved servers.
 */
export const DELETED_SERVERS_KEY = "factory:code:forget";

/** How many notes are kept. Each one waits only for the next page of /code. */
const MAX_DELETED_NOTES = 20;

/**
 * The notes with one more deleted server, newest last: its address, and T3 Code's id for it when
 * the card knew it, so that a new server given the same address later is never removed. Anything
 * stored that is not a list of notes is dropped.
 */
export function withDeletedServer(
  stored: string | null,
  server: { url: string; environmentId: string | null },
  now: number,
): string {
  let notes: unknown[] = [];
  try {
    const parsed: unknown = stored === null ? [] : JSON.parse(stored);
    if (Array.isArray(parsed)) notes = parsed;
  } catch {
    // Not JSON: start a new list.
  }
  const note = {
    v: 1,
    url: server.url,
    // T3 Code takes null, not an empty id.
    environmentId: server.environmentId?.trim() ? server.environmentId : null,
    at: now,
  };
  return JSON.stringify([...notes, note].slice(-MAX_DELETED_NOTES));
}

/**
 * Leaves the note for T3 Code about a deleted server of your own. It names the server's address,
 * and T3 Code's id for the server when the card knew it, so a new server that gets the same
 * address later stays. Other people's servers are never saved in this browser.
 */
export function noteDeletedServer(
  storage: NoteStorage,
  server: Pick<CodeServerRow, "mine" | "url">,
  environmentId: string | null,
  now: number,
): void {
  if (!server.mine || !server.url) return;
  try {
    const store = storage();
    const notes = withDeletedServer(
      store.getItem(DELETED_SERVERS_KEY),
      { url: server.url, environmentId },
      now,
    );
    store.setItem(DELETED_SERVERS_KEY, notes);
  } catch {
    // Storage can be blocked or full. T3 Code then keeps the server until someone removes it in
    // T3 Code's Settings → Environments, with "Remove from this device…".
  }
}

/**
 * Deletes a server, and once the delete worked, leaves the note for T3 Code. T3 Code's id for the
 * server is read first: the delete moves the server out of Ready at once, and its card then drops
 * the state that holds the id.
 */
export function deleteServer(
  server: CodeServerRow,
  steps: {
    /** T3 Code's id for the server, when its card has read the server's state. */
    environmentId: () => string | null;
    /** Starts the delete, and calls onSuccess once it worked. */
    remove: (onSuccess: () => void) => void;
    storage: NoteStorage;
  },
): void {
  const environmentId = steps.environmentId();
  steps.remove(() => noteDeletedServer(steps.storage, server, environmentId, Date.now()));
}

/**
 * Where the Servers page keeps the addresses of your own servers, each time it lists them. T3 Code
 * knows a server that Factory made by this list: only such a server gets Factory's advice to
 * update it with a stop and a start on this page.
 */
export const OWN_SERVERS_KEY = "factory:code:servers";

/** The list under OWN_SERVERS_KEY: the address of each of your own servers that has one. */
export function ownServersList(
  servers: ReadonlyArray<Pick<CodeServerRow, "mine" | "url">>,
): string {
  return JSON.stringify(
    servers.flatMap((server) => (server.mine && server.url ? [{ v: 1, url: server.url }] : [])),
  );
}

/** Writes that list. */
export function noteOwnServers(
  storage: NoteStorage,
  servers: ReadonlyArray<Pick<CodeServerRow, "mine" | "url">>,
): void {
  try {
    storage().setItem(OWN_SERVERS_KEY, ownServersList(servers));
  } catch {
    // Storage can be blocked or full. T3 Code then keeps its own update button for every server.
  }
}
