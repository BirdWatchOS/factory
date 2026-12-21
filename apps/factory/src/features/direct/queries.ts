// The direct message queries (D152, packages/backend/src/direct.ts), with shared cache keys.
// They stay live through hints on the person's own live channel (data/live-updates.tsx): a change
// in one of their conversations sends { kind: "direct", board }, and only that conversation and
// the lists of conversations are fetched again, never the rest of the board page.
import { type QueryClient, useQuery } from "@tanstack/react-query";

import { boardQuery, boardQueryParts } from "~/data/board-query";
import { onLiveHint } from "~/data/live-updates";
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

const LISTS = new Set([api.direct.list.name, api.direct.find.name]);

/** A query about the conversation `key`: its messages, files and info. */
function aboutConversation(name: string, args: unknown, key: string): boolean {
  if (typeof args !== "object" || args === null) return false;
  const named = args as { board?: unknown; key?: unknown };
  return name === api.direct.info.name ? named.key === key : named.board === key;
}

/**
 * Fetches again what a change in conversation `key` touches: the lists of conversations, and
 * that conversation's own queries. `open`: its page is showing here, so its queries fetch now;
 * otherwise they only fetch when next shown, since the conversation's own channel (listened to
 * only while its page is open) brings the change to a page that shows it.
 */
export function refreshConversation(queryClient: QueryClient, key: string, open: boolean): void {
  void queryClient.invalidateQueries(
    {
      predicate: (query) => {
        const parts = boardQueryParts(query.queryKey);
        return parts !== null && LISTS.has(parts.name);
      },
    },
    { cancelRefetch: false },
  );
  void queryClient.invalidateQueries(
    {
      predicate: (query) => {
        const parts = boardQueryParts(query.queryKey);
        return parts !== null && aboutConversation(parts.name, parts.args, key);
      },
      refetchType: open ? "active" : "none",
    },
    { cancelRefetch: false },
  );
}

// A change in one of your conversations, on any board you are on.
onLiveHint("direct", (queryClient, hint) => refreshConversation(queryClient, hint.board, false));

/** Your newest conversations, or an empty list while they load or when they fail. */
export function useDirectConversations(): DirectConversation[] {
  const { data } = useQuery(directQueries.list());
  return data?.conversations ?? [];
}

/** Your unread direct messages that count (not muted), for the tab title. */
export function useDirectUnread(): number {
  return directUnreadCount(useDirectConversations());
}
