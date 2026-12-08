// What each event says, in plain words. The headline reads "<who> <sentence>", and older
// events in the same story fold into a short trail ("claimed by Claude · 2 replies").
import { actorName, type ActivityRow } from "~/lib/board";

export interface EventWords {
  /** After the actor's name: "completed the task", "replied". For system events, a whole line. */
  sentence: string;
  /** A short past tense for the trail: "claimed", "replied". */
  short: string;
  /** Text worth showing under the headline: a reason, a result or a question. */
  detail: string | null;
  /** Happened on its own (a lease ran out, needs were met): no person to name. */
  system: boolean;
  /** Shown in the trail? Repeats of the headline's own news are not. */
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
        ? { ...base, sentence: "replied", short: "replied" }
        : // A task's first message is posted right before task.created, which says it better.
          { ...base, sentence: "posted", short: "posted", quiet: isTask };
    case "message.edited":
      return { ...base, sentence: isReply ? "edited a reply" : "edited it", short: "edited" };
    case "message.deleted":
      return { ...base, sentence: "deleted a message", short: "deleted" };
    case "reaction.added": {
      const name = text(payload.emoji);
      const shown = name ? (glyph(name) ?? `:${name}:`) : "";
      return { ...base, sentence: `reacted ${shown}`.trim(), short: `reacted ${shown}`.trim() };
    }
    case "reaction.removed":
      return { ...base, sentence: "took back a reaction", short: "unreacted", quiet: true };
    case "channel.created":
      return {
        ...base,
        sentence: `created #${event.channel ?? text(payload.path) ?? ""}`,
        short: "created",
      };
    case "link.added":
      return {
        ...base,
        sentence:
          event.by === null
            ? "Linked to its original thread"
            : `linked a ${isTask ? "task" : "thread"}`,
        short: "linked",
        quiet: event.by === null,
      };
    case "link.removed":
      return { ...base, sentence: `unlinked a ${isTask ? "task" : "thread"}`, short: "unlinked" };
    case "task.moved":
      return {
        ...base,
        sentence: `${event.by === null ? "Moved" : "moved"} the task out of ${event.channel ? `#${event.channel}` : "its original channel"}`,
        short: "moved",
      };
    case "task.created":
      return { ...base, sentence: `created ${task}`, short: "created" };
    case "task.claimed":
      return { ...base, sentence: `claimed ${task}`, short: "claimed" };
    case "task.renewed":
      return { ...base, sentence: `renewed the claim on ${task}`, short: "renewed", quiet: true };
    case "task.released":
      return { ...base, sentence: `released ${task}`, short: "released" };
    case "task.completed":
      return {
        ...base,
        sentence: `completed ${task}`,
        short: "completed",
        detail: text(payload.result),
      };
    case "task.failed":
      return {
        ...base,
        sentence: `failed ${task}`,
        short: "failed",
        detail: text(payload.reason),
      };
    case "task.blocked": {
      const kind = text(payload.kind);
      const detail = text(payload.reason);
      if (kind === "needs_input")
        return { ...base, sentence: `asked a question about ${task}`, short: "asked", detail };
      if (kind === "awaiting_approval")
        return {
          ...base,
          sentence: `asked for approval on ${task}`,
          short: "asked for approval",
          detail,
        };
      if (kind === "edited")
        return {
          ...base,
          sentence: `put ${task} on hold after the brief changed`,
          short: "held",
          detail,
        };
      return { ...base, sentence: `put ${task} on hold`, short: "held", detail };
    }
    case "task.unblocked":
      return { ...base, sentence: `resumed ${task}`, short: "resumed" };
    case "task.reopened":
      return { ...base, sentence: `reopened ${task}`, short: "reopened" };
    case "task.canceled":
      return {
        ...base,
        sentence: `canceled ${task}`,
        short: "canceled",
        detail: text(payload.reason),
      };
    case "task.expired":
      return {
        ...base,
        sentence: `The claim expired for ${task}`,
        short: "claim ran out",
        system: true,
      };
    case "task.ready":
      return {
        ...base,
        sentence: `Ready to claim ${task}`,
        short: "ready",
        system: true,
        // Ready right after it was created or unblocked is not news of its own.
        quiet: event.cause === "created" || event.cause === "unblocked",
      };
    case "task.assigned": {
      const to = text(payload.for);
      return to
        ? { ...base, sentence: `assigned ${task} to ${actorName(to)}`, short: "assigned" }
        : { ...base, sentence: `removed the assignee from ${task}`, short: "unassigned" };
    }
    case "task.needs_changed": {
      const needs = list(payload.needs);
      return needs.length > 0
        ? {
            ...base,
            sentence: `made ${task} wait for ${numberList(needs)}`,
            short: "needs changed",
          }
        : { ...base, sentence: `removed the dependencies of ${task}`, short: "needs changed" };
    }
    default:
      return {
        ...base,
        sentence: event.type.replace(/[._]/g, " "),
        short: event.type.replace(/[._]/g, " "),
      };
  }
}
