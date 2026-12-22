// The task run routes behind /api/chat/task-runs (D150, design 2.4): whether the signed-in person
// may send at all (availability), what the Send menu offers, starting a run on one of the sender's own machines, stopping one, and Show work. handleChatApi
// (server/chat-api.ts) makes the same build, cross-site and sign-in checks first. The backend
// checks who may send and the task (packages/backend/src/taskRuns.ts); this file adds the
// machine's live facts in Redis (its subscription login and its supervisor's version) and starts
// the chat turn. Machines only: no sandbox and no API key (O80).
import { api } from "@birdwatch/factory-backend/api";
import { type Identity, runMutation, runQuery } from "@birdwatch/factory-backend/functions";
import { runsEnabled } from "@birdwatch/factory-backend/lib/taskRuns";

import type {
  StartTaskRunResponse,
  StopTaskRunResponse,
  TaskRunAvailability,
  TaskRunMachine,
  TaskRunOptionsResponse,
} from "~/harness/api-types";
import { type ChatRoute, parseAfter, parseTaskRunBody } from "~/harness/chat-request";
import { missingMachineConfig } from "~/harness/machines/config";
import { readEvents, runningTurn } from "~/harness/redis";
import { taskRunHosts } from "~/harness/task-run";

import {
  forHost,
  machineReadiness,
  machineRefusal,
  type Refusal,
  STILL_STOPPING,
} from "./task-run-checks";
import { registerTaskRunHooks, stopSessionTurn } from "./task-runs";
import { startTaskTurn } from "./task-run-turns";

type TaskRunRoute = Extract<
  ChatRoute,
  {
    kind: "taskRun" | "taskRunOptions" | "taskRunAvailability" | "taskRunStop" | "taskRunEvents";
  }
>;

/** The hosts taskRunHosts offers, with each machine's live facts; deleted ones are left out. */
async function liveMachines(
  list: ReadonlyArray<{ machineId: string; name: string }>,
): Promise<TaskRunMachine[]> {
  const machines: TaskRunMachine[] = [];
  for (const host of taskRunHosts(list)) {
    const machine = await forHost(host.machineId);
    if (!machine || machine.deletedAt !== null) continue;
    machines.push({
      machineId: host.machineId,
      name: host.name,
      ...(await machineReadiness(machine)),
    });
  }
  return machines;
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

  if (route.kind === "taskRunAvailability") {
    const found = await runQuery(api.taskRuns.availability, {}, { identity });
    const response: TaskRunAvailability = {
      enabled: found.enabled,
      missing: missingMachineConfig(),
      machines: await liveMachines(found.machines),
    };
    return { status: 200, body: response };
  }

  if (route.kind === "taskRunOptions") {
    const board = url.searchParams.get("board") ?? "";
    const task = url.searchParams.get("task") ?? "";
    const options = await runQuery(api.taskRuns.options, { board, task }, { identity });
    const missing = missingMachineConfig();
    const machines = await liveMachines(options.machines);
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
    // Send carries on in the last run's session on this machine: never while a chat turn there
    // still runs (the last run is still stopping), so no chat turn of an ended run meets this one.
    const reuse = options.reuse?.machineId === host.machineId ? options.reuse.sessionId : null;
    if (reuse !== null && (await runningTurn(reuse)) !== null) {
      return refuse({ status: 409, code: "run_stopping", message: STILL_STOPPING });
    }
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
    // The run has ended failed when its first turn did not start. An API key chat that started
    // after the checks above gets the same refusal the checks give.
    const turn = await startTaskTurn(started.turn);
    if ("error" in turn) {
      if (turn.code === "api_key_chat") {
        return refuse({ status: 409, code: "api_key_chat", message: turn.error });
      }
      if (turn.code === "busy") {
        return refuse({ status: 409, code: "run_stopping", message: STILL_STOPPING });
      }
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
