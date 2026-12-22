"use client";
// Activity: everything that happened on the board, newest first. Events about one thread in a
// row fold into one story, so a task's status changes, replies and assignee read as one item.
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { ACTIVITY_FILTER_LABELS, type ActivityFilter } from "~/features/activity/activity-filter";

import { ActivitySummary } from "~/features/activity/activity-summary";

import { CountTotal } from "~/components/count-badge";
import { dayKey, useTimeZone } from "~/lib/time";
import { groupEvents } from "~/features/activity/group-events";
import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { ActivityFeed } from "~/features/activity/activity-feed";
import {
  type ActivityKind,
  activityQuery,
  validateActivitySearch,
} from "~/features/activity/queries";
import { validateBoardSearch } from "~/lib/board-search";
import { Link, useNavigate, useBoardParams, type Search, useSearch } from "~/lib/router";

const KIND_LABELS: Record<ActivityKind | "all", string> = {
  all: "All",
  messages: "Messages",
  tasks: "Tasks",
};

/** The page's own search, and the board's (?task=, ?thread=, ?message=). */
function validateSearch(search: Search) {
  return { ...validateBoardSearch(search), ...validateActivitySearch(search) };
}

export function ActivityPage() {
  const board = useBoardParams().board ?? "";
  const [filter, setFilter] = useState<ActivityFilter>();
  const search = useSearch(validateSearch);
  const zone = useTimeZone();
  const { data: all } = useQuery(activityQuery(board, undefined));
  const count = groupEvents(all?.rows ?? [], (at) => dayKey(at, zone)).length;
  const navigate = useNavigate();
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
      <PageHeading
        title="Activity"
        description={`Everything on ${board}, newest first`}
        className="mb-1"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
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
      </div>
      {/* Always mounted, so screen readers announce the change when a filter toggles on or off. */}
      <div className="sr-only" role="status">
        {filter ? `Showing: ${ACTIVITY_FILTER_LABELS[filter]}` : ""}
      </div>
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
