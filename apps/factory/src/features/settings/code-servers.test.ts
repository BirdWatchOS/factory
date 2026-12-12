import { describe, expect, it } from "vitest";

import {
  ACCOUNT_KINDS,
  ACCOUNT_NAME,
  accountAction,
  accountStatusText,
  agentSignedIn,
  CARD_TEXT,
  checkKeyFile,
  checkPastedCode,
  CODE_PERSON_COOKIE,
  CODE_SIGNED_OUT_KEY,
  codePersonCookie,
  DELETED_SERVERS_KEY,
  deleteServer,
  filterRepos,
  isAdded,
  keepState,
  machineText,
  noteDeletedServer,
  noteOwnServers,
  noteSignedOut,
  OPEN_NOTE_KEY,
  openNote,
  OWN_SERVERS_KEY,
  ownServersList,
  pairUrl,
  parseRepo,
  PENDING_STATUS,
  projectActions,
  projectErrorText,
  projectLabel,
  projectsErrorText,
  readyRecently,
  REPO_PROBLEM,
  repoToAdd,
  serverActions,
  serverCardView,
  type ServerStatus,
  SIGN_IN_TEXT,
  signedInText,
  signInLink,
  signInProblem,
  signInStep,
  signOutFailedText,
  sizeText,
  stateRefetchMs,
  vmServiceAccountProblem,
  withAccount,
  withDeletedServer,
  withoutFailedClone,
  withProject,
  withServerStatus,
  zoneProblem,
} from "./code-servers";
import type { CodeServerRow } from "./queries";
import type { ServerAccount, ServerProject, ServerRead, ServerState } from "./queries";

describe("machineText and sizeText", () => {
  it("says the vCPUs and memory of each listed size", () => {
    expect(machineText("e2-standard-2")).toBe("2 vCPU, 8 GB");
    expect(machineText("e2-standard-4")).toBe("4 vCPU, 16 GB");
    expect(machineText("e2-standard-8")).toBe("8 vCPU, 32 GB");
  });

  it("falls back to the machine type for other sizes", () => {
    expect(machineText("n2-standard-16")).toBe("n2-standard-16");
  });

  it("adds the disk", () => {
    expect(sizeText("e2-standard-4", 100)).toBe("4 vCPU, 16 GB, 100 GB disk");
  });
});

describe("serverActions", () => {
  const actions = (status: ServerStatus, mine = true) => serverActions({ status, mine });

  it("opens only your own ready server in Code", () => {
    expect(actions("ready").open).toBe(true);
    expect(actions("ready", false).open).toBe(false);
    expect(actions("setting_up").open).toBe(false);
  });

  it("starts a stopped or failed server, and stops a running, setting up or failed one", () => {
    expect(actions("stopped")).toMatchObject({ start: true, stop: false });
    expect(actions("error")).toMatchObject({ start: true, stop: true });
    expect(actions("ready")).toMatchObject({ start: false, stop: true });
    expect(actions("setting_up")).toMatchObject({ start: false, stop: true });
    expect(actions("starting")).toMatchObject({ start: false, stop: false });
  });

  it("offers only Delete while the machine is being created, and nothing while it is deleted", () => {
    const none = { open: false, start: false, stop: false, refresh: false };
    expect(actions("creating")).toEqual({ ...none, remove: true });
    expect(actions("deleting")).toEqual({ ...none, remove: false });
  });

  it("refreshes and deletes in every other status", () => {
    for (const status of [
      "setting_up",
      "ready",
      "stopping",
      "stopped",
      "starting",
      "error",
    ] as const) {
      expect(actions(status)).toMatchObject({ refresh: true, remove: true });
    }
  });
});

describe("withServerStatus", () => {
  const rows = [
    { id: "a", status: "ready" as ServerStatus, message: null, name: "one" },
    { id: "b", status: "stopped" as ServerStatus, message: null, name: "two" },
  ];

  it("moves one server and keeps the other row as it was", () => {
    const next = withServerStatus(rows, "b", PENDING_STATUS.start);
    expect(next[1]).toEqual({
      id: "b",
      status: "starting",
      message: "Starting the machine",
      name: "two",
    });
    expect(next[0]).toBe(rows[0]);
  });
});

describe("pairUrl", () => {
  it("puts the host and label in the query and the token after the hash", () => {
    expect(pairUrl({ host: "https://34.1.2.3", label: "my box", token: "a+b/c=" })).toBe(
      "/code/pair?host=https%3A%2F%2F34.1.2.3&label=my%20box#token=a%2Bb%2Fc%3D",
    );
  });
});

describe("checkKeyFile", () => {
  const key = {
    type: "service_account",
    project_id: "birdwatch-ai",
    client_email: "factory@birdwatch-ai.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
  };

  it("reads the project and the service account", () => {
    expect(checkKeyFile(JSON.stringify(key))).toEqual({
      ok: true,
      projectId: "birdwatch-ai",
      clientEmail: "factory@birdwatch-ai.iam.gserviceaccount.com",
    });
  });

  it("says what is wrong, in the backend's words", () => {
    expect(checkKeyFile("  ")).toEqual({
      ok: false,
      problem: "Choose the key file, or paste its text.",
    });
    expect(checkKeyFile("{nope")).toMatchObject({ problem: /not JSON/ });
    expect(checkKeyFile("[]")).toMatchObject({ problem: /not a service account key/ });
    expect(checkKeyFile(JSON.stringify({ ...key, type: "user" }))).toMatchObject({
      problem: /not a service account key/,
    });
    expect(checkKeyFile(JSON.stringify({ ...key, project_id: 1 }))).toMatchObject({
      problem: /no project_id/,
    });
    expect(checkKeyFile(JSON.stringify({ ...key, private_key: "x" }))).toMatchObject({
      problem: /no private key/,
    });
  });
});

describe("zoneProblem and vmServiceAccountProblem", () => {
  it("takes a zone like us-central1-a", () => {
    expect(zoneProblem("us-central1-a")).toBeNull();
    expect(zoneProblem(" europe-west4-b ")).toBeNull();
    expect(zoneProblem("us-central1")).toMatch(/us-central1-a/);
  });

  it("takes no VM service account, or a service account email", () => {
    expect(vmServiceAccountProblem("")).toBeNull();
    expect(vmServiceAccountProblem("vm@p.iam.gserviceaccount.com")).toBeNull();
    expect(vmServiceAccountProblem("me@example.com")).toMatch(/iam.gserviceaccount.com/);
  });
});

// ---------- a server's card: its sign-ins and projects ----------

const MINUTE = 60_000;
/** When the server in these tests turned Ready. */
const READY_AT = Date.UTC(2026, 11, 10, 9, 0);

const signedOut: ServerAccount = { status: "signed_out", login: null, signIn: null, problem: null };

function signedIn(login: string | null = null): ServerAccount {
  return { status: "signed_in", login, signIn: null, problem: null };
}

const waitingSignIn = {
  id: "sign-in-1",
  url: "https://github.com/login/device",
  code: "ABCD-1234",
  needsCode: false,
  expiresAt: READY_AT + 15 * MINUTE,
};
const pending: ServerAccount = {
  status: "pending",
  login: null,
  signIn: waitingSignIn,
  problem: null,
};

function project(over: Partial<ServerProject> = {}): ServerProject {
  return {
    path: "/home/factory/projects/acme/app",
    name: "app",
    repo: "acme/app",
    status: "ready",
    error: null,
    detail: null,
    managed: true,
    ...over,
  };
}

function failed(error: ServerProject["error"], detail: string | null = null): ServerProject {
  return project({ status: "error", error, detail });
}

function state(over: Partial<ServerState> = {}): ServerState {
  return {
    environmentId: "env-1",
    accounts: { github: signedOut, claude: signedOut, codex: signedOut },
    projects: [],
    projectsError: null,
    ...over,
  };
}

function ok(over: Partial<ServerState> = {}): ServerRead {
  return { reach: "ok", state: state(over) };
}

const old: ServerRead = { reach: "old", state: null };
const unreachable: ServerRead = { reach: "unreachable", state: null };

describe("readyRecently", () => {
  it("is true for less than 10 minutes after the server turned Ready", () => {
    expect(readyRecently(READY_AT, READY_AT)).toBe(true);
    expect(readyRecently(READY_AT, READY_AT + 10 * MINUTE - 1)).toBe(true);
    expect(readyRecently(READY_AT, READY_AT + 10 * MINUTE)).toBe(false);
  });

  it("is false when the time it turned Ready is not known", () => {
    expect(readyRecently(null, READY_AT)).toBe(false);
  });
});

describe("serverCardView", () => {
  const ready = { status: "ready" as ServerStatus, message: null, readyAt: READY_AT };
  const soon = READY_AT + 5 * MINUTE;
  const later = READY_AT + 11 * MINUTE;
  const view = (data: ServerRead | undefined, now: number, wasFailed = false) =>
    serverCardView(ready, { data, failed: wasFailed }, now);

  it("tells a stopped server's owner to start it", () => {
    expect(
      serverCardView(
        { status: "stopped", message: "Stopped by toan", readyAt: READY_AT },
        { data: ok(), failed: false },
        later,
      ),
    ).toEqual({
      kind: "message",
      text: "Stopped. Start it to work in your projects.",
      error: false,
    });
  });

  it("shows the server's own line while it is not Ready, in red for an error", () => {
    expect(
      serverCardView(
        { status: "setting_up", message: "Installing T3 Code", readyAt: null },
        { data: undefined, failed: false },
        soon,
      ),
    ).toEqual({ kind: "message", text: "Installing T3 Code", error: false });
    expect(
      serverCardView(
        { status: "error", message: "The machine did not start.", readyAt: null },
        { data: undefined, failed: false },
        soon,
      ),
    ).toEqual({ kind: "message", text: "The machine did not start.", error: true });
    expect(
      serverCardView(
        { status: "creating", message: null, readyAt: null },
        { data: undefined, failed: false },
        soon,
      ),
    ).toEqual({ kind: "message", text: null, error: false });
  });

  it("says it is checking until the first read lands", () => {
    expect(view(undefined, soon)).toEqual({ kind: "checking" });
    expect(view(undefined, later)).toEqual({ kind: "checking" });
  });

  it("shows the sign-ins and projects once the server gave them", () => {
    const read = ok();
    expect(view(read, later)).toEqual({ kind: "ok", state: read.state });
    // Old news stays on screen while a later read fails.
    expect(view(read, later, true)).toEqual({ kind: "ok", state: read.state });
  });

  it("says the server is updating for its first 10 Ready minutes", () => {
    expect(view(old, soon)).toEqual({ kind: "updating" });
    expect(view(unreachable, soon)).toEqual({ kind: "updating" });
    expect(view(undefined, soon, true)).toEqual({ kind: "updating" });
  });

  it("asks for a stop and start when the helper is still old after that", () => {
    expect(view(old, later)).toEqual({ kind: "old" });
  });

  it("says the server could not be reached after that", () => {
    expect(view(unreachable, later)).toEqual({ kind: "unreachable" });
    // A read that failed counts the same.
    expect(view(undefined, later, true)).toEqual({ kind: "unreachable" });
    expect(view({ reach: "ok", state: null }, later)).toEqual({ kind: "unreachable" });
  });

  it("does not wait for a server whose Ready time is unknown", () => {
    expect(serverCardView({ ...ready, readyAt: null }, { data: old, failed: false }, soon)).toEqual(
      { kind: "old" },
    );
  });

  it("has the design's sentence for each state", () => {
    expect(CARD_TEXT).toEqual({
      stopped: "Stopped. Start it to work in your projects.",
      checking: "Checking sign-ins and projects…",
      updating: "Updating this server. Sign-ins and projects show here in a few minutes.",
      old: "Stop this server, then start it, to turn on sign-ins and projects.",
      unreachable: "Could not reach this server.",
    });
  });
});

describe("keepState", () => {
  const read = ok({ accounts: { github: pending, claude: signedOut, codex: signedOut } });

  it("keeps the last good state while up to three reads in a row get no answer", () => {
    const first = keepState(read, unreachable);
    const second = keepState(first, unreachable);
    const third = keepState(second, unreachable);
    expect([first, second, third]).toEqual([
      { ...read, missed: 1 },
      { ...read, missed: 2 },
      { ...read, missed: 3 },
    ]);
    // The fourth says so.
    expect(keepState(third, unreachable)).toEqual(unreachable);
  });

  it("counts from one again after a good answer", () => {
    const good = keepState({ ...read, missed: 3 }, ok());
    expect(good).toEqual(ok());
    expect(keepState(good, unreachable)).toEqual({ ...ok(), missed: 1 });
  });

  it("takes every other answer as it is", () => {
    expect(keepState(undefined, read)).toEqual(read);
    expect(keepState(read, ok())).toEqual(ok());
    expect(keepState(read, old)).toEqual(old);
  });

  it("has nothing to keep for a server that has given no state", () => {
    for (const last of [undefined, old, unreachable]) {
      expect(keepState(last, unreachable)).toEqual(unreachable);
    }
  });
});

describe("stateRefetchMs", () => {
  const soon = READY_AT + 5 * MINUTE;
  const later = READY_AT + 11 * MINUTE;

  it("reads again every 3 seconds while a sign-in waits for the person", () => {
    for (const kind of ACCOUNT_KINDS) {
      const read = ok({ accounts: { ...state().accounts, [kind]: pending } });
      expect(stateRefetchMs(read, READY_AT, later)).toBe(3000);
    }
  });

  it("reads again every 3 seconds while a repo is cloning", () => {
    const read = ok({ projects: [project(), project({ path: "/p/b", status: "cloning" })] });
    expect(stateRefetchMs(read, READY_AT, later)).toBe(3000);
  });

  it("reads again every 3 seconds after a read that got no answer", () => {
    expect(stateRefetchMs({ ...ok(), missed: 1 }, READY_AT, later)).toBe(3000);
    expect(stateRefetchMs({ ...ok(), missed: 3 }, READY_AT, later)).toBe(3000);
  });

  it("reads again every 10 seconds while T3 Code has not given its project list", () => {
    for (const projectsError of ["starting", "unavailable"] as const) {
      // Also on a server that has run for days: the helper's own key for T3 Code runs out.
      for (const now of [soon, later]) {
        expect(stateRefetchMs(ok({ projectsError }), READY_AT, now)).toBe(10_000);
      }
      const accounts = { ...state().accounts, claude: pending };
      expect(stateRefetchMs(ok({ projectsError, accounts }), READY_AT, later)).toBe(3000);
    }
  });

  it("stops once nothing is under way, even on a server that just turned Ready", () => {
    const read = ok({
      accounts: { github: signedIn("toan"), claude: signedOut, codex: signedIn() },
      projects: [project(), failed("network")],
    });
    expect(stateRefetchMs(read, READY_AT, soon)).toBe(false);
    expect(stateRefetchMs(read, READY_AT, later)).toBe(false);
  });

  it("reads again every 10 seconds while a server that just turned Ready gives no state", () => {
    expect(stateRefetchMs(old, READY_AT, soon)).toBe(10_000);
    expect(stateRefetchMs(unreachable, READY_AT, soon)).toBe(10_000);
    // Nothing read yet, or the read failed.
    expect(stateRefetchMs(undefined, READY_AT, soon)).toBe(10_000);
  });

  it("stops 10 minutes after the server turned Ready", () => {
    expect(stateRefetchMs(old, READY_AT, later)).toBe(false);
    expect(stateRefetchMs(unreachable, READY_AT, later)).toBe(false);
    expect(stateRefetchMs(undefined, READY_AT, later)).toBe(false);
    expect(stateRefetchMs(unreachable, null, soon)).toBe(false);
  });
});

describe("withAccount, withProject and withoutFailedClone", () => {
  it("replaces one account and keeps the rest", () => {
    const read = ok({ projects: [project()] });
    const next = withAccount(read, "claude", signedIn());
    expect(next.state?.accounts).toEqual({
      github: signedOut,
      claude: signedIn(),
      codex: signedOut,
    });
    expect(next.state?.projects).toBe(read.state?.projects);
    expect(read.state?.accounts.claude).toBe(signedOut);
  });

  it("adds a new project as the last row", () => {
    const cloning = project({ path: "/p/new", repo: "acme/new", name: "new", status: "cloning" });
    const next = withProject(ok({ projects: [project()] }), cloning);
    expect(next.state?.projects).toEqual([project(), cloning]);
  });

  it("replaces the row of the same folder", () => {
    const again = project({ status: "cloning" });
    const next = withProject(
      ok({ projects: [failed("network"), project({ path: "/p/b" })] }),
      again,
    );
    expect(next.state?.projects).toEqual([again, project({ path: "/p/b" })]);
  });

  it("drops the failed clone of a dismissed repo, and nothing else", () => {
    const missing = project({
      path: "/p/gone",
      status: "error",
      error: "failed",
      detail: "The folder is missing on the server.",
    });
    const other = project({ path: "/p/other", repo: "acme/other", status: "error", error: "t3" });
    const read = ok({
      projects: [project({ path: "/p/ready" }), failed("network"), missing, other],
    });
    expect(withoutFailedClone(read, "Acme/App").state?.projects).toEqual([
      project({ path: "/p/ready" }),
      missing,
      other,
    ]);
  });

  it("leaves a read without a state alone", () => {
    expect(withAccount(old, "github", signedIn("toan"))).toBe(old);
    expect(withProject(unreachable, project())).toBe(unreachable);
    expect(withoutFailedClone(old, "acme/app")).toBe(old);
  });
});

describe("accountStatusText and accountAction", () => {
  it("says who is signed in, when the server knows", () => {
    expect(accountStatusText(signedIn("toan"))).toBe("Signed in as toan");
    expect(accountStatusText(signedIn())).toBe("Signed in");
    expect(accountStatusText(signedOut)).toBe("Not signed in");
    expect(accountStatusText(pending)).toBe("Waiting for you to finish");
  });

  it("offers Sign in, Continue or Sign out", () => {
    expect(accountAction(signedOut)).toBe("sign_in");
    expect(accountAction({ ...signedOut, problem: "expired" })).toBe("sign_in");
    expect(accountAction(pending)).toBe("continue");
    expect(accountAction(signedIn("toan"))).toBe("sign_out");
  });

  it("names the three accounts", () => {
    expect(ACCOUNT_KINDS).toEqual(["github", "claude", "codex"]);
    expect(ACCOUNT_NAME).toEqual({ github: "GitHub", claude: "Claude Code", codex: "Codex" });
  });
});

describe("agentSignedIn", () => {
  const accounts = (claude: ServerAccount, codex: ServerAccount) =>
    state({ accounts: { github: signedIn("toan"), claude, codex } });

  it("needs Claude Code or Codex; one is enough", () => {
    expect(agentSignedIn(accounts(signedIn(), signedOut))).toBe(true);
    expect(agentSignedIn(accounts(signedOut, signedIn()))).toBe(true);
    expect(agentSignedIn(accounts(signedIn(), signedIn()))).toBe(true);
  });

  it("does not count GitHub, or a sign-in that is still waiting", () => {
    expect(agentSignedIn(accounts(signedOut, signedOut))).toBe(false);
    expect(agentSignedIn(accounts(pending, signedOut))).toBe(false);
  });
});

describe("the sign-in dialog's words", () => {
  it("has a title, a note and two steps for each kind", () => {
    expect(SIGN_IN_TEXT.github).toEqual({
      title: "Sign in to GitHub",
      note: "This signs this server in to GitHub as you. Coding agents and terminals on this server can then read and change every repo your GitHub account can reach, until you sign out.",
      code: "Copy this code",
      open: "Open GitHub and paste it",
      openButton: "Open GitHub",
      after: "GitHub will ask you to authorize GitHub CLI. That is the tool on your server.",
      waiting: "Waiting for GitHub…",
    });
    expect(SIGN_IN_TEXT.codex).toEqual({
      title: "Sign in to Codex",
      note: "This signs this server in to Codex as you. Coding agents on this server then use your ChatGPT plan.",
      code: "Copy this code",
      open: "Open the Codex sign-in page, sign in with ChatGPT, and enter the code",
      openButton: "Open sign-in page",
      after:
        "ChatGPT takes the code only when device code sign-in is turned on in its security settings. In a company workspace, an admin turns it on. If it was off, cancel here and sign in again.",
      waiting: "Waiting for Codex…",
    });
    expect(SIGN_IN_TEXT.claude).toEqual({
      title: "Sign in to Claude Code",
      note: "This signs this server in to Claude Code as you. Coding agents on this server then use your Claude plan.",
      code: "Paste the code it shows you",
      open: "Open the Claude sign-in page and sign in",
      openButton: "Open sign-in page",
      after: null,
      waiting: null,
    });
  });

  it("says who signed in only for GitHub", () => {
    expect(signedInText("github", "toan")).toBe("Signed in to GitHub as toan");
    expect(signedInText("github", null)).toBe("Signed in to GitHub");
    expect(signedInText("codex", "toan@example.com")).toBe("Signed in to Codex");
    expect(signedInText("claude", null)).toBe("Signed in to Claude Code");
  });

  it("says when a sign-out did not work", () => {
    expect(signOutFailedText("claude")).toBe("Could not sign out of Claude Code. Try again.");
  });
});

describe("checkPastedCode", () => {
  it("takes the whole code, without the space around it", () => {
    expect(checkPastedCode("  abcDEF123#stateXYZ\n")).toEqual({
      ok: true,
      code: "abcDEF123#stateXYZ",
    });
  });

  it("says, in the backend's words, when it cannot be the whole code", () => {
    const problem = {
      ok: false,
      problem:
        "That does not look like the full code. Copy all of it, including the # in the middle.",
    };
    expect(checkPastedCode("")).toEqual(problem);
    expect(checkPastedCode("abcDEF123")).toEqual(problem);
    expect(checkPastedCode("abc def#ghi")).toEqual(problem);
    expect(checkPastedCode("#ghi")).toEqual(problem);
    expect(checkPastedCode(`${"a".repeat(1024)}#b`)).toEqual(problem);
  });
});

describe("signInProblem", () => {
  it("has a sentence and a button for each way a sign-in ends without working", () => {
    expect(signInProblem("expired")).toEqual({
      text: "This code expired.",
      action: "Get a new code",
    });
    expect(signInProblem("failed")).toEqual({
      text: "The sign-in did not finish.",
      action: "Try again",
    });
    expect(signInProblem("stopped")).toEqual({
      text: "The sign-in did not finish.",
      action: "Try again",
    });
    expect(signInProblem("bad_code")).toEqual({
      text: "That code did not work.",
      action: "Start again",
    });
  });

  it("says nothing without a problem, or for a failed sign-out", () => {
    expect(signInProblem(null)).toBeNull();
    expect(signInProblem("logout_failed")).toBeNull();
  });
});

describe("signInStep", () => {
  const idle = { starting: false, error: null };

  it("is done once the account is signed in, whatever else is going on", () => {
    expect(signInStep(signedIn("toan"), idle)).toEqual({ kind: "done" });
    expect(signInStep(signedIn(), { starting: true, error: "x" })).toEqual({ kind: "done" });
  });

  it("is starting while the server is asked for a link and a code", () => {
    expect(signInStep(signedOut, { starting: true, error: null })).toEqual({ kind: "starting" });
    expect(
      signInStep({ ...signedOut, problem: "expired" }, { starting: true, error: null }),
    ).toEqual({ kind: "starting" });
  });

  it("shows the steps while the sign-in waits for the person", () => {
    const waiting = {
      kind: "waiting",
      signIn: waitingSignIn,
      link: "https://github.com/login/device",
    };
    expect(signInStep(pending, idle)).toEqual(waiting);
    // An earlier start failed, then the state showed a sign-in that waits.
    expect(signInStep(pending, { starting: false, error: "x" })).toEqual(waiting);
  });

  it("never offers a link that is not https", () => {
    const account = { ...pending, signIn: { ...waitingSignIn, url: "javascript:alert(1)" } };
    expect(signInStep(account, idle)).toEqual({
      kind: "problem",
      text: "The sign-in did not finish.",
      action: "Try again",
    });
  });

  it("shows why a sign-in could not be started, with Try again", () => {
    expect(
      signInStep(signedOut, {
        starting: false,
        error: "The server did not answer. Try again in a moment.",
      }),
    ).toEqual({
      kind: "problem",
      text: "The server did not answer. Try again in a moment.",
      action: "Try again",
    });
  });

  it("shows how the last sign-in ended", () => {
    expect(signInStep({ ...signedOut, problem: "expired" }, idle)).toEqual({
      kind: "problem",
      text: "This code expired.",
      action: "Get a new code",
    });
    expect(signInStep({ ...signedOut, problem: "bad_code" }, idle)).toEqual({
      kind: "problem",
      text: "That code did not work.",
      action: "Start again",
    });
  });

  it("is idle when the account is signed out and nothing waits", () => {
    expect(signInStep(signedOut, idle)).toEqual({ kind: "idle" });
    expect(signInStep({ ...signedOut, problem: "logout_failed" }, idle)).toEqual({ kind: "idle" });
  });
});

describe("signInLink", () => {
  it("takes an https address as it is", () => {
    expect(signInLink("https://github.com/login/device")).toBe("https://github.com/login/device");
    expect(signInLink("https://claude.ai/oauth/authorize?code=true&state=abc")).toBe(
      "https://claude.ai/oauth/authorize?code=true&state=abc",
    );
  });

  it("takes nothing else", () => {
    expect(signInLink("http://github.com/login/device")).toBeNull();
    expect(signInLink("javascript:alert(1)")).toBeNull();
    expect(signInLink("data:text/html,hi")).toBeNull();
    expect(signInLink("/login/device")).toBeNull();
    expect(signInLink("")).toBeNull();
  });
});

describe("a project's words and buttons", () => {
  it("is named by its repo, or by its folder without one", () => {
    expect(projectLabel(project())).toBe("acme/app");
    expect(projectLabel(project({ repo: null, path: "/home/factory/scratch" }))).toBe(
      "/home/factory/scratch",
    );
  });

  it("says why a clone failed", () => {
    // Signed in now: the clone may have run before that, so it does not say toan was refused.
    expect(projectErrorText(failed("not_found_or_private"), signedIn("toan"))).toBe(
      "The server could not open acme/app on GitHub. Try again. If it fails again, check the name, or ask for access for toan.",
    );
    expect(projectErrorText(failed("not_found_or_private"), signedIn())).toBe(
      "The server could not open acme/app on GitHub. Try again. If it fails again, check the name, or ask for access for your account.",
    );
    expect(projectErrorText(failed("not_found_or_private"), signedOut)).toBe(
      "This repo is private, or it does not exist. Sign in to GitHub first.",
    );
    expect(projectErrorText(failed("not_found_or_private"), pending)).toBe(
      "This repo is private, or it does not exist. Sign in to GitHub first.",
    );
    expect(projectErrorText(failed("disk_full"), signedOut)).toBe(
      "The server's disk is full. Free up space on it in T3 Code and try again, or add another server.",
    );
    expect(projectErrorText(failed("network"), signedOut)).toBe(
      "The server could not reach GitHub. Try again.",
    );
    expect(projectErrorText(failed("stopped"), signedOut)).toBe(
      "The server restarted while cloning. Try again.",
    );
    expect(projectErrorText(failed("t3"), signedOut)).toBe(
      "T3 Code did not take the project. Try again.",
    );
    expect(projectErrorText(failed("failed", "fatal: early EOF"), signedOut)).toBe(
      "Cloning failed: fatal: early EOF",
    );
    expect(projectErrorText(failed("failed"), signedOut)).toBe("Cloning failed.");
  });

  it("says a missing folder as it is: nothing was cloned", () => {
    expect(
      projectErrorText(failed("failed", "The folder is missing on the server."), signedOut),
    ).toBe("The folder is missing on the server.");
  });

  it("has no error text for a project that is ready or cloning", () => {
    expect(projectErrorText(project(), signedOut)).toBeNull();
    expect(projectErrorText(project({ status: "cloning" }), signedOut)).toBeNull();
  });

  it("gives a ready project New session, and a failed clone Try again and Dismiss", () => {
    expect(projectActions(project())).toEqual({ newSession: true, retry: false, dismiss: false });
    expect(projectActions(project({ status: "cloning" }))).toEqual({
      newSession: false,
      retry: false,
      dismiss: false,
    });
    expect(projectActions(failed("network"))).toEqual({
      newSession: false,
      retry: true,
      dismiss: true,
    });
  });

  it("cannot dismiss a project T3 Code lists whose folder is gone, only clone it again", () => {
    expect(projectActions(failed("failed", "The folder is missing on the server."))).toEqual({
      newSession: false,
      retry: true,
      dismiss: false,
    });
  });

  it("has no buttons for a failed project without a repo", () => {
    expect(projectActions(project({ repo: null, status: "error", error: "failed" }))).toEqual({
      newSession: false,
      retry: false,
      dismiss: false,
    });
  });

  it("says when T3 Code did not give the list", () => {
    expect(projectsErrorText("starting")).toBe("T3 Code is still starting on this server.");
    expect(projectsErrorText("unavailable")).toBe(
      "T3 Code is not answering on this server. This list may be out of date.",
    );
    expect(projectsErrorText(null)).toBeNull();
  });
});

describe("parseRepo", () => {
  it("takes owner/name", () => {
    expect(parseRepo("acme/app")).toBe("acme/app");
    expect(parseRepo("  BirdWatchOS/factory  ")).toBe("BirdWatchOS/factory");
    expect(parseRepo("a-b/c.d_e-f")).toBe("a-b/c.d_e-f");
    expect(parseRepo("acme/app.git")).toBe("acme/app");
  });

  it("takes a github.com address", () => {
    expect(parseRepo("https://github.com/acme/app")).toBe("acme/app");
    expect(parseRepo("https://github.com/acme/app/")).toBe("acme/app");
    expect(parseRepo("https://github.com/acme/app.git")).toBe("acme/app");
    expect(parseRepo("http://github.com/acme/app")).toBe("acme/app");
    expect(parseRepo("https://www.github.com/acme/app")).toBe("acme/app");
    expect(parseRepo("github.com/acme/app")).toBe("acme/app");
    expect(parseRepo("HTTPS://GitHub.com/Acme/App")).toBe("Acme/App");
  });

  it("takes the address of a page inside a repo", () => {
    expect(parseRepo("https://github.com/acme/app/tree/main/src")).toBe("acme/app");
    expect(parseRepo("https://github.com/acme/app/pull/12#issuecomment-1")).toBe("acme/app");
    expect(parseRepo("https://github.com/acme/app?tab=readme-ov-file")).toBe("acme/app");
    expect(parseRepo("https://github.com/acme/app#readme")).toBe("acme/app");
  });

  it("takes a clone address", () => {
    expect(parseRepo("git@github.com:acme/app.git")).toBe("acme/app");
    expect(parseRepo("ssh://git@github.com/acme/app.git")).toBe("acme/app");
  });

  it("has the backend's sentence for text that names no repo", () => {
    expect(REPO_PROBLEM).toBe("A repo looks like owner/name.");
  });

  it("takes nothing else", () => {
    expect(parseRepo("")).toBeNull();
    expect(parseRepo("app")).toBeNull();
    expect(parseRepo("acme/")).toBeNull();
    expect(parseRepo("/app")).toBeNull();
    expect(parseRepo("acme/app/extra")).toBeNull();
    expect(parseRepo("acme app/repo")).toBeNull();
    expect(parseRepo("-acme/app")).toBeNull();
    expect(parseRepo("acme/..")).toBeNull();
    expect(parseRepo("https://github.com/acme")).toBeNull();
    expect(parseRepo("https://github.com/")).toBeNull();
    expect(parseRepo("https://gitlab.com/acme/app")).toBeNull();
    expect(parseRepo("https://github.com.evil.example/acme/app")).toBeNull();
    expect(parseRepo("https://evil.example/github.com/acme/app")).toBeNull();
    expect(parseRepo("https://github.com/acme/app and more")).toBeNull();
  });
});

describe("filterRepos, repoToAdd and isAdded", () => {
  // Most recently pushed first, as the backend gives them.
  const repos = [
    { repo: "acme/web-app" },
    { repo: "toan/dotfiles" },
    { repo: "acme/app" },
    { repo: "BirdWatchOS/factory" },
  ];
  const names = (text: string) => filterRepos(repos, text).map((each) => each.repo);

  it("lists every repo for an empty box", () => {
    expect(names("")).toEqual(repos.map((each) => each.repo));
    expect(names("   ")).toEqual(repos.map((each) => each.repo));
  });

  it("keeps the repos whose name contains the text, in the order they came", () => {
    expect(names("app")).toEqual(["acme/web-app", "acme/app"]);
    expect(names("ACME")).toEqual(["acme/web-app", "acme/app"]);
    expect(names("birdwatchos/fac")).toEqual(["BirdWatchOS/factory"]);
    expect(names("nothing-like-it")).toEqual([]);
  });

  it("searches a pasted address by its owner/name", () => {
    expect(names("https://github.com/acme/app")).toEqual(["acme/app"]);
    expect(names("git@github.com:toan/dotfiles.git")).toEqual(["toan/dotfiles"]);
  });

  it("does not change the list it was given", () => {
    const before = [...repos];
    filterRepos(repos, "app");
    expect(repos).toEqual(before);
  });

  it("offers to add a repo the list does not have", () => {
    expect(repoToAdd(repos, "octo/cat")).toBe("octo/cat");
    expect(repoToAdd(repos, "https://github.com/octo/cat/issues/3")).toBe("octo/cat");
    expect(repoToAdd([], "acme/app")).toBe("acme/app");
  });

  it("offers nothing for a repo in the list, or for text that names no repo", () => {
    expect(repoToAdd(repos, "acme/app")).toBeNull();
    expect(repoToAdd(repos, "ACME/APP")).toBeNull();
    expect(repoToAdd(repos, "https://github.com/birdwatchos/factory")).toBeNull();
    expect(repoToAdd(repos, "app")).toBeNull();
    expect(repoToAdd(repos, "")).toBeNull();
  });

  it("marks a repo that is a project already, ready or cloning", () => {
    const projects = [
      project({ repo: "acme/app" }),
      project({ path: "/p/web", repo: "acme/web-app", status: "cloning" }),
      project({ path: "/p/dot", repo: "toan/dotfiles", status: "error", error: "network" }),
      project({ path: "/p/none", repo: null }),
    ];
    expect(isAdded(projects, "acme/app")).toBe(true);
    expect(isAdded(projects, "Acme/App")).toBe(true);
    expect(isAdded(projects, "acme/web-app")).toBe(true);
    // A failed clone can be picked again.
    expect(isAdded(projects, "toan/dotfiles")).toBe(false);
    expect(isAdded(projects, "octo/cat")).toBe(false);
  });
});

describe("openNote", () => {
  it("is stored under the key T3 Code reads", () => {
    expect(OPEN_NOTE_KEY).toBe("factory:code:open");
  });

  it("names the server, the project's folder and its repo for New session", () => {
    expect(
      openNote({
        host: "https://34.1.2.3",
        environmentId: "env-1",
        server: "toan-1",
        project: project(),
        now: 1_765_357_200_000,
      }),
    ).toBe(
      '{"v":1,"host":"https://34.1.2.3","environmentId":"env-1","folder":"/home/factory/projects/acme/app","server":"toan-1","title":"acme/app","at":1765357200000}',
    );
  });

  it("uses the project's name as the title when it has no repo", () => {
    const note = JSON.parse(
      openNote({
        host: "https://34.1.2.3",
        environmentId: "env-1",
        server: "toan-1",
        project: project({ repo: null, name: "Scratch", path: "/home/factory/scratch" }),
        now: 5,
      }),
    );
    expect(note).toMatchObject({ folder: "/home/factory/scratch", title: "Scratch" });
  });

  it("names no project for Open Code", () => {
    expect(
      JSON.parse(
        openNote({
          host: "https://34.1.2.3",
          environmentId: "env-1",
          server: "toan-1",
          project: null,
          now: 5,
        }),
      ),
    ).toEqual({
      v: 1,
      host: "https://34.1.2.3",
      environmentId: "env-1",
      folder: null,
      server: "toan-1",
      title: null,
      at: 5,
    });
  });

  it("sends null when T3 Code's id for the server is not known", () => {
    const withId = (environmentId: string | null) =>
      JSON.parse(
        openNote({
          host: "https://34.1.2.3",
          environmentId,
          server: "toan-1",
          project: null,
          now: 5,
        }),
      ).environmentId;
    expect(withId(null)).toBeNull();
    expect(withId("")).toBeNull();
    expect(withId("  ")).toBeNull();
    expect(withId("env-1")).toBe("env-1");
  });
});

describe("what T3 Code is told in the browser", () => {
  // A token as getToken returns it: header, payload and signature, each base64url.
  const base64url = (text: string) =>
    btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const token = (payload: unknown) =>
    [base64url('{"alg":"RS256"}'), base64url(JSON.stringify(payload)), "signature"].join(".");

  it("uses the names T3 Code reads", () => {
    expect(CODE_PERSON_COOKIE).toBe("factory_code_person");
    expect(CODE_SIGNED_OUT_KEY).toBe("factory:code:signed-out");
    expect(DELETED_SERVERS_KEY).toBe("factory:code:forget");
    expect(OWN_SERVERS_KEY).toBe("factory:code:servers");
  });

  it("names the token's person in a cookie for /code that T3 Code can read", () => {
    expect(codePersonCookie(token({ sub: "k57abc", sessionId: "s1", iat: 1 }))).toBe(
      "factory_code_person=k57abc; Path=/code; Secure; SameSite=Strict",
    );
  });

  it("reads a payload whose base64url has - and _, and encodes the id", () => {
    // The ?, > and ~ in it give a base64 with + and /, so its base64url has - and _ in it.
    const sub = "id ??> ??~ ;";
    expect(base64url(JSON.stringify({ sub }))).toMatch(/[-_]/);
    expect(codePersonCookie(token({ sub }))).toBe(
      `factory_code_person=${encodeURIComponent(sub)}; Path=/code; Secure; SameSite=Strict`,
    );
  });

  it("sets no cookie for a token without a person", () => {
    expect(codePersonCookie(token({ iat: 1 }))).toBeNull();
    expect(codePersonCookie(token({ sub: "" }))).toBeNull();
    expect(codePersonCookie(token({ sub: 7 }))).toBeNull();
    expect(codePersonCookie("not-a-token")).toBeNull();
    expect(codePersonCookie("a.%%%.c")).toBeNull();
    expect(codePersonCookie(`a.${base64url("not json")}.c`)).toBeNull();
  });

  it("adds a deleted server to the notes, newest last", () => {
    const first = withDeletedServer(null, { url: "https://34.1.2.3", environmentId: "env-1" }, 5);
    expect(first).toBe('[{"v":1,"url":"https://34.1.2.3","environmentId":"env-1","at":5}]');
    expect(
      JSON.parse(withDeletedServer(first, { url: "https://34.1.2.4", environmentId: null }, 6)),
    ).toEqual([
      { v: 1, url: "https://34.1.2.3", environmentId: "env-1", at: 5 },
      { v: 1, url: "https://34.1.2.4", environmentId: null, at: 6 },
    ]);
  });

  it("sends null when T3 Code's id is not known, and starts over from anything but a list", () => {
    for (const stored of ["not json", "{}", "null"]) {
      expect(
        JSON.parse(withDeletedServer(stored, { url: "https://34.1.2.3", environmentId: " " }, 5)),
      ).toEqual([{ v: 1, url: "https://34.1.2.3", environmentId: null, at: 5 }]);
    }
  });

  it("keeps the newest 20 notes", () => {
    let stored: string | null = null;
    for (let at = 1; at <= 25; at += 1) {
      stored = withDeletedServer(stored, { url: `https://34.1.2.${at}`, environmentId: null }, at);
    }
    const notes = JSON.parse(stored ?? "[]") as { at: number }[];
    expect(notes.map((note) => note.at)).toEqual(Array.from({ length: 20 }, (_, i) => i + 6));
  });

  // localStorage as a Map, and one that is blocked or full.
  const memory = () => {
    const items = new Map<string, string>();
    const storage = () => ({
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    });
    return { items, storage };
  };
  const blocked = () => {
    throw new Error("SecurityError");
  };
  const full = () => ({
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  });

  it("leaves the sign-out note, and lets blocked storage be", () => {
    const { items, storage } = memory();
    noteSignedOut(storage, 7);
    expect(items.get(CODE_SIGNED_OUT_KEY)).toBe("7");
    expect(() => noteSignedOut(blocked, 7)).not.toThrow();
    expect(() => noteSignedOut(full, 7)).not.toThrow();
  });

  const row = (mine: boolean, url: string | null = "https://34.1.2.3"): CodeServerRow => ({
    id: "server-1" as CodeServerRow["id"],
    name: "toan-1",
    owner: mine ? "user:toan" : "user:avery",
    mine,
    status: "ready",
    message: null,
    url,
    machineType: "e2-standard-2",
    diskGb: 100,
    zone: "us-central1-a",
    cloudAccount: "Main",
    createdAt: 1,
    readyAt: 2,
  });

  it("notes a deleted server of your own only", () => {
    const { items, storage } = memory();
    noteDeletedServer(storage, row(false), "env-1", 5);
    noteDeletedServer(storage, row(true, null), "env-1", 5);
    expect(items.size).toBe(0);
    noteDeletedServer(storage, row(true), "env-1", 5);
    expect(JSON.parse(items.get(DELETED_SERVERS_KEY) ?? "[]")).toEqual([
      { v: 1, url: "https://34.1.2.3", environmentId: "env-1", at: 5 },
    ]);
    expect(() => noteDeletedServer(blocked, row(true), "env-1", 5)).not.toThrow();
    expect(() => noteDeletedServer(full, row(true), "env-1", 5)).not.toThrow();
  });

  it("reads T3 Code's id before the delete, and notes the server only once the delete worked", () => {
    const { items, storage } = memory();
    // The delete moves the server out of Ready at once, and its card then drops the state.
    let deleting = false;
    let worked: () => void = () => {};
    deleteServer(row(true), {
      environmentId: () => (deleting ? null : "env-1"),
      remove: (onSuccess) => {
        deleting = true;
        worked = onSuccess;
      },
      storage,
    });
    expect(items.size).toBe(0);
    worked();
    expect(JSON.parse(items.get(DELETED_SERVERS_KEY) ?? "[]")).toMatchObject([
      { url: "https://34.1.2.3", environmentId: "env-1" },
    ]);
  });

  it("leaves no note when the delete fails", () => {
    const { items, storage } = memory();
    deleteServer(row(true), { environmentId: () => "env-1", remove: () => {}, storage });
    expect(items.size).toBe(0);
  });

  it("lists the addresses of your own servers for T3 Code", () => {
    const servers = [row(true), row(false, "https://34.1.2.9"), row(true, null)];
    expect(ownServersList(servers)).toBe('[{"v":1,"url":"https://34.1.2.3"}]');
    expect(ownServersList([])).toBe("[]");
    const { items, storage } = memory();
    noteOwnServers(storage, servers);
    expect(items.get(OWN_SERVERS_KEY)).toBe('[{"v":1,"url":"https://34.1.2.3"}]');
    expect(() => noteOwnServers(blocked, servers)).not.toThrow();
    expect(() => noteOwnServers(full, servers)).not.toThrow();
  });
});
