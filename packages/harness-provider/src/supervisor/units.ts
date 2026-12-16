/**
 * Runner units: each chat turn's runner runs as its own systemd unit,
 * factory-runner-<sessionId>.service, in factory-runners.slice, as the Linux user agent. The unit
 * name lets systemd refuse a second runner for the same session, and the units keep running when
 * the supervisor restarts.
 *
 * Every command goes through an injected Exec that runs a program with an argument array (Node's
 * execFile), never a shell.
 */

export interface ExecOptions {
  cwd?: string;
  /** The whole environment of the command. */
  env?: Record<string, string>;
  /** Run as this Linux user and group (numbers). */
  uid?: number;
  gid?: number;
  timeoutMs?: number;
}

/** code is the exit code, or -1 when the program could not run or was killed. */
export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a program with an argument array and no shell. Resolves for every exit code. */
export type Exec = (
  file: string,
  args: readonly string[],
  options?: ExecOptions,
) => Promise<ExecResult>;

export const NODE_BIN = "/opt/factory/node/bin/node";
export const RUNNERS_SLICE = "factory-runners.slice";
/** systemd stops a runner after 6 hours, the turn lock's lifetime. */
export const RUNNER_MAX_SECONDS = 21_600;
const UNIT =
  /^factory-runner-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.service$/;
/** States in which a unit still holds its name. */
const LIVE_STATES = new Set(["active", "activating", "deactivating", "reloading", "refreshing"]);

export function unitName(sessionId: string): string {
  return `factory-runner-${sessionId}.service`;
}

export interface RunnerStart {
  sessionId: string;
  /** The session's working folder, owned by agent. */
  workDir: string;
  /** The root-only env file with the Redis settings and, for the API key auth method, the key. */
  envFile: string;
  /** The installed runner version's folder. */
  runnerDir: string;
  /** The TurnInput as JSON. It holds no secret. */
  turnJson: string;
}

/**
 * The arguments of systemd-run that start one runner. Type=exec makes systemd-run return only once
 * the runner's program runs, so systemd has read the env file and the supervisor can delete it.
 */
export function runnerStartArgs(start: RunnerStart): string[] {
  return [
    `--unit=${unitName(start.sessionId)}`,
    "--collect",
    `--slice=${RUNNERS_SLICE}`,
    "--uid=agent",
    "--gid=agent",
    `--working-directory=${start.workDir}`,
    "-p",
    `EnvironmentFile=${start.envFile}`,
    "-p",
    "Type=exec",
    "-p",
    "NoNewPrivileges=yes",
    "-p",
    "PrivateTmp=yes",
    "-p",
    "InaccessiblePaths=/etc/factory",
    "-p",
    "KillMode=control-group",
    "-p",
    `RuntimeMaxSec=${RUNNER_MAX_SECONDS}`,
    `--setenv=FACTORY_TURN=${start.turnJson}`,
    NODE_BIN,
    `${start.runnerDir}/runner/main.ts`,
  ];
}

/** The session IDs of the runner units that are active now. Throws when systemctl fails. */
export async function listRunnerUnits(exec: Exec): Promise<Set<string>> {
  const result = await exec("systemctl", [
    "list-units",
    "--plain",
    "--no-legend",
    "--state=active",
    "factory-runner-*",
  ]);
  if (result.code !== 0) throw new Error(`systemctl list-units exited with ${result.code}.`);
  return parseRunnerUnits(result.stdout);
}

export function parseRunnerUnits(stdout: string): Set<string> {
  const sessions = new Set<string>();
  for (const line of stdout.split("\n")) {
    const match = UNIT.exec(line.trim().split(/\s+/)[0] ?? "");
    if (match?.[1]) sessions.add(match[1]);
  }
  return sessions;
}

export interface KillWait {
  /** Default: a timer. */
  sleep?(ms: number): Promise<void>;
  /** How often to look. Default 500 ms. */
  everyMs?: number;
  /** How long to wait in all. Default 15 s. */
  timeoutMs?: number;
}

/**
 * SIGKILLs a session's runner unit (the runner and its harness), so a killed runner cannot end
 * the chat turn on its way out, then waits until systemd no longer holds the unit. Resolves true
 * once it is gone, false when it is still there after the wait.
 */
export async function killUnit(
  exec: Exec,
  sessionId: string,
  wait: KillWait = {},
): Promise<boolean> {
  const unit = unitName(sessionId);
  // Exits non-zero when the unit is not loaded, which is fine.
  await exec("systemctl", ["kill", "--signal=SIGKILL", unit]);
  const everyMs = wait.everyMs ?? 500;
  const tries = Math.ceil((wait.timeoutMs ?? 15_000) / everyMs);
  for (let i = 0; ; i += 1) {
    if (!(await unitLive(exec, sessionId))) return true;
    if (i >= tries) return false;
    await (wait.sleep ?? timer)(everyMs);
  }
}

function timer(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether systemd still holds the session's runner unit (starting, running or stopping). */
export async function unitLive(exec: Exec, sessionId: string): Promise<boolean> {
  const result = await exec("systemctl", ["is-active", unitName(sessionId)]);
  return LIVE_STATES.has(result.stdout.trim());
}
