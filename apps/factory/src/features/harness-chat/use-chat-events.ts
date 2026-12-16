// A session's events, read by polling GET /api/chat/sessions/<id>/events?after=<last seq>: every
// second while a chat turn runs (and for 10 seconds after a send), else every 5 seconds. Each
// read adds only what is new to the cached list, so a session opened again shows at once and
// catches up. Polling pauses while the tab is hidden.
import type { HarnessEvent } from "@birdwatch/factory-harness-provider";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";

import { ChatApiError, chatApi, EVENTS_PAGE } from "./api";
import { lastSeq, mergeEvents } from "./rows";

export interface ChatEvents {
  /** Unique by seq, in seq order. */
  events: readonly HarnessEvent[];
  /** The running chat turn's id, or null. */
  running: string | null;
}

const POLL_RUNNING_MS = 1_000;
const POLL_IDLE_MS = 5_000;
const FAST_AFTER_SEND_MS = 10_000;
/** Pages read in one poll before the next poll goes on, so a long history never blocks it. */
const MAX_PAGES = 20;

const NONE: ChatEvents = { events: [], running: null };

// Browser only: written when this tab sends, read by the poll timer.
const fastUntil = new Map<string, number>();

export const chatEventsKey = (sessionId: string) => ["harness-chat", "events", sessionId] as const;

function isFinal(error: unknown): boolean {
  return error instanceof ChatApiError && error.status >= 400 && error.status < 500;
}

export function chatEventsQuery(sessionId: string) {
  return queryOptions({
    queryKey: chatEventsKey(sessionId),
    queryFn: async ({ client, signal }): Promise<ChatEvents> => {
      const before = client.getQueryData<ChatEvents>(chatEventsKey(sessionId)) ?? NONE;
      let { events, running } = before;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await chatApi.events(sessionId, lastSeq(events), signal);
        events = mergeEvents(events, response.events);
        running = response.running;
        if (response.events.length < EVENTS_PAGE) break;
      }
      return events === before.events && running === before.running ? before : { events, running };
    },
    // The list only grows, and an unchanged read returns the same object.
    structuralSharing: false,
    retry: (count, error) => !isFinal(error) && count < 2,
    refetchInterval: (query) => {
      if (isFinal(query.state.error)) return false;
      const fast =
        query.state.data?.running != null || Date.now() < (fastUntil.get(sessionId) ?? 0);
      return fast ? POLL_RUNNING_MS : POLL_IDLE_MS;
    },
  });
}

export function useChatEvents(sessionId: string) {
  return useQuery(chatEventsQuery(sessionId));
}

/** After a send or a stop: poll fast for a while and read now. */
export function useRefreshChatEvents(): (sessionId: string) => void {
  const queryClient = useQueryClient();
  return (sessionId) => {
    fastUntil.set(sessionId, Date.now() + FAST_AFTER_SEND_MS);
    void queryClient.refetchQueries({ queryKey: chatEventsKey(sessionId) });
  };
}
