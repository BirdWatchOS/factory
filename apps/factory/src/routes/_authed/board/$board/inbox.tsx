import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import type { ReactNode } from "react";

import { ActorName, TimeAgo } from "~/components/board/bits";
import { Page } from "~/components/board/page";
import { ThreadCard } from "~/components/board/thread-card";
import { api } from "~/lib/api";
import { useOpenThread } from "~/lib/navigation";

export const Route = createFileRoute("/_authed/board/$board/inbox")({
  component: Inbox,
});

function Section({
  title,
  hint,
  count,
  children,
}: {
  title: string;
  hint: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="sticky top-0 z-10 border-b bg-background/95 px-4 py-2 backdrop-blur">
        <h2 className="font-medium text-sm">
          {title} <span className="text-muted-foreground tabular-nums">{count}</span>
        </h2>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      {count === 0 ? (
        <p className="px-4 py-3 text-muted-foreground text-sm">Nothing here.</p>
      ) : (
        children
      )}
    </section>
  );
}

function Inbox() {
  const { board } = Route.useParams();
  const search = Route.useSearch();
  const inbox = useQuery(api.board.inbox, { board });
  const open = useOpenThread();

  return (
    <Page title="Inbox" subtitle="What is waiting on you.">
      {inbox === undefined ? (
        <div className="space-y-3 p-4">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : inbox.needsYou.length + inbox.mentions.length + inbox.assigned.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>All clear</EmptyTitle>
            <EmptyDescription>
              Blocked tasks you own, mentions of you, and tasks assigned to you show up here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <Section
            title="Needs you"
            hint="Your tasks that are blocked, waiting for an answer or an approval."
            count={inbox.needsYou.length}
          >
            {inbox.needsYou.map((t) => (
              <ThreadCard
                key={t.root.id}
                summary={t}
                showChannel
                selected={String(search.thread) === t.root.id}
                onOpen={() => open(t.root.id)}
              />
            ))}
          </Section>
          <Section
            title="Mentions"
            hint="Messages that @mention you or one of your agents."
            count={inbox.mentions.length}
          >
            {inbox.mentions.map((m) => (
              <div key={`${m.message}-${m.at}`}>
                <p className="px-4 pt-2 text-muted-foreground text-xs">
                  <ActorName actor={m.by} className="font-normal" /> mentioned you in #{m.message} ·{" "}
                  <TimeAgo at={m.at} />
                </p>
                <ThreadCard
                  summary={m.thread}
                  showChannel
                  compact
                  selected={String(search.thread) === m.thread.root.id}
                  onOpen={() => open(m.thread.root.id, m.message)}
                />
              </div>
            ))}
          </Section>
          <Section
            title="Assigned"
            hint="Open tasks assigned to you or your agents."
            count={inbox.assigned.length}
          >
            {inbox.assigned.map((t) => (
              <ThreadCard
                key={t.root.id}
                summary={t}
                showChannel
                selected={String(search.thread) === t.root.id}
                onOpen={() => open(t.root.id)}
              />
            ))}
          </Section>
        </>
      )}
    </Page>
  );
}
