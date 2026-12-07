// Under a root with replies: who replied, how many, and when, as one link that opens the thread
// in the panel. Hovering swaps the time for "View thread".
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import { Avatar } from "~/components/avatar";
import type { ThreadInfo } from "~/data/optimistic";
import type { MessageView } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { formatAgoLong } from "~/lib/time";

export function ThreadSummary({ message, thread }: { message: MessageView; thread: ThreadInfo }) {
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const openThread = useSearch({
    from: "/_authed/board/$board",
    select: (search) => search.thread,
  });
  const open = openThread !== undefined && String(openThread) === message.id;
  const count = thread.replies;
  const replies = `${count} ${count === 1 ? "reply" : "replies"}`;
  const last =
    thread.lastReplyAt === null ? null : `Last reply ${formatAgoLong(thread.lastReplyAt, now)}`;
  return (
    <Link
      aria-current={open ? "true" : undefined}
      aria-label={last ? `${replies}. ${last}. View thread` : `${replies}. View thread`}
      className={cn(
        "group/summary mt-1 -ms-1 inline-flex h-7 max-w-full items-center gap-2 rounded-md border border-transparent px-1 text-xs outline-none hover:border-border hover:bg-background focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-9",
        open && "border-border bg-background",
      )}
      search={threadSearch(message.id)}
      to="."
    >
      {thread.replyActors.length > 0 ? (
        <span className="flex shrink-0 -space-x-1">
          {thread.replyActors.slice(0, 3).map((actor) => (
            <Avatar actor={actor} className="ring-2 ring-background" key={actor} size="xs" />
          ))}
        </span>
      ) : null}
      <span className="shrink-0 font-semibold text-info-foreground">{replies}</span>
      {last ? (
        <span
          className="min-w-0 truncate text-muted-foreground group-hover/summary:hidden group-focus-visible/summary:hidden"
          suppressHydrationWarning
        >
          {last}
        </span>
      ) : null}
      <span className="hidden items-center gap-0.5 text-muted-foreground group-hover/summary:inline-flex group-focus-visible/summary:inline-flex">
        View thread
        <ChevronRightIcon aria-hidden="true" className="size-3" />
      </span>
    </Link>
  );
}
