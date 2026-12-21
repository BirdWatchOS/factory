// Browser calls to the task run routes under /api/chat/task-runs (D150; served by
// server/task-runs-api.ts): whether the signed-in person may send at all, what the Send menu
// offers for a task, Send, Stop and Show work. Board reads of runs (a task's latest run, its runs,
// the board's runs) go through the backend's public functions instead (queries below).
import { queryOptions } from "@tanstack/react-query";

import { boardQuery } from "~/data/board-query";
import type {
  EventsResponse,
  StartTaskRunResponse,
  StopTaskRunResponse,
  TaskRunAvailability,
  TaskRunOptionsResponse,
} from "~/harness/api-types";
import { ChatApiError, request } from "~/features/harness-chat/api";
import { api } from "~/lib/api";

import type { startBody } from "./run-model";

const base = "/api/chat/task-runs";
const runPath = (run: string) => `${base}/${encodeURIComponent(run)}`;

export const taskRunApi = {
  availability: (signal?: AbortSignal) =>
    request<TaskRunAvailability>(`${base}/availability`, signal ? { signal } : {}),
  options: (board: string, task: string, signal?: AbortSignal) =>
    request<TaskRunOptionsResponse>(
      `${base}/options?board=${encodeURIComponent(board)}&task=${encodeURIComponent(task)}`,
      signal ? { signal } : {},
    ),
  start: (body: ReturnType<typeof startBody>) =>
    request<StartTaskRunResponse>(base, { method: "POST", body: JSON.stringify(body) }),
  stop: (run: string) => request<StopTaskRunResponse>(`${runPath(run)}/stop`, { method: "POST" }),
  events: (run: string, after: number, signal?: AbortSignal) =>
    request<EventsResponse>(`${runPath(run)}/events?after=${after}`, signal ? { signal } : {}),
};

function isFinal(error: unknown): boolean {
  return error instanceof ChatApiError && error.status >= 400 && error.status < 500;
}

export const taskRunKeys = {
  availability: ["task-runs", "availability"] as const,
  options: (board: string, task: string) => ["task-runs", "options", board, task] as const,
  events: (run: string) => ["task-runs", "events", run] as const,
};

/**
 * Whether the signed-in person may send tasks at all: read once per minute at most, never
 * polled. Opening the Send menu reads the task's own options, which are always fresh.
 */
export function availabilityQuery() {
  return queryOptions({
    queryKey: taskRunKeys.availability,
    queryFn: ({ signal }) => taskRunApi.availability(signal),
    staleTime: 60_000,
    retry: (count, error) => !isFinal(error) && count < 2,
  });
}

/** What the Send menu offers on this task: read each time the menu opens. */
export function optionsQuery(board: string, task: string) {
  return queryOptions({
    queryKey: taskRunKeys.options(board, task),
    queryFn: ({ signal }) => taskRunApi.options(board, task, signal),
    staleTime: 0,
    retry: (count, error) => !isFinal(error) && count < 1,
  });
}

/** A task's latest run, for the run card (null when it has none). */
export function taskRunQuery(board: string, task: string) {
  return boardQuery(api.taskRuns.forTask, { board, task });
}

/** Every run of a task, newest first (the "..." menu's Agent runs). */
export function taskRunsQuery(board: string, task: string, before?: string) {
  return boardQuery(api.taskRuns.listForTask, {
    board,
    task,
    ...(before !== undefined ? { before } : {}),
  });
}

/** The board's runs for owners (Settings → Agent runs), newest first. */
export function boardRunsQuery(board: string, person?: string, before?: string) {
  return boardQuery(api.taskRuns.listForBoard, {
    board,
    ...(person ? { person } : {}),
    ...(before !== undefined ? { before } : {}),
  });
}
