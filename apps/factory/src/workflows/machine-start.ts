// Starting a chat turn's runner on a machine (D133, D137). The chat turn's workflow run
// (chat-turn.ts) calls startOnMachine for each runner start when the session's host is a machine.
// Each pass of its loop is one step: it brings the machine up (bring-up.ts) and, once the
// machine's supervisor answers, writes the signed run order for this attempt of the chat turn;
// then it reads the supervisor's launch report and asks decideMachineStart (machine-check.ts) what
// to do. The supervisor starts the runner; the heartbeat check then reads the runner's heartbeat
// as on a sandbox. stopOnMachine writes a signed stop order for the chat turn and waits for the
// supervisor to kill the runner.
//
// The machine and backend modules are loaded inside the steps, so the workflow's own bundle never
// loads them: they use Node APIs, which the workflow functions may not.
// Design: docs/design/17-harness-machines.md.
import type { AuthMethod, TurnBoard } from "@birdwatch/factory-harness-provider";
import { FatalError, sleep } from "workflow";

import type { BringUpResult } from "../harness/machines/bring-up";
import { appendEvents, turnFacts } from "../harness/redis";
import { boardMcpUrl } from "../harness/task-run";
import type { ChatTurnInput } from "./chat-turn";
import {
  type MachineNote,
  type MachineStartDecision,
  type MachineStartFacts,
  decideMachineStart,
  stopSettled,
} from "./machine-check";

/** How a runner start on a machine came out. */
export type MachineStart =
  | {
      kind: "launched";
      /** When the first pass of this start ran. */
      startedAt: number;
      /** When the workflow run first saw the runner started, or the chat turn ended. */
      launchedAt: number;
    }
  | { kind: "failed"; code: "startup" | "auth"; message: string; startedAt: number };

/** The notices startOnMachine posts in the chat, at level info. */
const NOTES: Record<MachineNote, string> = {
  machine_starting: "Starting the machine. This can take a few minutes.",
  runner_installing: "Installing the runner on the machine.",
};

/**
 * Starts the runner for this attempt of the chat turn on the machine. A plain function the
 * workflow calls, not a step: each pass is one machineStartStep, then a sleep as long as the
 * decision says. Each pass gets a new requestId, made here so a replay gives the same one; a
 * retried step keeps it, so the machine provider does a changing call once. A chat turn that
 * ended meanwhile counts as launched: the heartbeat check then finds it done.
 */
export async function startOnMachine(
  input: ChatTurnInput,
  machineId: string,
  attempt: number,
): Promise<MachineStart> {
  let startedAt: number | null = null;
  let lastReason: string | null = null;
  const noted = new Set<MachineNote>();
  for (;;) {
    const pass = await machineStartStep({
      sessionId: input.sessionId,
      turnId: input.turnId,
      machineId,
      attempt,
      conversationId: input.conversationId,
      text: input.text,
      model: input.model ?? null,
      authMethod: input.authMethod ?? "api_key",
      taskRun: input.taskRun?.run ?? null,
      requestId: crypto.randomUUID(),
      startedAt,
      lastReason,
    });
    startedAt ??= pass.at;
    lastReason = pass.reason ?? lastReason;
    const decision = pass.decision;
    if (decision.kind === "launched" || decision.kind === "ended") {
      return { kind: "launched", startedAt, launchedAt: pass.at };
    }
    if (decision.kind === "failed") {
      return { kind: "failed", code: decision.code, message: decision.message, startedAt };
    }
    if (decision.note && !noted.has(decision.note)) {
      noted.add(decision.note);
      await noteMachine(input.sessionId, input.turnId, decision.note);
    }
    await sleep(decision.ms);
  }
}

interface MachineStepArgs {
  sessionId: string;
  turnId: string;
  machineId: string;
  attempt: number;
  conversationId: string;
  text: string;
  model: string | null;
  authMethod: AuthMethod;
  /**
   * A task run's chat turn: its run's ID. The order carries a new run token, made in the step for
   * this run and this chat turn only. Null for a /chat turn.
   */
  taskRun: string | null;
  /** The machine provider's idempotency key for this pass's changing call. */
  requestId: string;
  /** When the first pass ran, or null for the first pass. */
  startedAt: number | null;
  /** The machine provider's latest error in an earlier pass, or null. */
  lastReason: string | null;
}

interface MachineStepResult {
  /** When this pass decided. */
  at: number;
  /** The machine provider's error in this pass, or null. */
  reason: string | null;
  decision: MachineStartDecision;
}

/**
 * Bring-up's answer when the pass stopped before bringing the machine up. decideMachineStart
 * decides a done chat turn and a deleted machine before it reads it.
 */
const NOT_BROUGHT_UP: BringUpResult = {
  result: "waiting",
  reason: "starting",
  waitMs: 0,
  lastError: null,
};

/**
 * Bring-up's answer when someone took the stop fence between this pass's bring-up and its run
 * order: the machine is about to stop. Waits as long as decideBringUp waits for a stopping machine.
 */
const FENCED: BringUpResult = {
  result: "waiting",
  reason: "stopping",
  waitMs: 10_000,
  lastError: null,
};

/**
 * How long stopOnMachine waits for the supervisor to kill the runner: its next poll (2 s) and the
 * kill, which waits up to 15 s for the runner to end, with room to spare.
 */
const STOP_WAIT_MS = 25_000;
/** How often stopOnMachine reads the supervisor's report while it waits. */
const STOP_POLL_MS = 1_000;

/**
 * One pass of a runner start on a machine: reads the chat turn and the machine, brings the
 * machine up, and once its supervisor answers, makes sure this build's runner files are in Redis
 * and writes this attempt's signed run order when the session's order is another one. A stop
 * fence on the machine only means waiting: the order stays, and the next boot's supervisor finds
 * it. That includes a fence taken after the bring-up, which writing the order reports. Then it
 * reads the supervisor's launch report on this attempt and decides. Writing the same
 * order again is harmless, so the step can run again. The model provider's API key is read here
 * and sealed into the order; it is never an argument or a return value of a step.
 */
async function machineStartStep(args: MachineStepArgs): Promise<MachineStepResult> {
  "use step";
  const decide = (
    facts: Omit<MachineStartFacts, "waitedMs" | "lastReason">,
    reason: string | null,
  ): MachineStepResult => {
    const at = Date.now();
    const decision = decideMachineStart({
      ...facts,
      waitedMs: args.startedAt === null ? 0 : at - args.startedAt,
      lastReason: reason ?? args.lastReason,
    });
    return { at, reason, decision };
  };
  const { done } = await turnFacts(args.sessionId, args.turnId);
  const notStarted = { done, deleted: false, bringUp: NOT_BROUGHT_UP, report: null };
  if (done) return decide({ ...notStarted, orderPlaced: false }, null);

  const [{ runQuery }, machines, config, { bringUp }, machineRedis, { runOrderKey }] =
    await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/machines"),
      import("../harness/machines/config"),
      import("../harness/machines/bring-up"),
      import("../harness/machines/machine-redis"),
      import("@birdwatch/factory-harness-provider/machine"),
    ]);
  const machine = await runQuery(machines.forHost, { machineId: args.machineId });
  if (!machine || machine.deletedAt !== null) {
    return decide({ ...notStarted, deleted: true, orderPlaced: false }, null);
  }

  const missing = config.missingMachineConfig();
  // A task run's text steers the agent: it never runs on the company's API key (D150).
  if (args.taskRun !== null && args.authMethod !== "subscription") {
    return failedPass("A task run uses the sender's Claude subscription only.");
  }
  if (args.authMethod === "api_key" && !process.env.ANTHROPIC_API_KEY) {
    missing.push("ANTHROPIC_API_KEY");
  }
  if (args.taskRun !== null && !boardMcpUrl(process.env.SITE_URL)) missing.push("SITE_URL");
  if (missing.length > 0) {
    return failedPass(`The server is missing these settings: ${missing.join(", ")}.`);
  }

  const brought = await bringUp(machine, args.requestId);
  const orderKey = runOrderKey(args.turnId, args.attempt);
  const facts = await machineRedis.machineFacts(machine, args.sessionId);
  let orderPlaced = facts.orderKey === orderKey;
  if (brought.result === "ready") {
    await machineRedis.ensureRunnerFiles();
    if (!orderPlaced) {
      // A task run's token is made for this order only, here inside the step, and sealed into it.
      let taskRun: { board: TurnBoard; token: string } | null = null;
      if (args.taskRun !== null) {
        const minted = await mintRunToken(args.taskRun, args.turnId);
        if (typeof minted === "string") return failedPass(minted);
        taskRun = minted;
      }
      const { fence } = await machineRedis.placeRunOrder(
        machine,
        {
          sessionId: args.sessionId,
          turnId: args.turnId,
          attempt: orderAttempt(args.attempt),
          conversationId: args.conversationId,
          text: args.text,
          model: args.model,
          authMethod: args.authMethod,
        },
        args.authMethod === "api_key" && args.taskRun === null
          ? (process.env.ANTHROPIC_API_KEY ?? null)
          : null,
        taskRun,
      );
      orderPlaced = true;
      if (fence !== null) {
        return decide(
          { done: false, deleted: false, bringUp: FENCED, report: null, orderPlaced },
          null,
        );
      }
    }
  }
  const report = facts.report?.orderKey === orderKey ? facts.report : null;
  const result = decide(
    { done: false, deleted: false, bringUp: brought, report, orderPlaced },
    brought.lastError,
  );
  if (result.decision.kind === "launched" && args.taskRun !== null) {
    await markRunWorking(args.taskRun, args.turnId);
  }
  return result;
}

/**
 * The runner of a task run's chat turn started: the run is working now (taskRuns.turnRunning).
 * Errors are only logged: the run card then says Starting a little longer.
 */
async function markRunWorking(run: string, turnId: string): Promise<void> {
  try {
    const [{ runMutation }, taskRuns] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/taskRuns"),
    ]);
    await runMutation(taskRuns.turnRunning, { run, turnId });
  } catch (error) {
    console.warn(
      `markRunWorking ${run}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * A new run token for this task run's chat turn, with the board field of its turn input, or why
 * there is none (the run ended, or this chat turn is no longer the run's current one). Called
 * only inside machineStartStep.
 */
async function mintRunToken(
  run: string,
  turnId: string,
): Promise<{ board: TurnBoard; token: string } | string> {
  const [{ runMutation }, taskRuns, { isBoardError }] = await Promise.all([
    import("@birdwatch/factory-backend/functions"),
    import("@birdwatch/factory-backend/taskRuns"),
    import("@birdwatch/factory-backend/lib/errors"),
  ]);
  try {
    const minted = await runMutation(taskRuns.mintToken, { run, turnId });
    const url = boardMcpUrl(process.env.SITE_URL)!;
    return {
      token: minted.token,
      board: { url, profile: "task-run", rules: minted.rules, runId: minted.runId },
    };
  } catch (error) {
    if (isBoardError(error)) return "This task run has ended.";
    throw error;
  }
}

/** A pass that ends the runner start as failed (startup) before bringing the machine up. */
function failedPass(message: string): MachineStepResult {
  return { at: Date.now(), reason: null, decision: { kind: "failed", code: "startup", message } };
}

/** A run order's attempt: 1, 2 or 3 (MAX_ATTEMPTS). */
function orderAttempt(attempt: number): 1 | 2 | 3 {
  if (attempt === 1 || attempt === 2 || attempt === 3) return attempt;
  throw new FatalError(`A run order's attempt is 1, 2 or 3, not ${attempt}.`);
}

/** Tells the person what the runner start on the machine is waiting for. */
async function noteMachine(sessionId: string, turnId: string, note: MachineNote): Promise<void> {
  "use step";
  await appendEvents(sessionId, [
    { type: "notice", turnId, level: "info", code: note, message: NOTES[note] },
  ]);
}

/**
 * Writes the signed stop order for this chat turn to the machine, then waits, up to STOP_WAIT_MS,
 * until stopSettled says nothing more will come of it: the supervisor has killed the session's
 * runner (it does only while the runner still runs this chat turn), a newer order replaced it, or
 * no supervisor beats. So, as on a sandbox, the runner writes nothing after the chat turn ends.
 * Errors are only logged.
 */
export async function stopOnMachine(args: {
  sessionId: string;
  turnId: string;
  machineId: string;
}): Promise<void> {
  "use step";
  try {
    const [{ runQuery }, machines, machineRedis, { stopOrderKey }] = await Promise.all([
      import("@birdwatch/factory-backend/functions"),
      import("@birdwatch/factory-backend/machines"),
      import("../harness/machines/machine-redis"),
      import("@birdwatch/factory-harness-provider/machine"),
    ]);
    const machine = await runQuery(machines.forHost, { machineId: args.machineId });
    if (!machine || machine.deletedAt !== null) return;
    await machineRedis.placeStopOrder(machine, args.sessionId, args.turnId);
    const orderKey = stopOrderKey(args.turnId);
    const deadline = Date.now() + STOP_WAIT_MS;
    for (;;) {
      const facts = await machineRedis.machineFacts(machine, args.sessionId);
      const beatFresh = machineRedis.isFreshBeat(facts.beat, Date.now());
      if (stopSettled({ ...facts, beatFresh }, orderKey)) return;
      if (Date.now() + STOP_POLL_MS > deadline) {
        console.warn(`stopOnMachine ${args.sessionId}: the supervisor did not confirm the stop.`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
    }
  } catch (error) {
    console.warn(
      `stopOnMachine ${args.sessionId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
