// Live updates. After a write commits, the server publishes a small "changed" event on each
// channel it touched (packages/backend/src/realtime-channels.ts): a board's channel for its
// content, channels, members and read marks, and the people channel for people, invitations,
// tokens, the list of boards and chats, and a person's own channel for their direct message
// conversations (D152). Each signed-in page listens to its board's channel, the people channel
// and, on a board, your own channel over one stream (/api/realtime), and fetches its backend
// queries again when something changed. Events say only that something changed, never what.
// An open conversation also listens to its own channel, with its typing hints
// (features/direct/use-direct-live.ts).
import type { realtimeSchema } from "@birdwatch/factory-backend/realtime";
import {
  boardChannel,
  CHANGED_EVENT,
  peopleChannel,
  personChannel,
} from "@birdwatch/factory-backend/realtime-channels";
import { useQueryClient } from "@tanstack/react-query";
import { RealtimeProvider, useRealtime } from "@upstash/realtime/client";
import { type ReactNode, useEffect, useRef } from "react";

import { tabOrigin } from "~/data/call";
import { refreshBoardQueries, writesRunning } from "~/data/writes";
import { useSession } from "~/lib/session";

/** Events this close together cause one fetch. */
const BATCH_MS = 100;
/**
 * The stream replays the events it missed while it reconnects, so a quick reconnect (one comes
 * every 5 minutes) needs nothing. After it has been down this long (the reconnecting banner
 * shows), everything is fetched once when it is back.
 */
const DOWN_AFTER_MS = 2000;
/**
 * How often the page checks the clock, and the gap that means the computer slept or the browser
 * froze the tab: timers stop then, and so may the stream. Browsers run a hidden tab's timers
 * about once a minute, so the gap is well above that.
 */
const CLOCK_CHECK_MS = 10_000;
const SLEPT_AFTER_MS = 90_000;

/** The live updates stream for the signed-in app. It opens once a page listens. */
export function LiveUpdatesProvider({ children }: { children: ReactNode }) {
  return (
    <RealtimeProvider
      api={{ url: "/api/realtime", withCredentials: true }}
      // Never give up: the stream comes back whenever the network does.
      maxReconnectAttempts={Number.POSITIVE_INFINITY}
    >
      {children}
    </RealtimeProvider>
  );
}

/**
 * Fetches the active queries again after another tab's change, once per burst. While a write of
 * this tab is on its way, nothing is fetched: its answer fetches everything anyway
 * (data/writes.ts). This tab's own changes are not fetched twice.
 */
export function useRefreshOnChange(): (origin: string | null) => void {
  const queryClient = useQueryClient();
  const batch = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (batch.current !== null) clearTimeout(batch.current);
      batch.current = null;
    },
    [],
  );
  return (origin) => {
    if (origin !== null && origin === tabOrigin) return;
    if (batch.current !== null) return;
    batch.current = setTimeout(() => {
      batch.current = null;
      if (!writesRunning(queryClient)) void refreshBoardQueries(queryClient);
    }, BATCH_MS);
  };
}

/**
 * Keeps the backend queries live: listens to `board`'s channel (none for null), the people
 * channel and `person`'s own channel (the signed-in person's handle, on a board), and fetches
 * again on a change (useRefreshOnChange).
 */
export function useLiveUpdates(board: string | null, person: string | null = null): void {
  const queryClient = useQueryClient();
  const namespace = useSession().realtimeNamespace;
  const refresh = useRefreshOnChange();
  const channels = [
    ...(board === null ? [] : [boardChannel(namespace, board)]),
    peopleChannel(namespace),
    ...(person === null ? [] : [personChannel(namespace, person)]),
  ];
  const { status } = useRealtime<typeof realtimeSchema, typeof CHANGED_EVENT>({
    channels,
    events: [CHANGED_EVENT],
    onData: ({ data }) => refresh(data.origin),
  });

  // When the stream went down and since when. The first connection always fetches once: a change
  // made between the page's first fetch and the stream opening has no event to replay.
  const downSince = useRef<number | null>(null);
  const connectedOnce = useRef(false);
  useEffect(() => {
    if (status !== "connected") {
      downSince.current ??= Date.now();
      return;
    }
    const since = downSince.current;
    downSince.current = null;
    const first = !connectedOnce.current;
    connectedOnce.current = true;
    if (first || (since !== null && Date.now() - since >= DOWN_AFTER_MS)) {
      void refreshBoardQueries(queryClient);
    }
  }, [status, queryClient]);

  // After sleep, a frozen tab or a dropped network, the stream may have missed more than it can
  // replay, so everything is fetched once.
  useEffect(() => {
    let lastTick = Date.now();
    const tick = setInterval(() => {
      const now = Date.now();
      if (now - lastTick >= SLEPT_AFTER_MS) void refreshBoardQueries(queryClient);
      lastTick = now;
    }, CLOCK_CHECK_MS);
    const online = () => void refreshBoardQueries(queryClient);
    window.addEventListener("online", online);
    return () => {
      clearInterval(tick);
      window.removeEventListener("online", online);
    };
  }, [queryClient]);
}

/** useLiveUpdates as a component, for layouts that render it beside their content. */
export function LiveUpdates({
  board,
  person = null,
}: {
  board: string | null;
  /** The signed-in person's handle, for their direct message conversations. */
  person?: string | null;
}): null {
  useLiveUpdates(board, person);
  return null;
}
