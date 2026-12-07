// A channel's messages as live pages (Convex pagination: each page is its own subscription, so
// a new message re-sends one small page). Older pages load as you scroll up. Before the first
// rows show, it keeps loading until the "New" point is on screen, so the channel can open there.
// Rows that did not change keep their identity across updates, so a new message re-renders one
// row instead of the whole page.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { useConvexPaginatedQuery } from "@convex-dev/react-query";
import { replaceEqualDeep } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import type { ChannelMessage } from "~/data/optimistic";
import { api } from "~/lib/api";

import { oldestNumber, orderChannelMessages } from "./timeline-model";

/** Messages per page. */
export const PAGE_SIZE = 50;

/** How far it loads on its own to reach the "New" point (or a linked message). */
export const MAX_AUTO_LOAD = 300;

export interface ChannelPages {
  /** Oldest first, pending sends last, deleted roots without replies left out. */
  messages: ChannelMessage[];
  /** The first rows are ready to show (false while the first page or the catch-up loads). */
  ready: boolean;
  /** Every older page is loaded. */
  exhausted: boolean;
  /** An older page is on its way. */
  loadingOlder: boolean;
  /** How many messages the loaded pages hold (before filtering). */
  loaded: number;
  /**
   * Loads the next older page; does nothing while one is loading or when all are loaded. The
   * same function on every render, so effects that call it do not re-run.
   */
  loadOlder: () => void;
}

export function useChannelPages({
  board,
  channel,
  newAfter,
}: {
  board: string;
  channel: string;
  /** The read mark when the channel opened: rows above it are new. */
  newAfter: number | null;
}): ChannelPages {
  const { results, status, loadMore } = useConvexPaginatedQuery(
    api.board.channelMessages,
    { board, channel },
    { initialNumItems: PAGE_SIZE },
  );
  const ordered = useMemo(() => orderChannelMessages(results), [results]);
  // Any change to the newest page hands back fresh objects for all of it. Keep the previous
  // object for every row that is equal, adjusted while rendering so no frame sees the copies.
  const [kept, setKept] = useState({ source: ordered, messages: ordered });
  let messages = kept.messages;
  if (kept.source !== ordered) {
    messages = replaceEqualDeep(kept.messages, ordered);
    setKept({ source: ordered, messages });
  }
  const oldest = oldestNumber(messages);
  const [ready, setReady] = useState(false);

  // The first new root may be older than the first page: keep loading (up to MAX_AUTO_LOAD)
  // until a loaded root is at or below the mark.
  const catchingUp =
    !ready &&
    newAfter !== null &&
    oldest !== null &&
    oldest > newAfter &&
    results.length < MAX_AUTO_LOAD &&
    (status === "CanLoadMore" || status === "LoadingMore");
  const canShow = status !== "LoadingFirstPage" && !catchingUp;
  // Once shown, rows never go back to the loading state (older pages load above them).
  if (canShow && !ready) setReady(true);

  useEffect(() => {
    if (catchingUp && status === "CanLoadMore") loadMore(PAGE_SIZE);
  }, [catchingUp, status, loadMore]);

  const loadOlder = useStableCallback(() => {
    if (status === "CanLoadMore") loadMore(PAGE_SIZE);
  });

  return {
    messages,
    ready: ready || canShow,
    exhausted: status === "Exhausted",
    loadingOlder: status === "LoadingMore",
    loaded: results.length,
    loadOlder,
  };
}
