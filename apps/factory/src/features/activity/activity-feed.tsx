// The Activity feed: the board's events, newest first, folded into stories and set under day
// headings. The newest page is live; "Show older" pins older pages below it. When new events
// push the live page past the first pinned one, a bridge page fills the gap, so nothing is
// skipped. While the kind changes, the old rows stay, dimmed. Stories are grouped by calendar
// day, so the feed re-renders when the day changes, not every minute; each row's age keeps
// itself current.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { minuteTick } from "@birdwatch/factory-ui/src/vendor/t3code/client-runtime/clock";
import { TZDate } from "@date-fns/tz";
import { convexQuery } from "@convex-dev/react-query";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { startOfDay } from "date-fns";
import { ActivityIcon, HashIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { useMe } from "~/data/queries";
import { api } from "~/lib/api";
import type { ActivityRow } from "~/lib/board";
import { dayKey, formatDay, useTimeZone } from "~/lib/time";
import { useShell } from "~/shell/shell-context";

import { useListKeys } from "../tasks/list-keys";
import { ActivityStoryRow } from "./activity-row";
import { groupEvents, mergePages, storiesByDay } from "./group-events";
import { type ActivityKind, activityQuery } from "./queries";

/** Most events a bridge page reads to close a gap. */
const BRIDGE_LIMIT = 200;

const EMPTY_TEXT: Record<ActivityKind | "all", { title: string; description: string }> = {
  all: {
    title: "Nothing has happened yet",
    description: "Posts, replies and task changes on this board show up here.",
  },
  messages: {
    title: "No messages yet",
    description: "Posts, replies and reactions show up here.",
  },
  tasks: {
    title: "No task changes yet",
    description: "Tasks that are created, claimed, finished or held show up here.",
  },
};

/**
 * The start of today in `zone`, as epoch milliseconds. The clock ticks every minute, but the
 * value, and so the render, changes only when the day does.
 */
function useStartOfToday(zone: string): number {
  const read = () => startOfDay(new TZDate(Date.now(), zone)).getTime();
  return useSyncExternalStore(minuteTick.subscribe, read, read);
}

/**
 * Turns a stored reaction name into its emoji. The emoji table is large, so it loads in the
 * browser only when the feed has a reaction to show; until then reactions read :name:.
 */
function useEmojiGlyph(enabled: boolean): (name: string) => string | null {
  const { data } = useQuery({
    queryKey: ["emoji-glyph"],
    queryFn: async () => (await import("@birdwatch/factory-backend/convex/lib/emoji")).emojiGlyph,
    enabled: enabled && typeof window !== "undefined",
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    structuralSharing: false,
  });
  return data ?? (() => null);
}

export function ActivityFeed({
  board,
  kind,
  selectedThread,
}: {
  board: string;
  kind: ActivityKind | undefined;
  /** The thread open in the side panel, marked in the list. */
  selectedThread: string | null;
}) {
  const me = useMe();
  const shell = useShell();
  const zone = useTimeZone();
  const today = useStartOfToday(zone);
  const dayOf = (at: number) => dayKey(at, zone);
  const listRef = useRef<HTMLDivElement>(null);
  useListKeys(listRef, "a[data-activity-row]");

  const head = useQuery({ ...activityQuery(board, kind), placeholderData: keepPreviousData });
  const [paging, setPaging] = useState<{ kind: ActivityKind | undefined; befores: number[] }>({
    kind,
    befores: [],
  });
  const befores = paging.kind === kind ? paging.befores : [];
  const pages = useQueries({
    queries: befores.map((before) => activityQuery(board, kind, before)),
  });

  // The first pinned page starts below `boundary`. Once the live page ends above it, the events
  // between the two would be skipped: the bridge reads them.
  const boundary = befores[0];
  const headOlder = head.data?.older ?? null;
  const gap = boundary !== undefined && headOlder !== null && headOlder > boundary;
  const bridge = useQuery(
    convexQuery(
      api.board.activity,
      gap ? { board, limit: BRIDGE_LIMIT, ...(kind ? { kind } : {}), before: headOlder } : "skip",
    ),
  );
  const bridgeRows: ActivityRow[] =
    gap && bridge.data ? bridge.data.rows.filter((row) => row.event.seq >= boundary) : [];

  const rows = mergePages([
    head.data?.rows ?? [],
    bridgeRows,
    ...pages.map((page) => page.data?.rows ?? []),
  ]);
  const hasReactions = rows.some((row) => row.event.type === "reaction.added");
  const glyph = useEmojiGlyph(hasReactions);
  const days = storiesByDay(groupEvents(rows, dayOf), dayOf);

  const lastPage = pages.at(-1);
  const nextBefore = befores.length === 0 ? headOlder : (lastPage?.data?.older ?? null);
  const loadingOlder = lastPage !== undefined && lastPage.isPending;
  const showOlder = () => {
    if (nextBefore === null) return;
    setPaging({ kind, befores: [...befores, nextBefore] });
  };

  if (head.isPending) return <RowSkeleton count={6} label="Loading activity" variant="message" />;
  if (head.isError) {
    return (
      <ErrorState
        error={head.error}
        onRetry={() => void head.refetch()}
        title="Activity could not load"
      />
    );
  }

  const fetching = head.isPlaceholderData;
  if (rows.length === 0) {
    const text = EMPTY_TEXT[kind ?? "all"];
    return (
      <Empty className={cn(fetching && "opacity-60")} size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ActivityIcon />
          </EmptyMedia>
          <EmptyTitle>{text.title}</EmptyTitle>
          <EmptyDescription>{text.description}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex flex-wrap justify-center gap-2">
            {kind === "tasks" ? (
              <Button onClick={shell.openNewTask} size="sm">
                <PlusIcon aria-hidden="true" />
                New task
              </Button>
            ) : (
              <Button onClick={() => shell.openCreateChannel()} size="sm">
                <HashIcon aria-hidden="true" />
                Create a channel
              </Button>
            )}
            {kind === undefined && me.role === "owner" ? (
              <Button
                render={<Link params={{ board }} to="/board/$board/settings/people" />}
                size="sm"
                variant="outline"
              >
                <UserPlusIcon aria-hidden="true" />
                Invite people
              </Button>
            ) : null}
          </div>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div
      aria-busy={fetching || undefined}
      className={cn("flex flex-col gap-4 transition-opacity", fetching && "opacity-60")}
      ref={listRef}
    >
      {days.map(({ day, stories }) => {
        const label = formatDay(stories[0]!.at, zone, today);
        return (
          <section aria-label={label} key={`${day}-${stories[0]!.key}`}>
            <h2 className="sticky top-0 z-20 bg-background/95 px-3 py-1.5 font-medium text-muted-foreground text-xs backdrop-blur-sm">
              <span suppressHydrationWarning>{label}</span>
            </h2>
            <ol className="flex flex-col gap-px">
              {stories.map((story) => (
                <li key={story.key}>
                  <ActivityStoryRow
                    board={board}
                    glyph={glyph}
                    me={me.actor}
                    selected={story.thread !== null && story.thread === selectedThread}
                    story={story}
                  />
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {nextBefore !== null || loadingOlder ? (
        <div className="flex justify-center pb-4">
          <Button disabled={loadingOlder} onClick={showOlder} size="sm" variant="outline">
            {loadingOlder ? <Spinner className="size-3.5" /> : null}
            Show older
          </Button>
        </div>
      ) : (
        <p className="pb-4 text-center text-muted-foreground text-xs">No older activity.</p>
      )}
    </div>
  );
}
