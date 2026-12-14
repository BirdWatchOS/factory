// The chat's Vercel Sandbox side (D119): one persistent sandbox per chat session, the runner's
// files in it, and starting the runner for a turn. The chat-turn workflow's steps call these
// (src/workflows/chat-turn.ts). Design: docs/design/16-harness-sandbox.md.
import {
  CLAUDE_AGENT_SDK_VERSION,
  RUNNER_ENTRY,
  RUNNER_FILES,
  RUNNER_VERSION,
  type TurnInput,
} from "@birdwatch/factory-harness-provider";
import { Sandbox } from "@vercel/sandbox";

import { redisCredentials, runningTurn } from "./redis";

/** Where Claude Code works. It lives on the sandbox's disk, so it survives between turns. */
export const WORK_DIR = "/vercel/sandbox/work";
/** The runner's files and its node_modules. */
export const HARNESS_DIR = "/vercel/sandbox/.factory/harness";
/** Claude Code's own state, conversations included, so a later turn can resume one. */
export const CLAUDE_CONFIG_DIR = "/vercel/sandbox/.factory/claude";

/** How long a sandbox session runs before it stops on its own. keepAwake extends it. */
const SESSION_TIMEOUT_MS = 30 * 60_000;
/** keepAwake extends a session that has less than this left... */
const EXTEND_WHEN_LEFT_MS = 15 * 60_000;
/** ...by this much. */
const EXTEND_BY_MS = 20 * 60_000;
/**
 * A pkill pattern for every process started from the runner's folder: the runner and its Claude
 * Code. The brackets keep the pattern from matching pkill's own command line.
 */
const RUNNER_PROCESSES = `[/]${HARNESS_DIR.slice(1).replaceAll(".", "[.]")}/`;
/** The most characters of a failed command's output kept in its error. */
const OUTPUT_TAIL = 1_500;

/** The sandbox of a chat session. Convex records the same name (harnessSessions). */
export function sandboxName(sessionId: string): string {
  return `factory-chat-${sessionId}`;
}

/** The server settings a runner needs that are not set. Names only, never values. */
export function missingConfig(): string[] {
  const missing: string[] = [];
  if (!redisCredentials()) missing.push("UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN");
  if (!process.env.ANTHROPIC_API_KEY) missing.push("ANTHROPIC_API_KEY");
  return missing;
}

/**
 * The session's sandbox, created on first use. A stopped one resumes from its saved disk on the
 * first command (persistent), with the timeout given here.
 */
export function getSandbox(name: string): Promise<Sandbox> {
  return Sandbox.getOrCreate({
    name,
    persistent: true,
    resources: { vcpus: 2 },
    timeout: SESSION_TIMEOUT_MS,
    // Vercel saves the disk at every stop. Keep only the newest two saves, and never let them
    // expire, so a person can come back to a quiet chat. Applies when the sandbox is created.
    keepLastSnapshots: { count: 2, expiration: 0 },
  });
}

function tail(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed;
}

/** Runs a command and waits for it. Throws with the end of its output when it fails. */
async function run(sandbox: Sandbox, cmd: string, args: string[], cwd?: string): Promise<void> {
  const result = await sandbox.runCommand({ cmd, args, ...(cwd ? { cwd } : {}) });
  if (result.exitCode === 0) return;
  const output = await result.output("both").catch(() => "");
  throw new Error(`${cmd} exited with ${result.exitCode}: ${tail(output, OUTPUT_TAIL)}`);
}

/**
 * Makes sure the sandbox holds this build's runner. When its VERSION differs from RUNNER_VERSION,
 * writes the runner's files, installs the Claude Agent SDK, then writes VERSION last, so a failed
 * install is tried again next time.
 */
export async function ensureRunner(sandbox: Sandbox): Promise<void> {
  await run(sandbox, "mkdir", ["-p", WORK_DIR, CLAUDE_CONFIG_DIR, HARNESS_DIR]);
  const version = await sandbox.readFileToBuffer({ path: `${HARNESS_DIR}/VERSION` });
  if (version?.toString("utf8").trim() === RUNNER_VERSION) return;

  const folders = new Set(Object.keys(RUNNER_FILES).map((path) => path.split("/")[0] ?? path));
  await run(sandbox, "rm", [
    "-rf",
    `${HARNESS_DIR}/VERSION`,
    ...[...folders].map((folder) => `${HARNESS_DIR}/${folder}`),
  ]);
  const manifest = {
    private: true,
    type: "module",
    dependencies: { "@anthropic-ai/claude-agent-sdk": CLAUDE_AGENT_SDK_VERSION },
  };
  await sandbox.writeFiles([
    ...Object.entries(RUNNER_FILES).map(([path, content]) => ({
      path: `${HARNESS_DIR}/${path}`,
      content,
    })),
    { path: `${HARNESS_DIR}/package.json`, content: `${JSON.stringify(manifest, null, 2)}\n` },
  ]);
  await run(sandbox, "npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], HARNESS_DIR);
  await sandbox.writeFiles([{ path: `${HARNESS_DIR}/VERSION`, content: `${RUNNER_VERSION}\n` }]);
}

/**
 * Stops every runner in the sandbox, with its Claude Code. pkill exits 1 when none was running;
 * a failure is only logged, since the new runner can still start.
 */
async function killRunners(sandbox: Sandbox): Promise<void> {
  try {
    await sandbox.runCommand({ cmd: "pkill", args: ["-KILL", "-f", RUNNER_PROCESSES] });
  } catch (error) {
    console.warn(
      `pkill in ${sandbox.name}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Starts the runner for one turn and returns without waiting for it. An earlier runner still in
 * the sandbox is killed first, so two never write to the same conversation. SIGKILL, so a killed
 * runner cannot end the turn on its way out. A turn that runs too long is stopped by the heartbeat
 * check (stopRunner); Vercel caps a command's own timeout at 5 hours, below the turn lock.
 */
export async function launchRunner(sandbox: Sandbox, input: TurnInput): Promise<void> {
  const redis = redisCredentials();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!redis || !apiKey) throw new Error(`Missing server settings: ${missingConfig().join(", ")}.`);
  await killRunners(sandbox);
  await sandbox.runCommand({
    cmd: "node",
    args: [`${HARNESS_DIR}/${RUNNER_ENTRY}`],
    cwd: WORK_DIR,
    detached: true,
    env: {
      FACTORY_TURN: JSON.stringify(input),
      UPSTASH_REDIS_REST_URL: redis.url,
      UPSTASH_REDIS_REST_TOKEN: redis.token,
      ANTHROPIC_API_KEY: apiKey,
      CLAUDE_CONFIG_DIR,
      IS_SANDBOX: "1",
    },
  });
}

/**
 * Keeps a working sandbox up: when its running session stops within EXTEND_WHEN_LEFT_MS, extends
 * it by EXTEND_BY_MS. Called right after a runner starts and while it beats, and it never resumes
 * a stopped sandbox. Errors are only logged: the next check tries again, and a sandbox that stops
 * anyway is started again by the heartbeat check.
 */
export async function keepAwake(name: string): Promise<void> {
  try {
    const sandbox = await Sandbox.get({ name });
    const expiresAt = sandbox.expiresAt?.getTime();
    if (sandbox.status !== "running" || expiresAt === undefined) return;
    if (expiresAt - Date.now() > EXTEND_WHEN_LEFT_MS) return;
    await sandbox.extendTimeout(EXTEND_BY_MS);
  } catch (error) {
    console.warn(`keepAwake ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Stops a chat's sandbox, which saves its disk, when no turn is running in it. A turn that starts
 * right after the check finds its runner gone; the heartbeat check then starts it again.
 */
export async function stopIfIdle(sessionId: string): Promise<void> {
  const name = sandboxName(sessionId);
  try {
    if (await runningTurn(sessionId)) return;
    const sandbox = await Sandbox.get({ name });
    if (sandbox.status === "running") await sandbox.stop();
  } catch (error) {
    console.warn(`stopIfIdle ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Kills the runner of a sandbox that is running. Does nothing to a stopped one. */
export async function stopRunner(name: string): Promise<void> {
  try {
    const sandbox = await Sandbox.get({ name });
    if (sandbox.status === "running") await killRunners(sandbox);
  } catch (error) {
    console.warn(`stopRunner ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
