// Query option factories shared by pages and components, so both use the same cache keys. A
// page starts its loads with usePrefetchQuery(q.x(...)); components read the same data with
// useSuspenseQuery(q.x(...)) and stay live through live updates (data/live-updates.tsx).
// Feature-specific queries live in features/*/queries.ts.
import { useSuspenseQuery } from "@tanstack/react-query";

import { boardQuery } from "~/data/board-query";
import { api, type FunctionReturnType } from "~/lib/api";

/** Topic cards per posted-order channel page. */
export const TIMELINE_PAGE = 50;

export const q = {
  /** Newest roots first; `before` pages backward, `from` includes every root at or above a pinned boundary. */
  timeline: (board: string, channel: string, before?: string, from?: string) =>
    boardQuery(api.board.threads, {
      board,
      channel,
      order: "posted",
      limit: TIMELINE_PAGE,
      ...(before !== undefined ? { before } : {}),
      ...(from !== undefined ? { from } : {}),
    }),
  /** The signed-in person, or null without a Factory profile. */
  me: () => boardQuery(api.board.me, {}),
  /** Every board, for the switcher. */
  boards: () => boardQuery(api.board.boards, {}),
  /** Channels with unread state and the counts the sidebar shows. */
  sidebar: (board: string) => boardQuery(api.board.sidebar, { board }),
  /** One channel's header facts and the caller's rights in it. */
  channelInfo: (board: string, path: string) => boardQuery(api.board.channelInfo, { board, path }),
  /**
   * A thread or task with its newest 200 replies: the composer, task details, tab title and
   * hover prefetch read this page. `id` is the root's message number; a reply's number reads the
   * replies around it.
   */
  thread: (board: string, id: string | number) =>
    boardQuery(api.board.thread, { board, id: String(id) }),
  /** Another page of a thread's replies: before, after or around a message (the thread panel). */
  threadPage: (
    board: string,
    root: string | number,
    cursor: { before: string } | { after: string } | { around: string },
  ) => boardQuery(api.board.thread, { board, id: String(root), ...cursor }),
  /**
   * People and agents for @ completion and the pickers. No emails. With the board, its own
   * load-test people too (packages/backend/src/lib/people.ts); every board page passes it.
   */
  mentionables: (board: string | undefined) =>
    boardQuery(api.board.mentionables, board ? { board } : {}),
  /** Every actor that has acted on the board. */
  actors: () => boardQuery(api.board.actors, {}),
};

export type Me = NonNullable<FunctionReturnType<typeof api.board.me>>;
export type Sidebar = FunctionReturnType<typeof api.board.sidebar>;
export type SidebarChannel = Sidebar["channels"][number];
export type ChannelInfo = FunctionReturnType<typeof api.board.channelInfo>;
export type Mentionable = FunctionReturnType<typeof api.board.mentionables>[number];

/**
 * The signed-in person, for screens inside the board layout. The layout loads q.me() and shows
 * its own "No Factory profile" screen when it is null, so below it the person always exists.
 */
export function useMe(): Me {
  const { data } = useSuspenseQuery(q.me());
  if (!data)
    throw new Error(
      "useMe() needs a layout that handles a missing profile (the board or Settings).",
    );
  return data;
}

/** A thread or task with its replies and links (q.thread). */
export type ThreadData = NonNullable<FunctionReturnType<typeof api.board.thread>>;
/** One linked root: readable, or only "a private thread" (no id, no title). */
export type LinkView = ThreadData["links"][number];
export type PrivateLink = Extract<LinkView, { private: true }>;
export type ReadableLink = Exclude<LinkView, PrivateLink>;
export function isPrivateLink(link: LinkView): link is PrivateLink {
  return "private" in link;
}
/** One page of `board.threads`: topic summaries, in activity or posted order. */
export type TimelinePage = FunctionReturnType<typeof api.board.threads>;
/** A thread's summary: its title, root, reply count and linked tasks and threads. */
export type TopicThread = TimelinePage["threads"][number];
export type Linked = NonNullable<TopicThread["linked"]>;
