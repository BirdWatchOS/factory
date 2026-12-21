// Task runs (D150, D155; docs/plans/board/04-tasks.md): Send to agent starts Claude Code on a
// task, through the chat's Vercel Workflow chat turns on one of the sender's machines
// (migrations/0011_task_runs.sql). These are the shared contract's names; the task runs pull
// request fills them. The web app's server calls the internal ones (its task run routes, the
// chat turn's workflow run, the minute job); the run card and the lists read the public ones.
import * as z from "zod";

import { boardArg } from "./lib/args";
import { notImplemented } from "./lib/errors";
import { internalMutation, internalQuery } from "./functions";
import {
  internalViewerMutation,
  internalViewerQuery,
  viewerMutation,
  viewerQuery,
} from "./lib/functions";
import { returns } from "./lib/returns";

const taskArg = { ...boardArg, task: z.string() };

/** What the Send menu offers the signed-in person on this task. */
export const options = internalViewerQuery({
  args: taskArg,
  handler: async () => notImplemented("taskRuns.options"),
});

/** Starts a run (one transaction): the checks, the session, the run row and the server moves. */
export const start = internalViewerMutation({
  args: {
    ...taskArg,
    host: z.string().optional(),
    machineId: z.string().optional(),
    model: z.string().optional(),
    authMethod: z.string().optional(),
    note: z.string().optional(),
  },
  returns: returns.taskRun,
  handler: async () => notImplemented("taskRuns.start"),
});

/** Records who pressed Stop, before the host is asked to stop. */
export const stop = internalViewerMutation({
  args: { run: z.string() },
  returns: returns.taskRun,
  handler: async () => notImplemented("taskRuns.stop"),
});

/** A run token for one runner start; refused for an ended run. */
export const mintToken = internalMutation({
  args: { sessionId: z.string() },
  handler: async () => notImplemented("taskRuns.mintToken"),
});

/** Applies a chat turn's end to its run (the outcome table). */
export const turnEnded = internalMutation({
  args: { sessionId: z.string(), turn: z.unknown() },
  handler: async () => notImplemented("taskRuns.turnEnded"),
});

/** Ends a run, once: tokens revoked, the status moves, the reply and the event. */
export const finish = internalMutation({
  args: {
    run: z.string(),
    outcome: z.string(),
    error: z.string().optional(),
    costUsd: z.number().optional(),
  },
  handler: async () => notImplemented("taskRuns.finish"),
});

/** A reply was posted in a task: continue, note or restart its run (the reply table). */
export const afterReply = internalMutation({
  args: { board: z.string(), task: z.number(), n: z.number() },
  handler: async () => notImplemented("taskRuns.afterReply"),
});

/** Starts the oldest queued run on a board when there is room (only with the sandbox). */
export const startNext = internalMutation({
  args: boardArg,
  handler: async () => notImplemented("taskRuns.startNext"),
});

/** The minute job's backstop: lost runs, expired waits and tokens. */
export const backstop = internalMutation({
  args: {},
  handler: async () => notImplemented("taskRuns.backstop"),
});

/** A task's latest run, for the run card. */
export const forTask = viewerQuery({
  args: taskArg,
  returns: z.union([returns.taskRun, z.null()]),
  handler: async () => notImplemented("taskRuns.forTask"),
});

/** Every run of a task, newest first (the "..." menu's Agent runs). */
export const listForTask = viewerQuery({
  args: { ...taskArg, before: z.string().optional() },
  returns: returns.taskRuns,
  handler: async () => notImplemented("taskRuns.listForTask"),
});

/** Board owners: the board's runs, newest first (Settings, Agent runs). */
export const listForBoard = viewerQuery({
  args: { ...boardArg, person: z.string().optional(), before: z.string().optional() },
  returns: returns.taskRuns,
  handler: async () => notImplemented("taskRuns.listForBoard"),
});

/** Marks the latest run's ending seen by the sender or the assignee. */
export const seen = viewerMutation({
  args: { run: z.string() },
  returns: returns.mark,
  handler: async () => notImplemented("taskRuns.seen"),
});

/** The kind of a token, for the MCP server's tool set (person, service or task). */
export const tokenKind = internalQuery({
  args: { token: z.string() },
  handler: async () => notImplemented("taskRuns.tokenKind"),
});
