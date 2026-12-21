// The task run routes behind /api/chat/task-runs (D150, design 2.4): what the Send menu offers,
// starting a run on one of the sender's own machines, stopping one, and Show work. handleChatApi
// (server/chat-api.ts) makes the same build, cross-site and sign-in checks first. The backend
// checks who may send and the task (packages/backend/src/taskRuns.ts); this file adds the
// machine's live facts in Redis (its subscription login and its supervisor's version) and starts
// the chat turn. Machines only: no sandbox and no API key (O80).
import { api } from "@birdwatch/factory-backend/api";
import { type Identity, runMutation, runQuery } from "@birdwatch/factory-backend/functions";
import { runsEnabled } from "@birdwatch/factory-backend/lib/taskRuns";
import { SUPERVISOR_VERSION } from "@birdwatch/factory-harness-provider/supervisor-files";

import type {
  ApiErrorCode,
  StartTaskRunResponse,
  StopTaskRunResponse,
  TaskRunMachine,
  TaskRunOptionsResponse,
} from "~/harness/api-types";
import { type ChatRoute, parseAfter, parseTaskRunBody } from "~/harness/chat-request";
import { missingMachineConfig } from "~/harness/machines/config";
import { isFreshBeat, machineFacts, readLogins } from "~/harness/machines/machine-redis";
import { readEvents } from "~/harness/redis";
import { taskRunHosts } from "~/harness/task-run";

import { registerTaskRunHooks, stopSessionTurn } from "./task-runs";
import { startTaskTurn } from "./task-run-turns";

type TaskRunRoute = Extract<
  ChatRoute,
  { kind: "taskRun" | "taskRunOptions" | "taskRunStop" | "taskRunEvents" }
>;

/** A refusal before anything started: the response's status, code and message. */
export interface Refusal {
  status: number;
  code: ApiErrorCode;
  message: string;
}

type Machine = NonNullable<Awaited<ReturnType<typeof forHost>>>;

async function forHost(machineId: string) {
  return await runQuery(api.machines.forHost, { machineId });
}

/** A machine's live facts for task runs: signed in to the subscription, and a current supervisor. */
export async function machineReadiness(
  machine: Machine,
): Promise<Pick<TaskRunMachine, "upToDate" | "signedIn" | "ready" | "apiKeySession">> {
  let signedIn = false;
  let upToDate = true;
  let apiKeySession = false;
  try {
    signedIn = (await readLogins(machine))["claude-code"]?.loggedIn === true;
    const { beat } = await machineFacts(machine);
    // A machine that is not running reports no version: its next boot installs this one.
    if (isFreshBeat(beat, Date.now())) {
      upToDate = beat.supervisorVersion === SUPERVISOR_VERSION;
      apiKeySession = await runQuery(api.taskRuns.usesApiKey, {
        sessionIds: beat.runners.map((r) => r.sessionId),
      });
    }
  } catch (error) {
    console.error(
      `task runs, machine facts: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { signedIn, upToDate, ready: signedIn && upToDate, apiKeySession };
}

/** Why a run cannot start on this machine, or null when it may (design 2.4). */
export function machineRefusal(
  name: string,
  facts: Pick<TaskRunMachine, "upToDate" | "signedIn">,
): Refusal | null {
  if (!facts.signedIn) {
    return {
      status: 409,
      code: "signed_out",
      message: `Sign in to your Claude subscription on ${name} in Settings → Machines.`,
    };
  }
  if (!facts.upToDate) {
    return {
      status: 409,
      code: "supervisor_outdated",
      message: `Restart ${name} to run tasks on it.`,
    };
  }
  return null;
}

/** Serves one task run route. Throws the backend's errors for handleChatApi to answer. */
export async function dispatchTaskRun(
  route: TaskRunRoute,
  url: URL,
  body: () => Promise<unknown>,
  identity: Identity,
): Promise<{ status: number; body: unknown }> {
  registerTaskRunHooks();
  const refuse = (r: Refusal) => ({
    status: r.status,
    body: { error: { code: r.code, message: r.message } },
  });

  if (route.kind === "taskRunOptions") {
    const board = url.searchParams.get("board") ?? "";
    const task = url.searchParams.get("task") ?? "";
    const options = await runQuery(api.taskRuns.options, { board, task }, { identity });
    const missing = missingMachineConfig();
    const machines: TaskRunMachine[] = [];
    for (const host of taskRunHosts(options.machines)) {
      const machine = await forHost(host.machineId);
      if (!machine || machine.deletedAt !== null) continue;
      machines.push({
        machineId: host.machineId,
        name: host.name,
        ...(await machineReadiness(machine)),
      });
    }
    const response: TaskRunOptionsResponse = {
      enabled: options.enabled,
      missing,
      task: options.task,
      mayPost: options.mayPost,
      finished: options.finished,
      machines,
      authMethods: ["subscription"],
      openRun: options.open?.id ?? null,
      last: options.last,
      authors: options.authors,
      links: options.links,
    };
    return { status: 200, body: response };
  }

  if (route.kind === "taskRun") {
    if (!runsEnabled()) {
      return refuse({
        status: 403,
        code: "runs_disabled",
        message: "Sending tasks to an agent is turned off.",
      });
    }
    const parsed = parseTaskRunBody(await body());
    if ("error" in parsed) return refuse({ status: 400, code: "invalid", message: parsed.error });
    const missing = missingMachineConfig();
    if (missing.length > 0) {
      return refuse({
        status: 400,
        code: "invalid",
        message: `Agents are not set up on this server (${missing.join(", ")}).`,
      });
    }
    // The machine's live facts first, so nothing fails only after the run started.
    const options = await runQuery(
      api.taskRuns.options,
      { board: parsed.board, task: parsed.task },
      { identity },
    );
    const hosts = taskRunHosts(options.machines);
    if (hosts.length === 0) {
      return refuse({
        status: 403,
        code: "no_machine",
        message: "Set up a machine in Settings → Machines to send tasks to an agent.",
      });
    }
    const host = parsed.machineId ? hosts.find((h) => h.machineId === parsed.machineId) : hosts[0];
    const machine = host ? await forHost(host.machineId) : null;
    if (!host || !machine || machine.deletedAt !== null) {
      return refuse({
        status: 409,
        code: "machine_deleted",
        message: "That machine was deleted or is not yours.",
      });
    }
    const refusal = machineRefusal(host.name, await machineReadiness(machine));
    if (refusal) return refuse(refusal);
    const started = await runMutation(
      api.taskRuns.start,
      {
        board: parsed.board,
        task: parsed.task,
        host: "machine",
        machineId: host.machineId,
        ...(parsed.model ? { model: parsed.model } : {}),
        authMethod: "subscription",
        ...(parsed.note ? { note: parsed.note } : {}),
      },
      { identity },
    );
    const turn = await startTaskTurn(started.turn);
    if ("error" in turn) {
      return refuse({ status: 500, code: "internal", message: turn.error });
    }
    const response: StartTaskRunResponse = {
      run: started.run.id,
      sessionId: started.turn.sessionId,
    };
    return { status: 200, body: response };
  }

  const found = await runQuery(api.taskRuns.forRoute, { run: route.run }, { identity });
  if (!found) {
    return refuse({ status: 404, code: "not_found", message: "No such task run." });
  }

  if (route.kind === "taskRunStop") {
    if (!found.mayPost) {
      return refuse({ status: 403, code: "forbidden", message: "You can't stop this run." });
    }
    // stopped_by first: whichever writer ends the run then ends it stopped.
    const stopped = await runMutation(api.taskRuns.stop, { run: route.run }, { identity });
    if (found.run.endedAt === null) {
      await stopSessionTurn(found.sessionId);
      await runMutation(api.taskRuns.finish, { run: route.run, outcome: "stopped" });
    }
    const response: StopTaskRunResponse = { ok: true, moveBack: stopped.moveBack };
    return { status: 200, body: response };
  }

  // Show work: a machine's tools can show its owner's own files, so only the sender sees them.
  if (!found.isSender) {
    return refuse({
      status: 403,
      code: "forbidden",
      message: "Only the person who sent this run sees its work.",
    });
  }
  const after = parseAfter(url.searchParams.get("after"));
  if (after === null) {
    return refuse({
      status: 400,
      code: "invalid",
      message: "after is a whole number of 0 or more.",
    });
  }
  return { status: 200, body: await readEvents(found.sessionId, after) };
}
