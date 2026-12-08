// Activity folds into stories: events in a row about one thread (a task's claim, its replies,
// its completion) become one row, headed by its latest substantive update. Pure, so the
// grouping is tested without a browser.
import type { ActivityRow } from "~/lib/board";

import { eventWords } from "./verbs";

/** Events further apart than this start a new story, even on the same thread. */
export const STORY_GAP_MS = 2 * 60 * 60 * 1000;

export interface ActivityStory {
  /** Stable while the story's newest event stays the same. */
  key: string;
  /** The thread's root message number; null for board events such as a new channel. */
  thread: string | null;
  /** A reply to scroll to when the story opens, when its news is a reply. */
  message: string | null;
  channel: string | null;
  /** The latest substantive update, preferring personal news, then other visible events. */
  headline: ActivityRow;
  /** Every event in the story, newest first. */
  rows: ActivityRow[];
  /** When the newest event happened. */
  at: number;
}

/** One kind of older event in a story, with who did it and how often. */
export interface TrailStep {
  short: string;
  actors: string[];
  count: number;
}

function threadOf(row: ActivityRow): string | null {
  if (row.message) return row.message.re ?? row.message.id;
  // A message that is gone still groups with its neighbors by number.
  return row.event.subject;
}

/** Joins pages of events into one list, newest first, each event once. */
export function mergePages(pages: readonly (readonly ActivityRow[])[]): ActivityRow[] {
  const bySeq = new Map<number, ActivityRow>();
  for (const page of pages) {
    for (const row of page) if (!bySeq.has(row.event.seq)) bySeq.set(row.event.seq, row);
  }
  return [...bySeq.values()].sort((a, b) => b.event.seq - a.event.seq);
}

function pickHeadline(rows: readonly ActivityRow[]): ActivityRow {
  const words = rows.map((row) => eventWords(row));
  // Posts/replies and task changes carry the story; reactions and links stay in its history.
  // Within that preference, keep personal news ahead of automated state changes.
  const substantive = (row: ActivityRow, i: number) =>
    !words[i]!.quiet &&
    (row.event.type === "message.posted" ||
      (row.event.type.startsWith("task.") && row.event.type !== "task.renewed"));
  const personalUpdate = rows.findIndex((row, i) => substantive(row, i) && !words[i]!.system);
  if (personalUpdate >= 0) return rows[personalUpdate]!;
  const update = rows.findIndex(substantive);
  if (update >= 0) return rows[update]!;
  const personal = rows.findIndex((_, i) => !words[i]!.quiet && !words[i]!.system);
  if (personal >= 0) return rows[personal]!;
  const loud = rows.findIndex((_, i) => !words[i]!.quiet);
  return rows[loud >= 0 ? loud : 0]!;
}

/**
 * Folds events (newest first) into stories. Events join the story above them when they are
 * about the same thread, on the same day (`dayOf` names the day in the reader's time zone),
 * and no more than STORY_GAP_MS apart.
 */
export function groupEvents(
  rows: readonly ActivityRow[],
  dayOf: (at: number) => string,
): ActivityStory[] {
  const stories: ActivityStory[] = [];
  let open: { story: ActivityStory; day: string; oldestAt: number } | null = null;
  for (const row of rows) {
    const thread = threadOf(row);
    const day = dayOf(row.event.at);
    if (
      open &&
      thread !== null &&
      open.story.thread === thread &&
      open.day === day &&
      open.oldestAt - row.event.at <= STORY_GAP_MS
    ) {
      open.story.rows.push(row);
      open.oldestAt = row.event.at;
      continue;
    }
    const story: ActivityStory = {
      key: `story-${row.event.seq}`,
      thread,
      message: null,
      channel: row.event.channel,
      headline: row,
      rows: [row],
      at: row.event.at,
    };
    stories.push(story);
    open = { story, day, oldestAt: row.event.at };
  }
  for (const story of stories) {
    story.headline = pickHeadline(story.rows);
    const message = story.headline.message;
    story.message = message?.re ? message.id : null;
  }
  return stories;
}

/** The story's other events, folded by kind: "claimed by Claude", "3 replies". */
export function storyTrail(
  story: ActivityStory,
  glyph?: (name: string) => string | null,
): TrailStep[] {
  const steps: TrailStep[] = [];
  for (const row of story.rows) {
    if (row === story.headline) continue;
    const words = eventWords(row, glyph);
    if (words.quiet) continue;
    const actor = row.event.by?.actor ?? null;
    const step = steps.find((candidate) => candidate.short === words.short);
    if (step) {
      step.count += 1;
      if (actor && !step.actors.includes(actor)) step.actors.push(actor);
      continue;
    }
    steps.push({ short: words.short, actors: actor ? [actor] : [], count: 1 });
  }
  return steps;
}

/** Groups stories under day headings, keeping their order. */
export function storiesByDay(
  stories: readonly ActivityStory[],
  dayOf: (at: number) => string,
): { day: string; stories: ActivityStory[] }[] {
  const days: { day: string; stories: ActivityStory[] }[] = [];
  for (const story of stories) {
    const day = dayOf(story.at);
    const last = days.at(-1);
    if (last && last.day === day) last.stories.push(story);
    else days.push({ day, stories: [story] });
  }
  return days;
}
