// Activity: everything that happened on the board, newest first. Events about one thread in a
// row fold into one story, so a task's claim, replies and completion read as one item.
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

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
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Page
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "activity", label: "Activity" },
      ]}
      containerClassName="gap-3"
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
          </Toggle>
        ))}
      </ToggleGroup>
      <ActivityFeed
        board={board}
        kind={search.kind}
        selectedThread={search.thread === undefined ? null : String(search.thread)}
      />
    </Page>
  );
}
