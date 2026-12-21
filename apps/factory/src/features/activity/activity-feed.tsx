// The Activity feed: the board's events, newest first, folded into stories and set under day
// headings. The newest page is live; "Show older" pins older pages below it. When new events
// push the live page past the first pinned one, a bridge page fills the gap, so nothing is
// skipped. While the kind changes, the old rows stay, dimmed. Stories are grouped by calendar
// day. Minute ticks update calendar headings at midnight; each row keeps its age current.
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
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "~/lib/router";
import { ActivityIcon, HashIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { boardQuery } from "~/data/board-query";
import { loadState } from "~/data/load-state";
import { q, useMe } from "~/data/queries";
import { api } from "~/lib/api";
import type { ActivityRow } from "~/lib/board";
import { dayKey, useTimeZone } from "~/lib/time";
import { useShell } from "~/shell/shell-context";

import { taskQueries, TASKS_LIMIT } from "~/features/tasks/queries";
import { activityTimeBucket } from "./activity-time";
import { filterActivityStories, type ActivityFilter } from "./activity-filter";

import { useListKeys } from "../tasks/list-keys";
import { activityRoots } from "./story-links";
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
    description: "Tasks that are created, moved, assigned or finished show up here.",
  },
};

/** Minute snapshots refresh calendar headings at midnight without changing story order. */
function useActivityMinute(): number {
  const read = () => Math.floor(Date.now() / 60_000) * 60_000;
  return useSyncExternalStore(minuteTick.subscribe, read, read);
}

/**
 * Turns a stored reaction name into its emoji. The emoji table is large, so it loads in the
 * browser only when the feed has a reaction to show; until then reactions read :name:.
 */
function useEmojiGlyph(enabled: boolean): (name: string) => string | null {
  const { data } = useQuery({
    queryKey: ["emoji-glyph"],
    queryFn: async () => (await import("@birdwatch/factory-backend/lib/emoji")).emojiGlyph,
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
  filter,
}: {
  board: string;
  filter?: ActivityFilter;
  kind: ActivityKind | undefined;
  /** The thread open in the side panel, marked in the list. */
  selectedThread: string | null;
}) {
  const me = useMe();
  const { data: mentionables = [] } = useQuery(q.mentionables(board));
  const mentionActors = [...mentionables.map((person) => person.actor), me.actor];
  const shell = useShell();
  const zone = useTimeZone();
  const now = useActivityMinute();
  // Read each filter's state directly: open() caps all open states at 200 and can omit counted tasks.
  const tasks = useQuery(
    filter
      ? taskQueries.list(board, { status: "all", blocked: true, limit: TASKS_LIMIT })
      : taskQueries.open(board),
  );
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
    boardQuery(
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
  const knownRoots = activityRoots(rows);
  const hasReactions = rows.some((row) => row.event.type === "reaction.added");
  const glyph = useEmojiGlyph(hasReactions);
  const stories = filterActivityStories(groupEvents(rows, dayOf), filter, tasks.data?.tasks ?? []);
  const days = storiesByDay(stories, (at) => activityTimeBucket(at, now, zone));

  const lastPage = pages.at(-1);
  const nextBefore = befores.length === 0 ? headOlder : (lastPage?.data?.older ?? null);
  const loadingOlder = lastPage !== undefined && lastPage.isPending;
  const showOlder = () => {
    if (nextBefore === null) return;
    setPaging({ kind, befores: [...befores, nextBefore] });
  };

  // What is shown stays while a fetch again fails (offline): data/load-state.ts.
  const headState = loadState(head);
  if (headState === "loading") {
    return <RowSkeleton count={6} label="Loading activity" variant="message" />;
  }
  if (headState === "failed") {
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
      <div className={cn(fetching && "opacity-60")}>
        <Empty size="compact">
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
                <Button render={<Link to="/settings/people" />} size="sm" variant="outline">
                  <UserPlusIcon aria-hidden="true" />
                  Invite people
                </Button>
              ) : null}
            </div>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div
      aria-busy={fetching || undefined}
      className={cn("flex flex-col gap-4 transition-opacity", fetching && "opacity-60")}
      ref={listRef}
    >
      {filter && loadState(tasks) === "failed" ? (
        <ErrorState
          error={tasks.error}
          onRetry={() => void tasks.refetch()}
          title="Task filter could not load"
        />
      ) : filter && loadState(tasks) === "loading" ? (
        <RowSkeleton count={2} label="Loading filtered activity" variant="message" />
      ) : filter && stories.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground" role="status">
          No activity matches this filter.
        </p>
      ) : null}
      {days.map(({ day: label, stories }, index) => {
        return (
          <section aria-label={label} key={`${label}-${stories[0]!.key}`}>
            {/* Opaque, with the body's grain pinned to the viewport so the band matches the page;
                the short gradient below softens rows sliding under it. The Activity route turns
                off the page's top fade, which would otherwise fade this label. */}
            <h2
              className={cn(
                "sticky top-0 z-20 mb-0 bg-background bg-fixed pb-1 text-xs font-medium leading-4 text-muted-foreground surface-grain after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-2 after:bg-background after:bg-fixed after:surface-grain after:[mask-image:linear-gradient(to_bottom,black,transparent)]",
                index === 0 ? "pt-0" : "pt-4",
              )}
              suppressHydrationWarning
            >
              {label}
            </h2>
            <ol className="flex flex-col gap-0.5">
              {stories.map((story) => (
                <li key={story.key}>
                  <ActivityStoryRow
                    board={board}
                    knownRoots={knownRoots}
                    glyph={glyph}
                    me={me.actor}
                    mentionActors={mentionActors}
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
