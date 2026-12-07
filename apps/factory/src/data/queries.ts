// Query option factories shared by loaders and components, so both use the same cache keys.
// A loader awaits queryClient.ensureQueryData(q.x(...)); the component then reads the same data
// with useSuspenseQuery(q.x(...)) and stays live through the Convex subscription.
// Feature-specific queries live in features/*/queries.ts.
import { convexQuery } from "@convex-dev/react-query";
import { useSuspenseQuery } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";

import { api } from "~/lib/api";
import { errorCode } from "~/lib/board";

export const q = {
  /** The signed-in person, or null without a Factory profile. */
  me: () => convexQuery(api.board.me, {}),
  /** Every board, for the switcher. */
  boards: () => convexQuery(api.board.boards, {}),
  /** Channels with unread state and the counts the sidebar shows. */
  sidebar: (board: string) => convexQuery(api.board.sidebar, { board }),
  /** One channel's header facts and the caller's rights in it. */
  channelInfo: (board: string, path: string) => convexQuery(api.board.channelInfo, { board, path }),
  /** A thread or task with its replies. `id` is the root's message number. */
  thread: (board: string, id: string | number) =>
    convexQuery(api.board.thread, { board, id: String(id) }),
  /** People and agents for @ completion and the pickers. No emails. */
  mentionables: () => convexQuery(api.board.mentionables, {}),
  /** Every actor that has acted on the board. */
  actors: () => convexQuery(api.board.actors, {}),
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
  if (!data) throw new Error("useMe() needs the board layout, which handles a missing profile.");
  return data;
}

const NOT_FOUND_CODES = new Set(["board_not_found", "not_found", "message_not_found"]);

/**
 * Turns a board error from a loader into what the router shows: a missing board or message
 * becomes the not-found screen. Anything else, unauthorized included, is rethrown for the
 * error screen (RouteError), which offers "Sign in again". A redirect to /sign-in would loop:
 * sign-in sends a person with a session (say a disabled account) straight back.
 */
export function throwRouteError(error: unknown): never {
  const code = errorCode(error);
  if (code && NOT_FOUND_CODES.has(code)) throw notFound();
  throw error;
}
