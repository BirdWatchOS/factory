/**
 * The generic sign-in driver: runs a harness's own sign-in on the machine to make a subscription
 * login (the subscription auth method), and reads the login's status. The harness's parts come in
 * a HarnessLogin (claude-code/login.ts for Claude Code).
 *
 * The sign-in runs as agent, with a small env and stdio pipes. It prints the model provider's
 * sign-in URL; the person opens it, signs in and pastes the code the page shows; the code reaches
 * the sign-in's stdin. The subscription login stays on the machine: nothing here reads it.
 *
 * Never log stdout lines, the URL or the code.
 */
import type { HarnessLogin, HarnessLoginStatus } from "../generic/login.ts";
import { SIGN_IN_CODE_PATTERN, type SignInState } from "../machine/protocol.ts";
import { AGENT_CONFIG_DIR, AGENT_HOME, AGENT_PATH } from "./env.ts";
import type { Exec } from "./units.ts";

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** The parts of a child process the sign-in uses (Node's ChildProcess, adapted in main.ts). */
export interface ChildLike {
  onStdout(listener: (text: string) => void): void;
  onExit(listener: (code: number | null) => void): void;
  /** The program could not be started. */
  onError(listener: (error: Error) => void): void;
  /** Writes to stdin, which stays open. */
  write(text: string): void;
  /** SIGKILL. */
  kill(): void;
}

export type SpawnAs = (
  file: string,
  args: readonly string[],
  options: { uid: number; gid: number; env: Record<string, string>; cwd: string },
) => ChildLike;

export type SignInStep = SignInState["state"];

export interface SignInUpdate {
  loginId: string;
  state: SignInStep;
  url?: string;
  message?: string;
  /** With done: the new login's status. */
  status?: HarnessLoginStatus;
}

export interface SignInDeps {
  login: HarnessLogin;
  spawn: SpawnAs;
  exec: Exec;
  clock: Clock;
  /** The agent user's uid and gid. */
  agent: { uid: number; gid: number };
  /** process.arch. */
  arch: string;
  onState(update: SignInUpdate): void;
  log(line: string): void;
}

export interface SignIn {
  /** Starts a sign-in with the harness in runnerDir. An older one still running is killed. */
  start(loginId: string, runnerDir: string): void;
  /** Writes the code to the sign-in waiting for it. False when none is waiting for this loginId. */
  submit(loginId: string, code: string): boolean;
  /** Kills a sign-in that has not ended, without writing a state. */
  cancel(): void;
  current(): { loginId: string; state: SignInStep } | null;
  /** Whether a sign-in has started and not ended. */
  running(): boolean;
  /**
   * The login's status from the harness's status command, run as agent. Cached for
   * STATUS_CACHE_MS unless fresh. Null when it could not be read.
   */
  readStatus(runnerDir: string, options?: { fresh?: boolean }): Promise<HarnessLoginStatus | null>;
}

export const URL_WAIT_MS = 60_000;
export const CODE_WAIT_MS = 600_000;
/** How long the harness may take to check a code before the sign-in is given up. */
export const CHECK_WAIT_MS = 120_000;
export const STATUS_CACHE_MS = 60_000;
const STATUS_TIMEOUT_MS = 30_000;
const STDOUT_MAX = 65_536;
const FINAL = new Set<SignInStep>(["done", "failed", "expired"]);

export const SIGN_IN_MESSAGES = {
  noUrl: "The sign-in page did not appear. Start the sign-in again.",
  notStarted: "Claude Code's sign-in could not start on the machine. Start the sign-in again.",
  stopped: "The sign-in stopped before it finished. Start the sign-in again.",
  rejected: "That code was not accepted. Start the sign-in again.",
  notSaved: "The sign-in ended, but no login was saved. Start the sign-in again.",
  slow: "The sign-in did not finish. Start the sign-in again.",
  expired: "No code arrived within 10 minutes. Start the sign-in again.",
} as const;

export function isFinalSignIn(state: SignInStep): boolean {
  return FINAL.has(state);
}

interface Attempt {
  loginId: string;
  runnerDir: string;
  state: SignInStep;
  child: ChildLike | null;
  alive: boolean;
  stdout: string;
  timer: unknown;
}

export function createSignIn(deps: SignInDeps): SignIn {
  const { login, clock } = deps;
  const baseEnv = { HOME: AGENT_HOME, CLAUDE_CONFIG_DIR: AGENT_CONFIG_DIR, PATH: AGENT_PATH };
  let attempt: Attempt | null = null;
  let cache: { at: number; status: HarnessLoginStatus } | null = null;

  function clearTimer(a: Attempt): void {
    if (a.timer !== null) clock.clearTimeout(a.timer);
    a.timer = null;
  }

  function setTimer(a: Attempt, ms: number, fn: () => void): void {
    clearTimer(a);
    a.timer = clock.setTimeout(fn, ms);
  }

  function kill(a: Attempt): void {
    clearTimer(a);
    if (a.alive) a.child?.kill();
  }

  function move(a: Attempt, update: Omit<SignInUpdate, "loginId">): void {
    if (a !== attempt || isFinalSignIn(a.state)) return;
    a.state = update.state;
    deps.log(`sign-in ${a.loginId}: ${update.state}`);
    deps.onState({ loginId: a.loginId, ...update });
  }

  function end(a: Attempt, state: "failed" | "expired", message: string): void {
    move(a, { state, message });
    kill(a);
  }

  function onData(a: Attempt, text: string): void {
    if (a !== attempt || a.state !== "starting") return;
    a.stdout = (a.stdout + text).slice(-STDOUT_MAX);
    // Only whole lines: the URL may arrive in pieces.
    const url = login.findSignInUrl(a.stdout.slice(0, a.stdout.lastIndexOf("\n") + 1));
    if (!url) return;
    a.stdout = "";
    move(a, { state: "waiting_for_code", url });
    setTimer(a, CODE_WAIT_MS, () => end(a, "expired", SIGN_IN_MESSAGES.expired));
  }

  async function onExit(a: Attempt, code: number | null): Promise<void> {
    a.alive = false;
    clearTimer(a);
    if (a !== attempt || isFinalSignIn(a.state)) return;
    if (code !== 0) {
      const message = a.state === "checking" ? SIGN_IN_MESSAGES.rejected : SIGN_IN_MESSAGES.stopped;
      move(a, { state: "failed", message });
      return;
    }
    const status = await readStatus(a.runnerDir, { fresh: true });
    if (status?.loggedIn) move(a, { state: "done", status });
    else move(a, { state: "failed", message: SIGN_IN_MESSAGES.notSaved });
  }

  async function readStatus(
    runnerDir: string,
    options: { fresh?: boolean } = {},
  ): Promise<HarnessLoginStatus | null> {
    const now = clock.now();
    if (!options.fresh && cache && now - cache.at < STATUS_CACHE_MS) return cache.status;
    const result = await deps.exec(login.binary(runnerDir, deps.arch), login.statusArgs, {
      uid: deps.agent.uid,
      gid: deps.agent.gid,
      env: baseEnv,
      cwd: AGENT_HOME,
      timeoutMs: STATUS_TIMEOUT_MS,
    });
    // Exit 0 means signed in and 1 signed out; both print the status as JSON.
    if (result.code !== 0 && result.code !== 1) return null;
    let json: unknown;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      return null;
    }
    const status = login.parseStatus(json);
    if (!status) return null;
    cache = { at: clock.now(), status };
    return status;
  }

  return {
    start(loginId, runnerDir) {
      const previous = attempt;
      const a: Attempt = {
        loginId,
        runnerDir,
        state: "starting",
        child: null,
        alive: false,
        stdout: "",
        timer: null,
      };
      attempt = a;
      if (previous && !isFinalSignIn(previous.state)) kill(previous);
      deps.log(`sign-in ${loginId}: starting`);
      deps.onState({ loginId, state: "starting" });
      try {
        a.child = deps.spawn(login.binary(runnerDir, deps.arch), login.loginArgs, {
          uid: deps.agent.uid,
          gid: deps.agent.gid,
          env: { ...baseEnv, BROWSER: "/bin/true" },
          cwd: AGENT_HOME,
        });
      } catch {
        move(a, { state: "failed", message: SIGN_IN_MESSAGES.notStarted });
        return;
      }
      a.alive = true;
      a.child.onStdout((text) => onData(a, text));
      a.child.onError(() => {
        a.alive = false;
        end(a, "failed", SIGN_IN_MESSAGES.notStarted);
      });
      a.child.onExit((code) => void onExit(a, code));
      setTimer(a, URL_WAIT_MS, () => end(a, "failed", SIGN_IN_MESSAGES.noUrl));
    },

    submit(loginId, code) {
      const a = attempt;
      if (!a || a.loginId !== loginId || a.state !== "waiting_for_code" || !a.alive) return false;
      if (!SIGN_IN_CODE_PATTERN.test(code)) {
        deps.log(`sign-in ${loginId}: a code of another shape was dropped`);
        return false;
      }
      a.child?.write(`${code}\n`);
      move(a, { state: "checking" });
      setTimer(a, CHECK_WAIT_MS, () => end(a, "failed", SIGN_IN_MESSAGES.slow));
      return true;
    },

    cancel() {
      const a = attempt;
      if (!a || isFinalSignIn(a.state)) return;
      attempt = null;
      kill(a);
      deps.log(`sign-in ${a.loginId}: cancelled`);
    },

    current: () => (attempt ? { loginId: attempt.loginId, state: attempt.state } : null),

    running: () => attempt !== null && !isFinalSignIn(attempt.state),

    readStatus,
  };
}
