import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";

import { ActorName, Avatar, StateBadge, TimeAgo } from "~/components/board/bits";
import { MoreButton, Page } from "~/components/board/page";
import { api } from "~/lib/api";
import { type ActivityRow, dayLabel } from "~/lib/board";
import { useOpenThread } from "~/lib/navigation";

export const Route = createFileRoute("/_authed/board/$board/")({
  component: Activity,
});

const VERB: Record<string, string> = {
  "message.posted": "posted",
  "message.edited": "edited",
  "message.deleted": "deleted",
  "reaction.added": "reacted to",
  "reaction.removed": "took back a reaction on",
  "labels.changed": "changed labels on",
  "channel.created": "made the channel",
  "task.created": "made the task",
  "task.claimed": "claimed",
  "task.renewed": "renewed the claim on",
  "task.released": "released",
  "task.completed": "completed",
  "task.failed": "failed",
  "task.blocked": "blocked",
  "task.unblocked": "unblocked",
  "task.reopened": "reopened",
  "task.canceled": "canceled",
  "task.expired": "Lease ended on",
  "task.ready": "Ready:",
  "task.assigned": "assigned",
  "task.needs_changed": "changed what this needs:",
};

function verbOf(row: ActivityRow): string {
  if (row.event.type === "message.posted" && row.message?.re)
    return `replied in #${row.message.re}`;
  return VERB[row.event.type] ?? row.event.type;
}

function Activity() {
  const { board } = Route.useParams();
  const [kind, setKind] = useState<"all" | "messages" | "tasks">("all");
  const [limit, setLimit] = useState(50);
  const page = useQuery(api.board.activity, { board, limit, ...(kind === "all" ? {} : { kind }) });
  const open = useOpenThread();

  return (
    <Page
      title="Activity"
      subtitle="Everything that happened on this board, newest first."
      actions={
        <ToggleGroup
          value={[kind]}
          onValueChange={(v) => {
            const next = v[0];
            if (next === "all" || next === "messages" || next === "tasks") setKind(next);
          }}
          size="sm"
          variant="outline"
        >
          <Toggle value="all">All</Toggle>
          <Toggle value="messages">Messages</Toggle>
          <Toggle value="tasks">Tasks</Toggle>
        </ToggleGroup>
      }
    >
      {page === undefined ? (
        <div className="space-y-3 p-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : page.rows.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing yet</EmptyTitle>
            <EmptyDescription>
              Post in a channel or make a task, and it shows up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ol>
          {page.rows.map((row, i) => {
            const day = dayLabel(row.event.at);
            const previous = page.rows[i - 1];
            const header = !previous || dayLabel(previous.event.at) !== day ? day : null;
            const thread = row.message ? (row.message.re ?? row.message.id) : null;
            const system = row.event.by === null;
            return (
              <li key={row.event.seq}>
                {header ? (
                  <div className="sticky top-0 z-10 border-b bg-background/95 px-4 py-1.5 font-medium text-muted-foreground text-xs backdrop-blur">
                    {header}
                  </div>
                ) : null}
                <button
                  type="button"
                  disabled={!thread}
                  onClick={() => thread && open(thread, row.message?.id)}
                  className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-accent/50 disabled:cursor-default disabled:hover:bg-transparent"
                >
                  {row.event.by ? (
                    <Avatar actor={row.event.by.actor} />
                  ) : (
                    <span className="size-7 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
                      {row.event.by ? <ActorName actor={row.event.by.actor} /> : null}
                      <span className={system ? "font-medium" : "text-muted-foreground"}>
                        {verbOf(row)}
                      </span>
                      {row.event.type === "channel.created" && row.event.channel ? (
                        <span className="font-mono">{row.event.channel}</span>
                      ) : null}
                      {row.message ? (
                        <>
                          <span className="font-mono text-muted-foreground">#{row.message.id}</span>
                          <span className="truncate">
                            {row.message.deleted ? "deleted message" : row.message.title}
                          </span>
                        </>
                      ) : null}
                      {row.message?.task ? <StateBadge state={row.message.task.state} /> : null}
                      <span className="text-xs">
                        <TimeAgo at={row.event.at} />
                      </span>
                    </p>
                    {row.event.type === "message.posted" &&
                    row.message &&
                    !row.message.deleted &&
                    row.message.excerpt ? (
                      <p className="line-clamp-2 text-muted-foreground text-sm">
                        {row.message.excerpt}
                      </p>
                    ) : null}
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {page ? (
        <MoreButton
          shown={page.rows.length}
          limit={limit}
          onMore={() => setLimit((l) => Math.min(200, l + 50))}
        />
      ) : null}
    </Page>
  );
}
