// What each event says, in plain words. The headline reads "<who> <sentence>", and so does each
// of the story's earlier events when the row is expanded.
import { PRIORITY_LIST_ORDER, taskPriorityLabel } from "~/components/task-priority";
import { taskStatusLabel } from "~/components/task-status";
import {
  actorName,
  type ActivityRow,
  TASK_STATUS_IDS,
  type TaskPriority,
  type TaskStatus,
} from "~/lib/board";

export interface EventWords {
  /** After the actor's name: "completed the task", "replied". For system events, a whole line. */
  sentence: string;
  /** Text worth showing under the headline: a reason, a result or a question. */
  detail: string | null;
  /** Happened on its own (a deleted task left its blockers): no person to name. */
  system: boolean;
  /** Left out of the story's earlier events, such as a repeat of the headline's own news. */
  quiet: boolean;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function list(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function taskStatusOf(value: unknown): TaskStatus | null {
  return TASK_STATUS_IDS.find((status) => status === value) ?? null;
}

function priorityOf(value: unknown): TaskPriority | null {
  return PRIORITY_LIST_ORDER.find((priority) => priority === value) ?? null;
}

/** "#3, #5 and #8". */
export function numberList(ids: readonly string[]): string {
  const tags = ids.map((id) => `#${id}`);
  if (tags.length <= 1) return tags.join("");
  return `${tags.slice(0, -1).join(", ")} and ${tags.at(-1)}`;
}

/**
 * The words for one event. `glyph` turns a stored reaction name into its emoji, when the emoji
 * table has loaded; without it the name shows as :name:.
 */
export function eventWords(
  row: ActivityRow,
  glyph: (name: string) => string | null = () => null,
): EventWords {
  const { event, message } = row;
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  const isReply = Boolean(message?.re);
  const isTask =
    (message?.kind === "task" || (message?.kind === undefined && Boolean(message?.task))) &&
    !isReply;
  const task = event.subject ? `task #${event.subject}` : "the task";
  const base = { detail: null, system: event.by === null, quiet: false };
  switch (event.type) {
    case "message.posted":
      return isReply
        ? { ...base, sentence: "replied" }
        : // A task's first message is posted right before task.created, which says it better.
          { ...base, sentence: "posted", quiet: isTask };
    case "message.edited":
      return { ...base, sentence: isReply ? "edited a reply" : "edited it" };
    case "message.deleted":
      return { ...base, sentence: "deleted a message" };
    case "reaction.added": {
      const name = text(payload.emoji);
      const shown = name ? (glyph(name) ?? `:${name}:`) : "";
      return { ...base, sentence: `reacted ${shown}`.trim() };
    }
    case "reaction.removed":
      return { ...base, sentence: "took back a reaction", quiet: true };
    case "channel.created":
      return { ...base, sentence: `created #${event.channel ?? text(payload.path) ?? ""}` };
    case "link.added":
      return {
        ...base,
        sentence:
          event.by === null
            ? "Linked to its original thread"
            : `linked a ${isTask ? "task" : "thread"}`,
        quiet: event.by === null,
      };
    case "link.removed":
      return { ...base, sentence: `unlinked a ${isTask ? "task" : "thread"}` };
    case "task.moved":
      return {
        ...base,
        sentence: `${event.by === null ? "Moved" : "moved"} the task out of ${event.channel ? `#${event.channel}` : "its original channel"}`,
      };
    case "task.created":
      return { ...base, sentence: `created ${task}` };
    case "task.description_edited":
      return {
        ...base,
        sentence: payload.restoredFrom
          ? `restored an earlier description of ${task}`
          : `edited the description of ${task}`,
      };
    case "task.status_changed": {
      const to = taskStatusOf(payload.to);
      return to
        ? { ...base, sentence: `moved ${task} to ${taskStatusLabel(to)}` }
        : { ...base, sentence: `changed the status of ${task}` };
    }
    case "task.priority_changed": {
      const to = priorityOf(payload.to);
      return !to || to === "none"
        ? { ...base, sentence: `removed the priority of ${task}` }
        : { ...base, sentence: `set the priority of ${task} to ${taskPriorityLabel(to)}` };
    }
    case "task.assigned": {
      // `to` today; tasks assigned before statuses carry `for`.
      const to = text(payload.to) ?? text(payload.for);
      if (!to) return { ...base, sentence: `removed the assignee from ${task}` };
      // Starting an unassigned task assigns it to whoever started it.
      if (event.cause === "started") {
        return { ...base, sentence: `${actorName(to)} took ${task}`, system: true, quiet: true };
      }
      return { ...base, sentence: `assigned ${task} to ${actorName(to)}` };
    }
    case "task.blockers_changed": {
      const added = list(payload.added);
      const removed = list(payload.removed);
      if (event.cause === "deleted" && removed.length > 0) {
        return {
          ...base,
          sentence: `${numberList(removed)} no longer blocks ${task}: it was deleted`,
          system: true,
        };
      }
      if (added.length > 0 && removed.length === 0) {
        return { ...base, sentence: `marked ${task} as blocked by ${numberList(added)}` };
      }
      if (removed.length > 0 && added.length === 0) {
        return { ...base, sentence: `removed ${numberList(removed)} from the blockers of ${task}` };
      }
      return { ...base, sentence: `changed the blockers of ${task}` };
    }
    case "task.canceled":
      return event.cause === "deleted"
        ? { ...base, sentence: `${task} moved to Canceled: it was deleted`, system: true }
        : { ...base, sentence: `canceled ${task}`, detail: text(payload.reason) };
    // Events from before tasks had statuses, worded for today's tasks.
    case "task.claimed":
      return { ...base, sentence: `started ${task}` };
    case "task.renewed":
      return { ...base, sentence: `kept working on ${task}`, quiet: true };
    case "task.released":
      return { ...base, sentence: `stopped working on ${task}` };
    case "task.completed":
      return { ...base, sentence: `completed ${task}`, detail: text(payload.result) };
    case "task.failed":
      return { ...base, sentence: `stopped ${task}: it failed`, detail: text(payload.reason) };
    case "task.blocked": {
      const kind = text(payload.kind);
      const detail = text(payload.reason);
      if (kind === "needs_input")
        return { ...base, sentence: `asked a question about ${task}`, detail };
      if (kind === "awaiting_approval")
        return { ...base, sentence: `asked for approval on ${task}`, detail };
      return { ...base, sentence: `paused ${task}`, detail };
    }
    case "task.unblocked":
      return { ...base, sentence: `resumed ${task}` };
    case "task.reopened":
      return { ...base, sentence: `reopened ${task}` };
    case "task.expired":
      return { ...base, sentence: `Work on ${task} stopped`, system: true };
    case "task.ready":
      return {
        ...base,
        sentence: `${task.replace(/^task/, "Task")} could start`,
        system: true,
        // Ready right after it was created or unblocked is not news of its own.
        quiet: event.cause === "created" || event.cause === "unblocked",
      };
    case "task.run_started":
      return { ...base, sentence: `sent ${task} to Claude` };
    case "task.run_asked":
      return { ...base, sentence: `asked a question in ${task}`, quiet: true };
    case "task.run_ended":
      switch (text(payload.outcome)) {
        case "completed":
          return { ...base, sentence: `finished working on ${task}` };
        case "stopped":
          return { ...base, sentence: `stopped working on ${task}` };
        default:
          return { ...base, sentence: `could not finish ${task}` };
      }
    case "task.needs_changed": {
      const needs = list(payload.needs);
      return needs.length > 0
        ? { ...base, sentence: `marked ${task} as blocked by ${numberList(needs)}` }
        : { ...base, sentence: `removed the blockers of ${task}` };
    }
    default:
      return { ...base, sentence: event.type.replace(/[._]/g, " ") };
  }
}
