import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ListChecksIcon, MessageSquareIcon } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Composer } from "~/components/board/composer";
import { MoreButton, Page } from "~/components/board/page";
import { ThreadCard } from "~/components/board/thread-card";
import { api } from "~/lib/api";
import { newKey } from "~/lib/board";
import { useOpenThread } from "~/lib/navigation";

export const Route = createFileRoute("/_authed/board/$board/c/$")({
  component: Channel,
});

function Channel() {
  const { board, _splat } = Route.useParams();
  const channel = (_splat ?? "").replace(/\/+$/, "");
  const search = Route.useSearch();
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  const [limit, setLimit] = useState(50);
  const [asTask, setAsTask] = useState(false);
  const page = useQuery(api.board.threads, {
    board,
    channel,
    limit,
    ...(query ? { text: query } : {}),
  });
  const post = useMutation(api.board.post);
  const createTask = useMutation(api.board.createTask);
  const open = useOpenThread();

  return (
    <Page
      title={<span className="font-mono">{channel}</span>}
      subtitle="Threads with the newest activity first."
      actions={
        <Input
          type="search"
          size="sm"
          placeholder="Search this channel"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-56"
        />
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          {page === undefined ? (
            <div className="space-y-3 p-4">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : page.threads.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{query ? "No matches" : "No threads yet"}</EmptyTitle>
                <EmptyDescription>
                  {query ? "Try other words." : "Start one below."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              {page.threads.map((t) => (
                <ThreadCard
                  key={t.root.id}
                  summary={t}
                  selected={String(search.thread) === t.root.id}
                  onOpen={() => open(t.root.id)}
                />
              ))}
              <MoreButton
                shown={page.threads.length}
                limit={limit}
                onMore={() => setLimit((l) => Math.min(200, l + 50))}
              />
            </>
          )}
        </div>
        <div className="shrink-0 border-t p-3">
          <Composer
            placeholder={asTask ? `New task in ${channel}` : `Message ${channel}`}
            submitLabel={asTask ? "Make task" : "Send"}
            extra={
              <Button
                size="xs"
                variant={asTask ? "secondary" : "ghost"}
                onClick={() => setAsTask((v) => !v)}
                aria-pressed={asTask}
              >
                {asTask ? <ListChecksIcon /> : <MessageSquareIcon />}
                {asTask ? "As a task" : "As a message"}
              </Button>
            }
            onSend={async (body) => {
              const result = asTask
                ? (await createTask({ board, channel, text: body, idempotencyKey: newKey() })).task
                : (await post({ board, channel, text: body, idempotencyKey: newKey() })).message;
              if (asTask) open(result.id);
            }}
          />
        </div>
      </div>
    </Page>
  );
}
