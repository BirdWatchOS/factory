// What each event says, in plain words. The headline reads "<who> <sentence>", and so does each
// of the story's earlier events when the row is expanded.
import { actorName, type ActivityRow } from "~/lib/board";

export interface EventWords {
  /** After the actor's name: "completed the task", "replied". For system events, a whole line. */
  sentence: string;
  /** Text worth showing under the headline: a reason, a result or a question. */
  detail: string | null;
  /** Happened on its own (a lease ran out, needs were met): no person to name. */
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
    case "task.claimed":
      return { ...base, sentence: `claimed ${task}` };
    case "task.renewed":
      return { ...base, sentence: `renewed the claim on ${task}`, quiet: true };
    case "task.released":
      return { ...base, sentence: `released ${task}` };
    case "task.completed":
      return { ...base, sentence: `completed ${task}`, detail: text(payload.result) };
    case "task.failed":
      return { ...base, sentence: `failed ${task}`, detail: text(payload.reason) };
    case "task.blocked": {
      const kind = text(payload.kind);
      const detail = text(payload.reason);
      if (kind === "needs_input")
        return { ...base, sentence: `asked a question about ${task}`, detail };
      if (kind === "awaiting_approval")
        return { ...base, sentence: `asked for approval on ${task}`, detail };
      if (kind === "edited")
        return { ...base, sentence: `put ${task} on hold after the brief changed`, detail };
      return { ...base, sentence: `put ${task} on hold`, detail };
    }
    case "task.unblocked":
      return { ...base, sentence: `resumed ${task}` };
    case "task.reopened":
      return { ...base, sentence: `reopened ${task}` };
    case "task.canceled":
      return { ...base, sentence: `canceled ${task}`, detail: text(payload.reason) };
    case "task.expired":
      return { ...base, sentence: `The claim expired for ${task}`, system: true };
    case "task.ready":
      return {
        ...base,
        sentence: `Ready to claim ${task}`,
        system: true,
        // Ready right after it was created or unblocked is not news of its own.
        quiet: event.cause === "created" || event.cause === "unblocked",
      };
    case "task.assigned": {
      const to = text(payload.for);
      return to
        ? { ...base, sentence: `assigned ${task} to ${actorName(to)}` }
        : { ...base, sentence: `removed the assignee from ${task}` };
    }
    case "task.needs_changed": {
      const needs = list(payload.needs);
      return needs.length > 0
        ? { ...base, sentence: `made ${task} wait for ${numberList(needs)}` }
        : { ...base, sentence: `removed the dependencies of ${task}` };
    }
    default:
      return { ...base, sentence: event.type.replace(/[._]/g, " ") };
  }
}
