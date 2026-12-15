// Live pages pin their boundaries when requested, so a page never shifts as roots arrive.
// The newest range grows down to the first boundary so arriving roots leave no gaps.
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { replaceEqualDeep, useQueries, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { type TimelinePage, q } from "~/data/queries";

import { mergeTimelinePages } from "./topic-card-model";
import { messageNumber } from "./timeline-model";

/**
 * A page that never loaded shows the error screen. A refetch that fails keeps the page it had:
 * the next live update or write fetches it again.
 */
function failsWithoutData(_error: Error, query: { state: { data: unknown } }): boolean {
  return query.state.data === undefined;
}

/** Older pages keep the boundary captured when requested. */
export function timelinePageQueries(board: string, channel: string, cursors: string[]) {
  return cursors.map((cursor) => ({
    ...q.timeline(board, channel, cursor),
    throwOnError: failsWithoutData,
  }));
}

/** The newest range grows above the first pinned boundary without a page-size cutoff. */
export function timelineNewestQuery(board: string, channel: string, cursors: string[]) {
  return {
    ...q.timeline(board, channel, undefined, cursors[0]),
    enabled: cursors.length > 0,
    throwOnError: failsWithoutData,
  };
}

export function timelinePageState(
  first: TimelinePage,
  newest: TimelinePage | undefined,
  cursors: string[],
  older: (TimelinePage | undefined)[],
) {
  const last = cursors.length === 0 ? first : older[cursors.length - 1];
  const nextCursor = last?.older ?? null;
  const threads = mergeTimelinePages(
    [first, ...(cursors.length > 0 && newest ? [newest] : []), ...older].flatMap((page) =>
      page ? [page.threads] : [],
    ),
  );
  return {
    threads,
    exhausted: last?.older === null,
    nextCursor: nextCursor !== null && !cursors.includes(nextCursor) ? nextCursor : null,
    loaded: threads.length,
  };
}

function loadedTimelinePages(results: { data: TimelinePage | undefined; isPending: boolean }[]) {
  return {
    pages: results.map((result) => result.data),
    loadingOlder: results.some((result) => result.isPending),
  };
}

/** Stop initial catch-up after six pages even when the read mark is very old. */
export const MAX_AUTO_LOAD = 300;

export function useChannelPages({
  board,
  channel,
  newAfter,
}: {
  board: string;
  channel: string;
  newAfter: number | null;
}) {
  const { data: first } = useSuspenseQuery(q.timeline(board, channel));
  const [cursors, setCursors] = useState<string[]>([]);
  const newest = useQuery({
    ...timelineNewestQuery(board, channel, cursors),
    placeholderData: first,
  });
  const later = useQueries({
    queries: timelinePageQueries(board, channel, cursors),
    combine: loadedTimelinePages,
  });
  const {
    threads: ordered,
    exhausted,
    nextCursor,
    loaded,
  } = useMemo(
    () => timelinePageState(first, newest.data, cursors, later.pages),
    [first, newest.data, cursors, later.pages],
  );
  const [kept, setKept] = useState({ source: ordered, threads: ordered });
  let threads = kept.threads;
  if (kept.source !== ordered) {
    threads = replaceEqualDeep(kept.threads, ordered);
    setKept({ source: ordered, threads });
  }
  const loadingOlder = later.loadingOlder;
  const loadOlder = useStableCallback(() => {
    if (nextCursor !== null && !loadingOlder)
      setCursors((current) => (current.includes(nextCursor) ? current : [...current, nextCursor]));
  });
  const oldest = threads.map((t) => messageNumber(t.root)).find((n) => n !== null) ?? null;
  const [ready, setReady] = useState(false);
  const catchingUp =
    !ready &&
    newAfter !== null &&
    oldest !== null &&
    oldest > newAfter &&
    loaded < MAX_AUTO_LOAD &&
    !exhausted;
  const canShow = !catchingUp && !loadingOlder;
  if (canShow && !ready) setReady(true);
  useEffect(() => {
    if (catchingUp && !loadingOlder) loadOlder();
  }, [catchingUp, loadingOlder, loadOlder]);
  return { threads, ready: ready || canShow, exhausted, loadingOlder, loaded, loadOlder };
}
