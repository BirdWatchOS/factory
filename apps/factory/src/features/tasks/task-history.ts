// A task's history in its chat, as in Linear: quiet one-line rows between the replies, in time
// order ("Maya changed status from Todo to In Progress", "Maya assigned Toan", "Maya set
// priority to High", "Maya added the label area: db", "Maya sent this to Claude (Maya's box,
// Sonnet)", "Claude via Maya finished"). getThread returns the task's last 200 task
// events and label changes (taskEvents) beside the replies; the panel merges them by time here. More than 3 status changes in a row by one person
// within 5 minutes collapse to one row ("Maya changed status 4 times") that opens to show them.
import { labelText } from "~/components/label-chips";
import { CHAT_HARNESS } from "~/features/harness-chat/model-menu";
import { PRIORITY_LIST_ORDER, taskPriorityLabel } from "~/components/task-priority";
import { taskStatusLabel } from "~/components/task-status";
import type { ThreadData } from "~/data/optimistic";
import { TASK_STATUS_IDS, type TaskPriority, type TaskStatus } from "~/lib/board";

import { eventWords, numberList } from "../activity/verbs";

export type TaskEvent = NonNullable<ThreadData["taskEvents"]>[number];

/** One history row: one event, or a run of status changes by one person. */
export interface HistoryEntry {
  key: string;
  at: number;
  /** Who made the change; null for a change nobody made by hand (a deleted blocker). */
  by: string | null;
  /** Oldest first. More than one only for a collapsed run of status changes. */
  events: TaskEvent[];
}

export type TaskChatItem<R> =
  | { kind: "message"; row: R }
  | { kind: "history"; entry: HistoryEntry };

/** How many status changes in a row stay as rows of their own. */
const COLLAPSE_AFTER = 3;
/** The time a collapsed run of status changes may span. */
const COLLAPSE_MS = 5 * 60_000;

function statusOf(value: unknown): TaskStatus | null {
  return TASK_STATUS_IDS.find((status) => status === value) ?? null;
}

function priorityOf(value: unknown): TaskPriority | null {
  return PRIORITY_LIST_ORDER.find((priority) => priority === value) ?? null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function list(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

/** The longest reason a converted task's history row quotes. */
const REASON_MAX = 120;

function shortReason(value: unknown): string | null {
  const reason = text(value);
  if (!reason) return null;
  return reason.length > REASON_MAX ? `${reason.slice(0, REASON_MAX - 1).trimEnd()}…` : reason;
}

/** What an old hold meant, in words. */
function holdWords(kind: string | null): string {
  switch (kind) {
    case "awaiting_approval":
      return "waiting for approval";
    case "needs_input":
      return "waiting for an answer";
    case "edited":
      return "on hold after its brief was edited";
    default:
      return "on hold";
  }
}

/**
 * What a task was before tasks got statuses, from its converted event's `was` ({ state, hold,
 * reason, assignee }): "ready", "failed: the build broke", "on hold, assigned to Maya". Null
 * when the event says nothing.
 */
export function convertedWas(was: unknown, nameOf: (actor: string) => string): string | null {
  if (!was || typeof was !== "object") return null;
  const { state, hold, reason, assignee } = was as Record<string, unknown>;
  const holdInfo = hold && typeof hold === "object" ? (hold as Record<string, unknown>) : null;
  let words: string | null = null;
  switch (text(state)) {
    case null:
      break;
    case "waiting":
      words = "waiting for its blockers";
      break;
    case "ready":
      words = "ready";
      break;
    case "claimed":
      words = "claimed";
      break;
    case "blocked":
      words = holdWords(text(holdInfo?.kind));
      break;
    case "failed":
      words = "failed";
      break;
    default:
      words = text(state);
  }
  const why = shortReason(holdInfo?.reason) ?? shortReason(reason);
  if (words && why && (text(state) === "failed" || text(state) === "blocked")) {
    words = `${words}: ${why}`;
  }
  const who = text(assignee);
  if (who) words = words ? `${words}, assigned to ${nameOf(who)}` : `assigned to ${nameOf(who)}`;
  return words;
}

/** What a history row says: after the person's name, or a whole line when `system`. */
export interface HistoryWords {
  sentence: string;
  system: boolean;
}

/**
 * The words of one task event in the task's own chat, or null for events the chat leaves out
 * (the task's creation, which the opening post shows, and repeats such as a renewed claim).
 */
export function historyWords(
  event: TaskEvent,
  nameOf: (actor: string) => string,
): HistoryWords | null {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const system = event.by === null;
  switch (event.type) {
    case "task.created":
      return null;
    case "task.status_changed": {
      const from = statusOf(payload.from);
      const to = statusOf(payload.to);
      if (!to) return { sentence: system ? "Status changed" : "changed status", system };
      if (event.cause === "converted") {
        const was = convertedWas(payload.was, nameOf);
        return {
          sentence: `Moved to ${taskStatusLabel(to)} when tasks got statuses.${was ? ` It was ${was}.` : ""}`,
          system: true,
        };
      }
      const change = from
        ? `from ${taskStatusLabel(from)} to ${taskStatusLabel(to)}`
        : `to ${taskStatusLabel(to)}`;
      return { sentence: system ? `Status changed ${change}` : `changed status ${change}`, system };
    }
    case "task.assigned": {
      const to = text(payload.to) ?? text(payload.for);
      if (!to)
        return { sentence: system ? "The assignee was removed" : "removed the assignee", system };
      if (system) return { sentence: `Assigned to ${nameOf(to)}`, system };
      if (event.by && (event.by.actor === to || event.by.principal === to)) {
        return { sentence: "assigned themselves", system };
      }
      return { sentence: `assigned ${nameOf(to)}`, system };
    }
    case "task.priority_changed": {
      const to = priorityOf(payload.to);
      return !to || to === "none"
        ? { sentence: system ? "The priority was removed" : "removed the priority", system }
        : {
            sentence: `${system ? "Priority set" : "set priority"} to ${taskPriorityLabel(to)}`,
            system,
          };
    }
    case "task.blockers_changed": {
      const added = list(payload.added);
      const removed = list(payload.removed);
      if (event.cause === "deleted" && removed.length > 0) {
        return {
          sentence: `${numberList(removed)} no longer blocks this task: it was deleted`,
          system: true,
        };
      }
      if (added.length > 0 && removed.length === 0) {
        return { sentence: `marked it as blocked by ${numberList(added)}`, system };
      }
      if (removed.length > 0 && added.length === 0) {
        return { sentence: `removed ${numberList(removed)} from the blockers`, system };
      }
      return { sentence: "changed the blockers", system };
    }
    case "task.description_edited":
      return { sentence: "edited the description", system };
    case "task.run_started":
    case "task.run_asked":
    case "task.run_ended":
      return runWords(event.type, payload, nameOf, system);
    case "labels.changed":
      return labelWords(payload, system);
    default: {
      // Everything else in the Activity feed's words, about "the task".
      const words = eventWords({ event: { ...event, subject: null }, message: null });
      return words.quiet ? null : { sentence: words.sentence, system: words.system };
    }
  }
}

/** "Sonnet" for a known model, "the default model" for the harness's default. */
function modelWords(model: string | null): string | null {
  if (!model) return null;
  if (model === "default") return "the default model";
  return CHAT_HARNESS.models.find((entry) => entry.id === model)?.label ?? model;
}

/**
 * A task run's history rows (Send to agent, D150): "Maya sent this to Claude (Maya's box,
 * Sonnet)", "Claude via Maya is waiting for Toan", "Claude via Maya finished", "Claude via Maya
 * was stopped by Toan", "Claude via Maya failed: The runner could not start".
 */
function runWords(
  type: "task.run_started" | "task.run_asked" | "task.run_ended",
  payload: Record<string, unknown>,
  nameOf: (actor: string) => string,
  system: boolean,
): HistoryWords {
  if (type === "task.run_started") {
    const where = [text(payload.machine), modelWords(text(payload.model))].filter(Boolean);
    const detail = where.length > 0 ? ` (${where.join(", ")})` : "";
    return { sentence: `${system ? "Sent to Claude" : "sent this to Claude"}${detail}`, system };
  }
  if (type === "task.run_asked") {
    const asked = text(payload.asked);
    return {
      sentence: asked ? `is waiting for ${nameOf(asked)}` : "is waiting for a reply",
      system,
    };
  }
  const error = shortReason(payload.error);
  switch (text(payload.outcome)) {
    case "completed":
      return { sentence: "finished", system };
    case "stopped": {
      const by = text(payload.stoppedBy);
      return { sentence: by ? `was stopped by ${nameOf(by)}` : "was stopped", system };
    }
    case "limit":
      return { sentence: "stopped at a limit", system };
    case "expired":
      return { sentence: "stopped: no reply in 7 days", system };
    case "lost":
      return { sentence: "stopped: its runner was lost", system };
    default:
      return { sentence: error ? `failed: ${error}` : "failed", system };
  }
}

/**
 * A label change's words: "added the label area: db", "removed the label kind", or both in one
 * line. Labels under board.* belong to the board and are left out; null when nothing is left.
 */
function labelWords(payload: Record<string, unknown>, system: boolean): HistoryWords | null {
  const set =
    payload.set && typeof payload.set === "object"
      ? Object.entries(payload.set as Record<string, unknown>)
          .filter(([key]) => !key.startsWith("board."))
          .map(([key, value]) => labelText(key, typeof value === "string" ? value : ""))
      : [];
  const unset = list(payload.unset).filter((key) => !key.startsWith("board."));
  const words = (verb: string, labels: string[]) =>
    `${verb} the ${labels.length === 1 ? "label" : "labels"} ${labels.join(", ")}`;
  const parts = [
    ...(set.length > 0 ? [words("added", set)] : []),
    ...(unset.length > 0 ? [words("removed", unset)] : []),
  ];
  if (parts.length === 0) return null;
  const sentence = parts.join(" and ");
  return {
    sentence: system ? `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}` : sentence,
    system,
  };
}

function actorOf(event: TaskEvent): string | null {
  return event.by?.actor ?? null;
}

/**
 * The replies and the task's history in time order. `events` come newest first, as getThread
 * returns them. Only events inside the loaded replies' span show: from the first loaded reply
 * (or the start, with the opening post loaded) to the last (or now, at the live end). A history
 * event at the same time as a reply goes first.
 */
export function mergeTaskHistory<R extends { message: { createdAt: number } }>(
  rows: readonly R[],
  events: readonly TaskEvent[],
  span: { from: number | null; to: number | null },
): TaskChatItem<R>[] {
  const inSpan = events
    .filter(
      (event) =>
        (span.from === null || event.at >= span.from) &&
        (span.to === null || event.at <= span.to) &&
        historyWords(event, String) !== null,
    )
    .sort((a, b) => a.at - b.at || a.seq - b.seq);
  const items: TaskChatItem<R>[] = [];
  let next = 0;
  for (const row of rows) {
    while (next < inSpan.length && inSpan[next]!.at <= row.message.createdAt) {
      items.push(historyItem(inSpan[next]!));
      next += 1;
    }
    items.push({ kind: "message", row });
  }
  for (; next < inSpan.length; next += 1) items.push(historyItem(inSpan[next]!));
  return collapseStatusRuns(items);
}

function historyItem<R>(event: TaskEvent): TaskChatItem<R> {
  return {
    kind: "history",
    entry: { key: `event:${event.seq}`, at: event.at, by: actorOf(event), events: [event] },
  };
}

/** Runs of more than 3 status changes in a row by one person within 5 minutes become one row. */
function collapseStatusRuns<R>(items: readonly TaskChatItem<R>[]): TaskChatItem<R>[] {
  const out: TaskChatItem<R>[] = [];
  let run: HistoryEntry[] = [];
  const flush = () => {
    if (run.length > COLLAPSE_AFTER) {
      const first = run[0]!;
      const events = run.flatMap((entry) => entry.events);
      out.push({
        kind: "history",
        entry: { key: `${first.key}+${run.length}`, at: run.at(-1)!.at, by: first.by, events },
      });
    } else {
      for (const entry of run) out.push({ kind: "history", entry });
    }
    run = [];
  };
  for (const item of items) {
    const entry = item.kind === "history" ? item.entry : null;
    const event = entry?.events[0];
    const status = entry && event?.type === "task.status_changed" && entry.by !== null;
    if (status) {
      const head = run[0];
      if (head && (head.by !== entry.by || entry.at - head.at > COLLAPSE_MS)) flush();
      run.push(entry);
      continue;
    }
    flush();
    out.push(item);
  }
  flush();
  return out;
}

/** "changed status 4 times": the words of a collapsed run. */
export function collapsedWords(entry: HistoryEntry): string {
  return `changed status ${entry.events.length} times`;
}
