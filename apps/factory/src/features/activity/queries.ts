// The Activity page's reads: the board's events, newest first, in pages.
import { boardQuery } from "~/data/board-query";
import { api } from "~/lib/api";

export const ACTIVITY_KINDS = ["messages", "tasks"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** Rows in one page of events. */
export const ACTIVITY_PAGE = 50;

export interface ActivitySearch {
  /** Only messages and reactions, or only task changes. Everything when left out. */
  kind?: ActivityKind;
}

export function validateActivitySearch(raw: Record<string, unknown>): ActivitySearch {
  const kind = raw.kind;
  return typeof kind === "string" && (ACTIVITY_KINDS as readonly string[]).includes(kind)
    ? { kind: kind as ActivityKind }
    : {};
}

/**
 * One page of events. The newest page has no `before`; older pages start below an event's
 * seq. Keys are always built here, in one order, so the page's prefetch, the feed and the quick
 * switcher share the cache.
 */
export function activityQuery(board: string, kind: ActivityKind | undefined, before?: number) {
  return boardQuery(api.board.activity, {
    board,
    limit: ACTIVITY_PAGE,
    ...(kind ? { kind } : {}),
    ...(before !== undefined ? { before } : {}),
  });
}

/** Only fetch a thread when the story still needs its title. Shares q.thread's cache key. */
export function activityTitleQuery(board: string, thread: string | null, title: string | null) {
  // After shell/use-tab-title.ts: a skipped query shares one cache entry and fetches nothing.
  return boardQuery(
    api.board.thread,
    thread === null || title !== null ? "skip" : { board, id: String(thread) },
  );
}
