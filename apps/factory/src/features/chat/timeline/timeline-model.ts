// The channel and thread timelines as pure data: which rows show, in what order, which ones
// group under the row above, where the day dividers and the "New" divider go. No React here, so
// the rules are unit-tested (timeline-model.test.ts).
import { differenceInMinutes } from "date-fns";

import { isPendingId, rowKey } from "~/data/optimistic";
import { dayKey } from "~/lib/time";

/** What the timeline needs from a message. MessageView and channel items fit. */
export interface TimelineMessage {
  id: string;
  clientKey?: string;
  createdAt: number;
  author: { actor: string };
  deleted: boolean;
  task?: unknown;
}

/** A channel item: a root message with its thread's reply count. */
export interface ChannelTimelineMessage extends TimelineMessage {
  thread: { replies: number };
}

/** Rows by the same person this close together share one header (Slack's rule). */
export const GROUP_WINDOW_MINUTES = 5;

export interface TimelineRow<M extends TimelineMessage> {
  /** The React key and the scroller's message id: the same before and after the server confirms. */
  key: string;
  message: M;
  /** The calendar day ("2026-12-07") when a new day starts at this row, else null. */
  day: string | null;
  /** The "New" divider sits right above this row. */
  unread: boolean;
  /** Continues the group above: no avatar and no name. */
  grouped: boolean;
  /** The last row of its group, so space follows it. */
  groupEnd: boolean;
}

export interface TimelineOptions {
  /** The zone the day dividers follow. */
  timeZone: string;
  /**
   * Rows with a number above this, written by someone else, are new; the "New" divider goes
   * above the first of them. null: nothing is new.
   */
  newAfter: number | null;
  /** The reader's actor. Their own rows are never new. */
  me: string;
}

/** A confirmed message's number ("42" is 42), or null for a send the server has not stored. */
export function messageNumber(message: Pick<TimelineMessage, "id">): number | null {
  if (isPendingId(message.id)) return null;
  const n = Number(message.id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * A channel's loaded pages (newest first, pending sends on top) as the timeline shows them:
 * oldest first, pending sends last in the order they were sent. A deleted root without replies
 * disappears; one with replies stays, so its thread can still be opened. A row that shows up
 * twice (a page boundary moving, a pending row next to its stored copy) shows once, preferring
 * the stored copy.
 */
export function orderChannelMessages<M extends ChannelTimelineMessage>(page: readonly M[]): M[] {
  const byKey = new Map<string, M>();
  for (const message of page) {
    if (message.deleted && message.thread.replies === 0) continue;
    const key = rowKey(message);
    const seen = byKey.get(key);
    if (!seen || (messageNumber(seen) === null && messageNumber(message) !== null)) {
      byKey.set(key, message);
    }
  }
  return orderMessages([...byKey.values()]);
}

/** Oldest first: stored messages by number, then pending sends by the time they were sent. */
export function orderMessages<M extends TimelineMessage>(messages: readonly M[]): M[] {
  return messages.toSorted((a, b) => {
    const na = messageNumber(a);
    const nb = messageNumber(b);
    if (na !== null && nb !== null) return na - nb;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return a.createdAt - b.createdAt;
  });
}

/** Whether `next` continues the group that `previous` is in. */
export function continuesGroup(
  previous: TimelineMessage,
  next: TimelineMessage,
  timeZone: string,
): boolean {
  if (previous.author.actor !== next.author.actor) return false;
  if (previous.deleted || next.deleted) return false;
  if (previous.task !== undefined || next.task !== undefined) return false;
  if (next.createdAt < previous.createdAt) return false;
  if (differenceInMinutes(next.createdAt, previous.createdAt) >= GROUP_WINDOW_MINUTES) return false;
  return dayKey(previous.createdAt, timeZone) === dayKey(next.createdAt, timeZone);
}

/**
 * Where the "New" divider starts when a channel or thread opens: the reader's mark, when something
 * newer than it exists. Null (no divider) when nothing is newer, or when the reader has no mark yet.
 */
export function newAfterMark(
  mark: number | null | undefined,
  newest: number | null | undefined,
): number | null {
  if (mark === null || mark === undefined || newest === null || newest === undefined) return null;
  return newest > mark ? mark : null;
}

/** Whether a row counts as new for the reader: stored, above the mark, and not their own. */
export function isNewFor(message: TimelineMessage, newAfter: number | null, me: string): boolean {
  if (newAfter === null || message.author.actor === me) return false;
  const n = messageNumber(message);
  return n !== null && n > newAfter;
}

/** Where the "New" divider goes: the first new row, or -1. */
export function firstNewIndex(
  messages: readonly TimelineMessage[],
  newAfter: number | null,
  me: string,
): number {
  if (newAfter === null) return -1;
  return messages.findIndex((m) => isNewFor(m, newAfter, me));
}

/** How many rows are new for the reader ("3 new messages" on the jump button). */
export function countNew(
  messages: readonly TimelineMessage[],
  newAfter: number | null,
  me: string,
): number {
  let count = 0;
  for (const message of messages) if (isNewFor(message, newAfter, me)) count++;
  return count;
}

/** The highest stored message number, or null when nothing is stored yet. */
export function newestNumber(messages: readonly TimelineMessage[]): number | null {
  let newest: number | null = null;
  for (const message of messages) {
    const n = messageNumber(message);
    if (n !== null && (newest === null || n > newest)) newest = n;
  }
  return newest;
}

/** The lowest stored message number, or null. */
export function oldestNumber(messages: readonly TimelineMessage[]): number | null {
  let oldest: number | null = null;
  for (const message of messages) {
    const n = messageNumber(message);
    if (n !== null && (oldest === null || n < oldest)) oldest = n;
  }
  return oldest;
}

/**
 * The highest stored message number among the rows on screen, by their row keys. Read marks
 * only move to rows the reader has seen, and never to a pending send.
 */
export function highestNumberIn(
  keys: readonly string[],
  byKey: ReadonlyMap<string, TimelineMessage>,
): number | null {
  let highest: number | null = null;
  for (const key of keys) {
    const message = byKey.get(key);
    const n = message ? messageNumber(message) : null;
    if (n !== null && (highest === null || n > highest)) highest = n;
  }
  return highest;
}

/**
 * The rows to render, oldest first: each row's group, day divider and "New" divider. A day
 * divider or the "New" divider always starts a new group.
 */
export function buildTimeline<M extends TimelineMessage>(
  messages: readonly M[],
  options: TimelineOptions,
): TimelineRow<M>[] {
  const unreadAt = firstNewIndex(messages, options.newAfter, options.me);
  const rows: TimelineRow<M>[] = [];
  let previousDay: string | null = null;
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    const day = dayKey(message.createdAt, options.timeZone);
    const newDay = day !== previousDay;
    const unread = i === unreadAt;
    const previous = i > 0 ? messages[i - 1] : undefined;
    const grouped =
      previous !== undefined &&
      !newDay &&
      !unread &&
      continuesGroup(previous, message, options.timeZone);
    const last = rows.at(-1);
    if (last && !grouped) last.groupEnd = true;
    rows.push({
      key: rowKey(message),
      message,
      day: newDay ? day : null,
      unread,
      grouped,
      groupEnd: false,
    });
    previousDay = day;
  }
  const last = rows.at(-1);
  if (last) last.groupEnd = true;
  return rows;
}
