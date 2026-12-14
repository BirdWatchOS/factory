// One chat turn as a Vercel Workflow run (D121, D123). It starts the runner in the session's
// sandbox, then checks the runner's heartbeat until the turn ends, and starts the runner again
// when it stops before the turn ended. Steps do all the I/O; the workflow only decides. Every way
// out ends the turn in Redis, so the turn lock is never left held. After the turn, the sandbox
// is stopped once it has been idle for IDLE_STOP_MS, which saves its disk.
// Design: docs/design/16-harness-sandbox.md.
import type { HarnessError, TurnOutcome } from "@birdwatch/factory-harness-provider";
import { FatalError, sleep } from "workflow";

import { appendEvents, finishTurn, turnFacts } from "../harness/redis";
import {
  WORK_DIR,
  ensureRunner,
  getSandbox,
  keepAwake,
  launchRunner,
  missingConfig,
  sandboxName,
  stopIfIdle,
  stopRunner,
} from "../harness/sandbox";
import {
  type CheckState,
  KEEP_AWAKE_EVERY_MS,
  MAX_ATTEMPTS,
  MAX_UNKNOWN_CHECKS,
  checkDelayMs,
  decideCheck,
} from "./turn-check";

export interface ChatTurnInput {
  sessionId: string;
  turnId: string;
  /** The person's message. */
  text: string;
  /** The harness conversation to start or resume. */
  conversationId: string;
}

interface Launched {
  /** When this start began. */
  startedAt: number;
  /** When the runner was started. */
  launchedAt: number;
}

/** The longest error text kept from a failed runner start. */
const STARTUP_MESSAGE_MAX = 300;
/** How long the sandbox stays up after a turn, so a quick next message finds it awake. */
const IDLE_STOP_MS = 10 * 60_000;

export async function chatTurn(input: ChatTurnInput): Promise<void> {
  "use workflow";
  await runTurn(input);
  await sleep(IDLE_STOP_MS);
  await stopSandboxIfIdle(input.sessionId);
}

/** Runs the turn to its end. Every way out has ended the turn in Redis. */
async function runTurn(input: ChatTurnInput): Promise<void> {
  const { sessionId, turnId } = input;
  let attempt = 1;
  let launched = await startOrEnd(input, attempt);
  if (!launched) return;
  const startedAt = launched.startedAt;

  try {
    let checks = 0;
    // Starts full, so the first check that finds the runner alive extends the sandbox too.
    let sinceKeepAwake = KEEP_AWAKE_EVERY_MS;
    // This attempt's runner has beaten, so the start grace no longer applies.
    let seenAlive = false;
    // Checks in a row that could not read Redis.
    let unknowns = 0;
    for (;;) {
      const delay = checkDelayMs(checks);
      checks += 1;
      sinceKeepAwake += delay;
      await sleep(delay);
      const wake = sinceKeepAwake >= KEEP_AWAKE_EVERY_MS;
      const state = await checkTurn({
        sessionId,
        turnId,
        attempt,
        seenAlive,
        startedAt,
        launchedAt: launched.launchedAt,
        keepAwake: wake,
      });
      if (state === "unknown") {
        unknowns += 1;
        if (unknowns < MAX_UNKNOWN_CHECKS) continue;
        await stopTurnRunner(sessionId);
        await endTurn(sessionId, turnId, "failed", {
          code: "unknown",
          message: "The turn's heartbeat check could not reach Redis.",
        });
        return;
      }
      unknowns = 0;
      if (state === "alive") {
        seenAlive = true;
        if (wake) sinceKeepAwake = 0;
      }
      if (state === "alive" || state === "starting") continue;
      if (state === "done") return;
      if (state === "stop_requested") {
        await endTurn(sessionId, turnId, "interrupted");
        return;
      }
      if (state === "too_long") {
        await stopTurnRunner(sessionId);
        await endTurn(sessionId, turnId, "failed", {
          code: "unknown",
          message: "The turn ran for too long and was stopped.",
        });
        return;
      }
      if (attempt >= MAX_ATTEMPTS) {
        await endTurn(sessionId, turnId, "lost", {
          code: "unknown",
          message: `The runner stopped ${MAX_ATTEMPTS} times.`,
        });
        return;
      }
      attempt += 1;
      seenAlive = false;
      await noteRestart(sessionId, turnId, attempt);
      launched = await startOrEnd(input, attempt);
      if (!launched) return;
    }
  } catch (error) {
    // The runner may still be working; kill it so nothing writes after the turn ended.
    await stopTurnRunner(sessionId);
    await endTurn(sessionId, turnId, "failed", {
      code: "unknown",
      message: "The turn's heartbeat check failed.",
    });
    throw error;
  }
}

/** Starts the runner, or ends the turn as failed when it cannot be started. */
async function startOrEnd(input: ChatTurnInput, attempt: number): Promise<Launched | null> {
  try {
    return await startRunner(input, attempt);
  } catch (error) {
    await endTurn(input.sessionId, input.turnId, "failed", {
      code: "startup",
      message: startupMessage(error),
    });
    return null;
  }
}

/** A short, one-line reason a runner start failed. */
function startupMessage(error: unknown): string {
  // Read the message by shape: a step's error is rebuilt inside the workflow's own sandbox.
  const message =
    typeof error === "object" && error !== null && "message" in error ? error.message : error;
  const reason = String(message).replace(/\s+/g, " ").trim();
  const short =
    reason.length > STARTUP_MESSAGE_MAX ? `${reason.slice(0, STARTUP_MESSAGE_MAX)}…` : reason;
  return short ? `The runner could not start: ${short}` : "The runner could not start.";
}

/**
 * Gets the sandbox, makes sure it has this build's runner, and starts the runner. Then extends the
 * sandbox's session when it has little time left, so every turn starts with enough of it.
 */
async function startRunner(input: ChatTurnInput, attempt: number): Promise<Launched> {
  "use step";
  const startedAt = Date.now();
  const missing = missingConfig();
  if (missing.length > 0) {
    throw new FatalError(`The server is missing these settings: ${missing.join(", ")}.`);
  }
  const sandbox = await getSandbox(sandboxName(input.sessionId));
  await ensureRunner(sandbox);
  // Stop ends a turn whose runner has not beaten yet, which frees the turn lock. Start no runner
  // for it then: launching kills every runner in the sandbox, a newer turn's included.
  if ((await turnFacts(input.sessionId, input.turnId)).done) {
    return { startedAt, launchedAt: Date.now() };
  }
  await launchRunner(sandbox, {
    sessionId: input.sessionId,
    turnId: input.turnId,
    attempt,
    text: input.text,
    conversationId: input.conversationId,
    cwd: WORK_DIR,
  });
  const launchedAt = Date.now();
  await keepAwake(sandboxName(input.sessionId));
  return { startedAt, launchedAt };
}

interface CheckArgs {
  sessionId: string;
  turnId: string;
  attempt: number;
  /** An earlier check saw this attempt's runner beat. */
  seenAlive: boolean;
  startedAt: number;
  launchedAt: number;
  /** Also extend the sandbox's session when the runner is alive. */
  keepAwake: boolean;
}

/**
 * Reads the turn's keys and decides what the turn is doing. A failed Redis read gives unknown
 * instead of failing the step, so a short Redis outage only costs a check.
 */
async function checkTurn(args: CheckArgs): Promise<CheckState> {
  "use step";
  let facts: Awaited<ReturnType<typeof turnFacts>>;
  try {
    facts = await turnFacts(args.sessionId, args.turnId);
  } catch (error) {
    console.warn(
      `checkTurn ${args.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "unknown";
  }
  const state = decideCheck({
    ...facts,
    turnId: args.turnId,
    attempt: args.attempt,
    seenAlive: args.seenAlive,
    now: Date.now(),
    launchedAt: args.launchedAt,
    startedAt: args.startedAt,
  });
  if (state === "alive" && args.keepAwake) await keepAwake(sandboxName(args.sessionId));
  return state;
}

/** Ends the turn unless it has ended already. */
async function endTurn(
  sessionId: string,
  turnId: string,
  outcome: TurnOutcome,
  error?: HarnessError,
): Promise<void> {
  "use step";
  await finishTurn(sessionId, turnId, outcome, error);
}

/** Tells the person the runner is being started again. */
async function noteRestart(sessionId: string, turnId: string, attempt: number): Promise<void> {
  "use step";
  await appendEvents(sessionId, [
    {
      type: "notice",
      turnId,
      level: "warning",
      code: "runner_restarted",
      message: `The sandbox stopped before the turn finished. Starting it again (attempt ${attempt} of ${MAX_ATTEMPTS}).`,
    },
  ]);
}

/** Stops the session's sandbox when no turn is running in it. */
async function stopSandboxIfIdle(sessionId: string): Promise<void> {
  "use step";
  await stopIfIdle(sessionId);
}

/** Kills the turn's runner in the sandbox. */
async function stopTurnRunner(sessionId: string): Promise<void> {
  "use step";
  await stopRunner(sandboxName(sessionId));
}
