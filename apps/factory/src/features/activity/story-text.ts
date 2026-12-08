import { actorParts, type ActivityRow } from "~/lib/board";

import { rootTitle } from "../search/root-target";

import { previewText } from "~/lib/preview-text";

import type { ActivityStory } from "./group-events";
import { eventWords } from "./verbs";

function comparisonText(text: string): string {
  return cleanStoryTitle(previewText(text))
    .replace(/@\[([^\]\s]+)\]/g, (_, actor: string) => `@${actorParts(actor).name}`)
    .replace(/^(?:@[\p{L}\p{N}_+.-]+[\s,:]*)+/u, "")
    .trim()
    .toLowerCase();
}

export function previewRepeatsSubject(preview: string, subject: string): boolean {
  // Server titles longer than 120 characters end in "…".
  const title = comparisonText(subject);
  const body = comparisonText(preview);
  if (!title) return false;
  if (body === title) return true;
  if (!title.endsWith("…")) return false;
  const prefix = title.slice(0, -1).trimEnd();
  return prefix.length > 0 && !preview.trim().includes("\n") && body.startsWith(prefix);
}

export function storyTitle(story: ActivityStory): string | null {
  const root = story.rows.find(
    (row) => row.message?.id === story.thread && !row.message.deleted,
  )?.message;
  if (!root) return null;
  return rootTitle({
    title: root.title,
    text: root.excerpt,
    kind: root.kind ?? (root.task ? "task" : "thread"),
  });
}

/** Punctuation closing a first-line heading is not part of its list title. */
export function cleanStoryTitle(title: string): string {
  return title.trimEnd().replace(/[:.]$/, "");
}

/** Inbox excerpts have already replaced stored mentions with plain handles. */
export function restorePreviewMentions(text: string, actors: readonly string[]): string {
  const byName = new Map<string, string | null>();
  for (const actor of actors) {
    const name = actorParts(actor).name;
    byName.set(name, byName.has(name) && byName.get(name) !== actor ? null : actor);
  }
  return text.replace(
    /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_+.-]+)/gu,
    (match, prefix: string, name: string) => {
      const handle = byName.has(name) ? name : name.replace(/[.,]+$/, "");
      const actor = byName.get(handle);
      return actor ? `${prefix}@[${actor}]${name.slice(handle.length)}` : match;
    },
  );
}

/** The event's verb and channel; the subject line carries the thread number. */
export function storySentence(row: ActivityRow, glyph?: (name: string) => string | null): string {
  const sentence = eventWords(row, glyph)
    .sentence.trim()
    .replace(`task #${row.event.subject}`, "a task");
  return row.event.channel &&
    row.event.type !== "channel.created" &&
    row.event.type !== "task.moved"
    ? `${sentence} in #${row.event.channel}`
    : sentence;
}

export function earlierUpdatesLabel(count: number, expanded: boolean): string {
  return expanded
    ? "Hide earlier updates"
    : `${count} earlier ${count === 1 ? "update" : "updates"}`;
}

/** Density follows the chosen headline, even when its story also contains messages. */
export function isCompactStory(story: ActivityStory): boolean {
  const type = story.headline.event.type;
  return type === "reaction.added" || type === "link.added" || type === "link.removed";
}
