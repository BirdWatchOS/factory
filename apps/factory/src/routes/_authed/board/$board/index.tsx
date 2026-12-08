// Activity: everything that happened on the board, newest first. Events about one thread in a
// row fold into one story, so a task's claim, replies and completion read as one item.
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { useState } from "react";
import { XIcon } from "lucide-react";
import { ACTIVITY_FILTER_LABELS, type ActivityFilter } from "~/features/activity/activity-filter";

import { ActivitySummary } from "~/features/activity/activity-summary";

import { CountTotal } from "~/components/count-badge";
import { dayKey, useTimeZone } from "~/lib/time";
import { groupEvents } from "~/features/activity/group-events";
import { Page } from "~/components/page";
import { throwRouteError } from "~/data/queries";
import { ActivityFeed } from "~/features/activity/activity-feed";
import {
  type ActivityKind,
  activityQuery,
  validateActivitySearch,
} from "~/features/activity/queries";

export const Route = createFileRoute("/_authed/board/$board/")({
  validateSearch: validateActivitySearch,
  loaderDeps: ({ search }) => ({ kind: search.kind }),
  loader: async ({ context: { queryClient }, params: { board }, deps, cause }) => {
    const head = activityQuery(board, deps.kind);
    // Switching between All, Messages and Tasks keeps the old rows (dimmed) until the new
    // ones arrive, so only the first visit waits.
    if (cause !== "enter") {
      void queryClient.prefetchQuery(head);
      return;
    }
    try {
      await queryClient.ensureQueryData(head);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: ({ params }) => ({ meta: [{ title: `Activity · ${params.board} · Factory` }] }),
  component: ActivityPage,
});

const KIND_LABELS: Record<ActivityKind | "all", string> = {
  all: "All",
  messages: "Messages",
  tasks: "Tasks",
};

function ActivityPage() {
  const { board } = Route.useParams();
  const [filter, setFilter] = useState<ActivityFilter>();
  const search = Route.useSearch();
  const zone = useTimeZone();
  const { data: all } = useQuery(activityQuery(board, undefined));
  const count = groupEvents(all?.rows ?? [], (at) => dayKey(at, zone)).length;
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Page
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "activity", label: "Activity" },
      ]}
      // The sticky time labels replace the page's top fade, which would fade them.
      topFade={false}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] px-6 pb-8 gap-3"
      width="readable"
    >
      <ToggleGroup
        aria-label="Show"
        className="self-start"
        onValueChange={(value) => {
          const next = value[0] as ActivityKind | "all" | undefined;
          if (!next) return;
          void navigate({
            search: (prev) => ({ ...prev, kind: next === "all" ? undefined : next }),
          });
        }}
        value={[search.kind ?? "all"]}
        variant="segmented"
      >
        {(["all", "messages", "tasks"] as const).map((option) => (
          <Toggle key={option} value={option}>
            {KIND_LABELS[option]}
            {option === "all" ? <CountTotal count={count} /> : null}
          </Toggle>
        ))}
      </ToggleGroup>
      <ActivitySummary board={board} filter={filter} onFilterChange={setFilter} />
      {filter ? (
        <div
          className="flex items-center gap-2 text-xs font-medium text-muted-foreground"
          role="status"
        >
          Showing: {ACTIVITY_FILTER_LABELS[filter]}
          <Button
            type="button"
            aria-label="Clear filter"
            onClick={() => setFilter(undefined)}
            variant="ghost-muted"
            size="icon-xs"
          >
            <XIcon aria-hidden className="size-3.5" />
          </Button>
        </div>
      ) : null}
      <ActivityFeed
        board={board}
        kind={search.kind}
        filter={filter}
        selectedThread={
          (search.task ?? search.thread) === undefined ? null : String(search.task ?? search.thread)
        }
      />
    </Page>
  );
}
