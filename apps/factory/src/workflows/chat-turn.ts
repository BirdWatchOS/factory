// One chat turn as a Vercel Workflow run (D121, D123, D133), on its session's host: a sandbox or a
// machine (D131). It starts the runner, then checks the runner's heartbeat until the chat turn
// ends, and starts the runner again when it stops before the chat turn ended. On a sandbox, a step
// starts the runner through Vercel's API and the heartbeat check keeps the sandbox awake while the
// runner works. On a machine, startOnMachine (machine-start.ts) brings the machine up and asks its
// supervisor to start the runner. Steps do all the I/O; the workflow only decides. Every way out
// ends the chat turn in Redis, so the turn lock is never left held. A chat turn that reached the
// chat turn time limit may be followed by an automatic continue: a new chat turn with its own run
// on the same host. After the chat turn, a sandbox is stopped IDLE_STOP_MS after its session's
// latest chat turn event (D124), which saves its disk. A machine's supervisor stops the machine
// itself, with a scheduled job as a backstop (D134).
// Design: docs/design/16-harness-sandbox.md and docs/design/17-harness-machines.md.
import type { AuthMethod, HarnessError, TurnOutcome } from "@birdwatch/factory-harness-provider";
import { FatalError, sleep } from "workflow";
import { start } from "workflow/api";
import { HookConflictError } from "workflow/errors";

import { type HostRef, hostOf } from "../harness/hosts";
import {
  appendEvents,
  currentTool,
  finishTurn,
  idleFacts,
  lockTurn,
  releaseTurn,
  runningTurn,
  turnFacts,
} from "../harness/redis";
import {
  WORK_DIR,
  ensureRunner,
  getSandbox,
  keepAwake,
  launchRunner,
  missingConfig,
  sandboxName,
  stopRunner,
  stopSandbox,
} from "../harness/sandbox";
import { startOnMachine, stopOnMachine } from "./machine-start";
import {
  CONTINUE_TEXT,
  type CheckState,
  IDLE_STOP_MS,
  KEEP_AWAKE_EVERY_MS,
  MAX_ATTEMPTS,
  MAX_IDLE_CHECKS,
  MAX_UNKNOWN_CHECKS,
  TIME_LIMIT_MESSAGE,
  type TurnEnding,
  checkDelayMs,
  decideCheck,
  decideContinue,
  decideIdleStop,
} from "./turn-check";

export interface ChatTurnInput {
  sessionId: string;
  turnId: string;
  /** The message: the person's, or CONTINUE_TEXT for an automatic continue. */
  text: string;
  /** The harness conversation to start or resume. */
  conversationId: string;
  /** Automatic continues in a row: 0 for a message the person sent, n for the nth automatic one. */
  continues: number;
  /** The session's host. Absent in runs started before machines: the session's sandbox. */
  host?: HostRef;
  /** The model, as a name the harness accepts (such as "opus"); null or absent: the default. */
  model?: string | null;
  /** How the harness signs in to its model provider. Absent: the API key. */
  authMethod?: AuthMethod;
  /**
   * A task run's chat turn (D150): its run. Each runner start gets a new run token, made inside
   * the machine's start step (machine-start.ts), never a step argument, and only while this chat
   * turn is the run's current one. The end step applies this chat turn's end to that run
   * (finishTaskRun), never to another run of the session.
   */
  taskRun?: { run: string };
}

interface Launched {
  /** When this start began. */
  startedAt: number;
  /** When the runner was started. */
  launchedAt: number;
}

/** The longest error text kept from a failed runner start. */
const STARTUP_MESSAGE_MAX = 300;

export async function chatTurn(input: ChatTurnInput): Promise<void> {
  "use workflow";
  // A task run's end step runs unless an automatic continue carries the run on (design 2.12):
  // then the continued chat turn's own run applies its end. endedTurn is the chat turn whose end
  // the step applies: this one, or a continue that took the run over and then could not start.
  let continued = false;
  let endedTurn = input.turnId;
  try {
    const ending = await runTurn(input);
    // Before the idle stop, which then finds the new chat turn running and leaves the sandbox up.
    // The new chat turn's ID is made here, so a step that runs again works on the same chat turn.
    if (ending === "too_long") {
      const turnId = crypto.randomUUID();
      const n = await claimContinue(input, ending, turnId);
      if (n !== null) {
        const launched = await launchContinue(input, turnId, n);
        continued = launched === "launched";
        if (launched === "failed_after_handoff") endedTurn = turnId;
      }
    }
  } finally {
    if (input.taskRun && !continued) await finishTaskRun(input, endedTurn);
    // Also after a failed run, so a crashed chat turn still stops its sandbox on time. A machine's
    // supervisor stops the machine itself (D134).
    if (hostOf(input).kind === "sandbox") await stopWhenIdle(input);
  }
}

/**
 * Stops the sandbox IDLE_STOP_MS after its session's latest chat turn event (D124). Before each
 * wait it makes sure Vercel's own timeout leaves the sandbox up that long. After the wait it asks
 * decideIdleStop, and waits again while a newer chat turn's event is younger than IDLE_STOP_MS; a
 * running chat turn's own run takes over.
 */
async function stopWhenIdle(input: ChatTurnInput): Promise<void> {
  let wait = IDLE_STOP_MS;
  for (let check = 0; check < MAX_IDLE_CHECKS; check += 1) {
    await keepUpAfterTurn(input.sessionId);
    await sleep(wait);
    const next = await stopSandboxIfIdle(input.sessionId, input.turnId);
    if (next === null) return;
    wait = next;
  }
}

/** Runs the chat turn to its end and says how it ended. Every way out has ended it in Redis. */
async function runTurn(input: ChatTurnInput): Promise<TurnEnding> {
  const { sessionId, turnId } = input;
  const onSandbox = hostOf(input).kind === "sandbox";
  let attempt = 1;
  let launched = await startOrEnd(input, attempt);
  if (!launched) return "start_failed";
  const startedAt = launched.startedAt;

  try {
    let checks = 0;
    // Starts full, so the first check that finds the runner alive extends the sandbox too.
    let sinceKeepAwake = KEEP_AWAKE_EVERY_MS;
    // This attempt's runner has beaten, so the start grace no longer applies.
    let seenAlive = false;
    // Checks in a row that could not read Redis.
    let unknowns = 0;
    // A task run's current tool, as its last hint named it (design 2.10).
    let tool: string | null = null;
    for (;;) {
      const delay = checkDelayMs(checks);
      checks += 1;
      sinceKeepAwake += delay;
      await sleep(delay);
      const wake = sinceKeepAwake >= KEEP_AWAKE_EVERY_MS;
      const checked = await checkTurn({
        sessionId,
        turnId,
        attempt,
        seenAlive,
        startedAt,
        launchedAt: launched.launchedAt,
        keepAwake: wake && onSandbox,
        ...(input.taskRun ? { taskRun: { run: input.taskRun.run, tool } } : {}),
      });
      const state = checked.state;
      tool = checked.tool;
      if (state === "unknown") {
        unknowns += 1;
        if (unknowns < MAX_UNKNOWN_CHECKS) continue;
        await stopTurnRunner(input);
        await endTurn(sessionId, turnId, "failed", {
          code: "unknown",
          message: "The chat turn's heartbeat check could not reach Redis.",
        });
        return "unknown";
      }
      unknowns = 0;
      if (state === "alive") {
        seenAlive = true;
        if (wake) sinceKeepAwake = 0;
      }
      if (state === "alive" || state === "starting") continue;
      if (state === "done") return "done";
      if (state === "stop_requested") {
        await stopSlowMachineRunner(input);
        await endTurn(sessionId, turnId, "interrupted");
        return "stop_requested";
      }
      if (state === "too_long") {
        await stopTurnRunner(input);
        return await endAtTimeLimit(sessionId, turnId);
      }
      if (attempt >= MAX_ATTEMPTS) {
        await stopSlowMachineRunner(input);
        await endTurn(sessionId, turnId, "lost", {
          code: "unknown",
          message: `The runner stopped ${MAX_ATTEMPTS} times.`,
        });
        return "lost";
      }
      attempt += 1;
      seenAlive = false;
      await noteRestart(sessionId, turnId, attempt);
      launched = await startOrEnd(input, attempt);
      if (!launched) return "start_failed";
    }
  } catch (error) {
    // The runner may still be working; kill it so nothing writes after the chat turn ended.
    await stopTurnRunner(input);
    await endTurn(sessionId, turnId, "failed", {
      code: "unknown",
      message: "The chat turn's heartbeat check failed.",
    });
    throw error;
  }
}

/**
 * Starts the runner on the session's host, or ends the chat turn as failed when it cannot be
 * started. On a machine, a start that failed ends the chat turn with its own code and message.
 */
async function startOrEnd(input: ChatTurnInput, attempt: number): Promise<Launched | null> {
  const host = hostOf(input);
  let error: HarnessError;
  try {
    // Task runs run on machines only (O80): a sandbox would hold the company's API key.
    if (host.kind === "sandbox" && input.taskRun) {
      throw new Error("A task run runs on one of the sender's machines only.");
    }
    if (host.kind === "sandbox") return await startRunner(input, attempt);
    const started = await startOnMachine(input, host.machineId, attempt);
    if (started.kind === "launched") {
      return { startedAt: started.startedAt, launchedAt: started.launchedAt };
    }
    error = { code: started.code, message: started.message };
  } catch (thrown) {
    error = { code: "startup", message: startupMessage(thrown) };
  }
  await endTurn(input.sessionId, input.turnId, "failed", error);
  return null;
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
 * sandbox's Vercel run when it has little time left, so every chat turn starts with enough of it.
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
  // Stop ends a chat turn whose runner has not beaten yet, which frees the turn lock. Start no
  // runner for it then: launching kills every runner in the sandbox, a newer chat turn's included.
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
    ...(input.model ? { model: input.model } : {}),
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
  /** Also extend the sandbox's Vercel run when the runner is alive. */
  keepAwake: boolean;
  /** A task run's chat turn: its run, and the tool its last hint named. */
  taskRun?: { run: string; tool: string | null };
}

interface CheckResult {
  state: CheckState;
  /** A task run's current tool after this check (null otherwise). */
  tool: string | null;
}

/**
 * Reads the chat turn's keys and decides what the chat turn is doing. A failed Redis read gives
 * unknown instead of failing the step, so a short Redis outage only costs a check. While a task
 * run's runner is alive, it also reads the run's current tool and, when that changed, publishes
 * the run's tool hint (taskRuns.runTool): at most once a check, so at most every 10 s.
 */
async function checkTurn(args: CheckArgs): Promise<CheckResult> {
  "use step";
  const tool = args.taskRun?.tool ?? null;
  let facts: Awaited<ReturnType<typeof turnFacts>>;
  try {
    facts = await turnFacts(args.sessionId, args.turnId);
  } catch (error) {
    console.warn(
      `checkTurn ${args.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { state: "unknown", tool };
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
  if (state !== "alive" || !args.taskRun) return { state, tool };
  return { state, tool: await noteRunTool(args.taskRun.run, args.sessionId, args.turnId, tool) };
}

/**
 * Publishes a task run's tool hint when its current tool changed, and returns the tool the
 * run's last hint names. Errors are only logged: the run card then shows the older tool a
 * little longer.
 */
async function noteRunTool(
  run: string,
  sessionId: string,
  turnId: string,
  last: string | null,
): Promise<string | null> {
  try {
    const tool = await currentTool(sessionId, turnId);
    if (tool === last) return last;
    const [{ runMutation }, taskRuns] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/taskRuns"),
    ]);
    await runMutation(taskRuns.runTool, { run, turnId, tool: tool?.slice(0, 200) ?? null });
    return tool;
  } catch (error) {
    console.warn(`noteRunTool ${run}: ${error instanceof Error ? error.message : String(error)}`);
    return last;
  }
}

/**
 * Ends a chat turn that reached the chat turn time limit as failed. Returns too_long when this
 * ended it, stop_requested when the person had asked to stop it first, and done when it had already
 * ended: only too_long may be followed by an automatic continue.
 */
async function endAtTimeLimit(sessionId: string, turnId: string): Promise<TurnEnding> {
  "use step";
  const { stop } = await turnFacts(sessionId, turnId);
  const seq = await finishTurn(sessionId, turnId, "failed", {
    code: "unknown",
    message: TIME_LIMIT_MESSAGE,
  });
  if (seq === 0) return "done";
  return stop === turnId ? "stop_requested" : "too_long";
}

/**
 * Auto-continue, first half: when decideContinue allows it, takes the session's turn lock for the
 * new chat turn, turnId, and writes its turn.requested with CONTINUE_TEXT. Returns the new chat
 * turn's count of automatic continues, or null when nothing is sent. The continue limit is read
 * now, so a lowered limit stops the chain. The person's message wins: when another chat turn holds
 * the turn lock, nothing is sent. A step can run again after it worked, so a second run finds its
 * own lock, writes turn.requested only when the stream does not have it yet, and never takes the
 * lock again for a chat turn that has ended (the person stopped it). Errors are logged and end the
 * chain; this step never throws.
 */
async function claimContinue(
  input: ChatTurnInput,
  ending: TurnEnding,
  turnId: string,
): Promise<number | null> {
  "use step";
  const { sessionId } = input;
  try {
    // Loaded here, inside the step, so the workflow's own bundle never loads the backend.
    const [{ runQuery }, sessions] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/harnessSessions"),
    ]);
    const settings = await runQuery(sessions.continueSettings, { sessionId });
    const decision = decideContinue({
      ending,
      continues: input.continues,
      limit: settings?.continueLimit ?? null,
    });
    if (decision.kind !== "continue" || !settings) return null;
    const locked = await lockTurn(sessionId, turnId);
    if (!locked && (await runningTurn(sessionId)) !== turnId) return null;
    try {
      if ((await turnFacts(sessionId, turnId)).done) {
        // An earlier run of this step claimed the chat turn and the person stopped it, which freed
        // the lock this run has just taken again.
        if (locked) await releaseTurn(sessionId, turnId);
        return null;
      }
      // An earlier run of this step took the lock; it may have written turn.requested too. No other
      // event of this chat turn exists before launchContinue starts its run.
      const { latest } = await idleFacts(sessionId);
      const requested: { turnId?: string } | null = locked ? null : latest;
      if (requested?.turnId !== turnId) {
        await appendEvents(sessionId, [
          {
            type: "turn.requested",
            turnId,
            text: CONTINUE_TEXT,
            by: settings.owner,
            auto: { n: decision.n, of: decision.of },
          },
        ]);
      }
      return decision.n;
    } catch (error) {
      logWarning("claimContinue", sessionId, error);
      await finishTurn(sessionId, turnId, "failed", {
        code: "startup",
        message: "The automatic continue could not be started.",
      });
      return null;
    }
  } catch (error) {
    logWarning("claimContinue", sessionId, error);
    return null;
  }
}

/**
 * How launchContinue came out: launched (the new chat turn's run applies the task run's end),
 * failed before a task run was handed over (this chat turn's end applies), or failed after it
 * was (the new chat turn, ended failed, is the task run's current one, and its end applies).
 */
type ContinueLaunch = "launched" | "failed" | "failed_after_handoff";

/**
 * Auto-continue, second half: starts the chatTurn run of the new chat turn that claimContinue
 * claimed, and records lastTurnAt. A task run is handed over to the new chat turn first
 * (taskRuns.turnContinued), so the new chat turn's runner gets a token and its end is the one
 * the run takes. The run's hook token is tied to the chat turn, so a second run of this step
 * cannot start a second run for it: start throws HookConflictError while the first run holds the
 * token, and a chat turn that has ended needs no run. A run that could not be started ends the
 * chat turn as failed, which frees the turn lock. Errors are logged; this step never throws.
 */
async function launchContinue(
  input: ChatTurnInput,
  turnId: string,
  n: number,
): Promise<ContinueLaunch> {
  "use step";
  const { sessionId } = input;
  let handedOver = false;
  const notStarted = async (): Promise<ContinueLaunch> => {
    await finishTurn(sessionId, turnId, "failed", {
      code: "startup",
      message: "The automatic continue could not be started.",
    }).catch((finishError: unknown) => logWarning("launchContinue end", sessionId, finishError));
    return handedOver ? "failed_after_handoff" : "failed";
  };
  try {
    // The person stopped the chat turn, or its run has already run it to its end.
    if ((await turnFacts(sessionId, turnId)).done) return "failed";
    // An API key chat on a machine never continues beside a task run there (design 2.9): asked
    // after claimContinue took the new chat turn's lock, as /chat's send does.
    const { host } = input;
    if (
      !input.taskRun &&
      host?.kind === "machine" &&
      (input.authMethod ?? "api_key") === "api_key"
    ) {
      const [{ runQuery }, machines, { keyUseOn }, { taskRunOpenRefusal }] = await Promise.all([
        import("@birdwatch/factory-backend/functions"),
        import("@birdwatch/factory-backend/machines"),
        import("../server/key-use"),
        import("../harness/key-separation"),
      ]);
      const machine = await runQuery(machines.forHost, { machineId: host.machineId });
      const use = machine ? await keyUseOn(machine) : null;
      const refusal = !machine
        ? "This chat's machine was deleted."
        : use?.taskRun
          ? taskRunOpenRefusal(machine.name, use.openRun)
          : null;
      if (refusal !== null) {
        await finishTurn(sessionId, turnId, "failed", { code: "startup", message: refusal });
        return "failed";
      }
    }
    if (input.taskRun) {
      const [{ runMutation }, taskRuns] = await Promise.all([
        import("@birdwatch/factory-backend/functions"),
        import("@birdwatch/factory-backend/taskRuns"),
      ]);
      handedOver = await runMutation(taskRuns.turnContinued, {
        run: input.taskRun.run,
        from: input.turnId,
        to: turnId,
      });
      // The run ended meanwhile (Stop, Done): nothing to continue.
      if (!handedOver) return await notStarted();
    }
    await start(
      chatTurn,
      [
        {
          sessionId,
          turnId,
          text: CONTINUE_TEXT,
          conversationId: input.conversationId,
          continues: n,
          ...(input.host ? { host: input.host } : {}),
          ...(input.model !== undefined ? { model: input.model } : {}),
          ...(input.authMethod ? { authMethod: input.authMethod } : {}),
          ...(input.taskRun ? { taskRun: input.taskRun } : {}),
        },
      ],
      { hook: { token: `chat-turn:${turnId}` } },
    );
  } catch (error) {
    // A conflict means an earlier run of this step started the chat turn's run.
    if (!HookConflictError.is(error)) {
      logWarning("launchContinue", sessionId, error);
      return await notStarted();
    }
  }
  // The chat turn runs either way; a missed lastTurnAt only moves the chat in the list.
  try {
    const [{ runMutation }, sessions] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/harnessSessions"),
    ]);
    await runMutation(sessions.touchFromWorkflow, { sessionId });
  } catch (error) {
    logWarning("launchContinue touch", sessionId, error);
  }
  return "launched";
}

/**
 * A task run's end step (design 2.12): reads how the chat turn `turnId` ended (its done key and
 * its own turn.ended, harness/redis.ts turnEnding) and applies it to this chat turn's run
 * (taskRuns.turnEnded), which waits, ends the run, or answers the next chat turn when a reply
 * came while it worked; that one is started here. The backend ignores the end of any chat turn
 * but the run's current one, so a run started since in the same session is never touched.
 * Not run when an automatic continue took the run over. Errors are logged: the minute job's
 * backstop ends a run whose chat turns stopped.
 */
async function finishTaskRun(input: ChatTurnInput, turnId: string): Promise<void> {
  "use step";
  const { sessionId } = input;
  const run = input.taskRun?.run;
  if (!run) return;
  try {
    const [{ runMutation }, taskRuns, { turnEnding }, { turnEndOf }] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/taskRuns"),
      import("../harness/redis"),
      import("./turn-check"),
    ]);
    const ended = await turnEnding(sessionId, turnId);
    const { next } = await runMutation(taskRuns.turnEnded, {
      run,
      turnId,
      turn: turnEndOf(ended, false),
    });
    if (next) {
      const { startTaskTurn } = await import("../server/task-run-turns");
      await startTaskTurn(next);
    }
  } catch (error) {
    logWarning("finishTaskRun", sessionId, error);
  }
}

/** Logs an error's message only. */
function logWarning(where: string, sessionId: string, error: unknown): void {
  console.warn(`${where} ${sessionId}: ${error instanceof Error ? error.message : String(error)}`);
}

/** Ends the chat turn unless it has ended already. */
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
      message: `The runner stopped before the chat turn finished. Starting it again (attempt ${attempt} of ${MAX_ATTEMPTS}).`,
    },
  ]);
}

/**
 * Extends the sandbox's own timeout when it is short, so Vercel does not stop the sandbox before
 * the idle stop. It never wakes a stopped sandbox.
 */
async function keepUpAfterTurn(sessionId: string): Promise<void> {
  "use step";
  await keepAwake(sandboxName(sessionId));
}

/**
 * Asks decideIdleStop what to do and does it. Returns how long to wait before asking again, or null
 * when this run is done: it stopped the sandbox, or a running chat turn's own run takes over.
 * Errors are only logged and end the waiting: the sandbox then stops at its own timeout.
 */
async function stopSandboxIfIdle(sessionId: string, turnId: string): Promise<number | null> {
  "use step";
  try {
    const decision = decideIdleStop({ turnId, ...(await idleFacts(sessionId)), now: Date.now() });
    if (decision.kind === "wait") return decision.ms;
    if (decision.kind === "stop") await stopSandbox(sandboxName(sessionId));
    return null;
  } catch (error) {
    console.warn(
      `stopSandboxIfIdle ${sessionId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

/**
 * On a machine, kills a runner that stopped beating but may only be slow, before its chat turn
 * ends as lost or interrupted: nothing else would stop it, since the supervisor and the backstop
 * job count it as work and the runner only watches the stop key, which ending the chat turn
 * deletes. The stop order kills the session's runner only while it still runs this chat turn. On a
 * sandbox the idle stop ends such a runner, and stopRunner kills every runner in the sandbox,
 * not only this chat turn's.
 */
async function stopSlowMachineRunner(input: ChatTurnInput): Promise<void> {
  if (hostOf(input).kind === "machine") await stopTurnRunner(input);
}

/** Kills the chat turn's runner on the session's host. */
async function stopTurnRunner(input: ChatTurnInput): Promise<void> {
  const host = hostOf(input);
  if (host.kind === "sandbox") await stopSandboxRunner(input.sessionId);
  else {
    await stopOnMachine({
      sessionId: input.sessionId,
      turnId: input.turnId,
      machineId: host.machineId,
    });
  }
}

/** Kills the chat turn's runner in the sandbox. */
async function stopSandboxRunner(sessionId: string): Promise<void> {
  "use step";
  await stopRunner(sandboxName(sessionId));
}
