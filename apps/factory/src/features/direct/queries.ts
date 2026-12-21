// The direct message queries (D152, packages/backend/src/direct.ts), with shared cache keys.
// They stay live through the person's own live channel (data/live-updates.tsx), which hears of
// every change in their conversations on whatever board they are on.
import { useQuery } from "@tanstack/react-query";

import { boardQuery } from "~/data/board-query";
import { api } from "~/lib/api";

import { type DirectConversation, directUnreadCount } from "./direct-model";

export const directQueries = {
  /** The newest page of your conversations: the sidebar section and the tab title read it. */
  list: (cursor?: string) => boardQuery(api.direct.list, cursor === undefined ? {} : { cursor }),
  /** One conversation you are in. */
  info: (key: string) => boardQuery(api.direct.info, { key }),
  /** The conversation with exactly these people, or null ("skip" with nobody picked yet). */
  find: (people: readonly string[] | null) =>
    boardQuery(api.direct.find, people === null ? "skip" : { people: [...people] }),
};

/** Your newest conversations, or an empty list while they load or when they fail. */
export function useDirectConversations(): DirectConversation[] {
  const { data } = useQuery(directQueries.list());
  return data?.conversations ?? [];
}

/** Your unread direct messages that count (not muted), for the tab title. */
export function useDirectUnread(): number {
  return directUnreadCount(useDirectConversations());
}
