"use client";
// All direct messages (D152) at /board/<b>/dm, opened with Mod+Shift+K: every conversation you
// are in, newest activity first, 50 at a time. At phone width it is a full-screen list.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquareIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { RowSkeleton } from "~/components/row-skeleton";
import { RelativeTime } from "~/components/time";
import { useMe } from "~/data/queries";
import { Link, useBoardParams } from "~/lib/router";

import { ConversationAvatar } from "./direct-sidebar-section";
import { conversationName, unreadOf } from "./direct-model";
import { DIRECT_ROUTE, NEW_DIRECT_ROUTE } from "./paths";
import { directQueries } from "./queries";

export function DirectListPage() {
  const board = useBoardParams().board ?? "";
  // Each "Show more" adds the next page's cursor.
  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  return (
    <Page
      actions={
        <Button render={<Link params={{ board }} to={NEW_DIRECT_ROUTE} />} size="sm">
          <PlusIcon aria-hidden />
          New message
        </Button>
      }
      crumbs={[{ key: "direct", label: "Direct messages" }]}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] px-4 sm:px-6 pb-8 gap-3"
      width="readable"
    >
      <div className="mb-1">
        <PageHeading title="Direct messages" />
        {/* Its own paragraph, not the heading's one-line description: it wraps, so all of it
            can be read at any width. */}
        <p className="mt-0.5 text-muted-foreground text-xs leading-normal">
          Only the people in a conversation can read it. Messages are not end-to-end encrypted: the
          people who run this server's database can read them.
        </p>
      </div>
      <ul aria-label="Direct messages" className="flex flex-col">
        {cursors.map((cursor, index) => (
          <ListPage
            board={board}
            cursor={cursor}
            first={index === 0}
            key={cursor ?? "first"}
            last={index === cursors.length - 1}
            onMore={(next) => setCursors((previous) => [...previous, next])}
          />
        ))}
      </ul>
    </Page>
  );
}

function ListPage({
  board,
  cursor,
  first,
  last,
  onMore,
}: {
  board: string;
  cursor: string | undefined;
  first: boolean;
  last: boolean;
  onMore: (next: string) => void;
}) {
  const me = useMe();
  const page = useQuery(directQueries.list(cursor));
  if (page.isError && !page.data) {
    return (
      <li>
        <ErrorState
          className="py-8"
          error={page.error}
          onRetry={() => void page.refetch()}
          title="Couldn't load direct messages"
        />
      </li>
    );
  }
  if (!page.data) {
    return (
      <li>
        <RowSkeleton count={first ? 6 : 2} label="Loading direct messages" />
      </li>
    );
  }
  if (first && page.data.conversations.length === 0) {
    return (
      <li>
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MessagesSquareIcon />
            </EmptyMedia>
            <EmptyTitle>No direct messages yet</EmptyTitle>
            <EmptyDescription>Start a conversation with anyone on the team.</EmptyDescription>
          </EmptyHeader>
          <Button render={<Link params={{ board }} to={NEW_DIRECT_ROUTE} />} variant="outline">
            <PlusIcon aria-hidden />
            New message
          </Button>
        </Empty>
      </li>
    );
  }
  const next = page.data.next;
  return (
    <>
      {page.data.conversations.map((conversation) => {
        const { bold, count } = unreadOf(conversation);
        return (
          <li key={conversation.key}>
            <Link
              className="flex min-w-0 items-center gap-3 rounded-md px-2 py-2.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              params={{ board, key: conversation.key }}
              to={DIRECT_ROUTE}
            >
              <ConversationAvatar conversation={conversation} me={me.principal} size="sm" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={
                    bold
                      ? "truncate font-semibold text-foreground text-sm"
                      : "truncate text-foreground text-sm"
                  }
                >
                  {conversationName(conversation, me.principal)}
                  {count > 0 ? <span className="sr-only">, {count} unread</span> : null}
                </span>
                <span className="truncate text-muted-foreground text-xs">
                  {conversation.excerpt || "No messages yet"}
                </span>
              </span>
              <RelativeTime
                at={conversation.lastMessageAt}
                className="shrink-0 text-muted-foreground text-xs"
              />
            </Link>
          </li>
        );
      })}
      {last && next ? (
        <li className="flex justify-center pt-2">
          <Button onClick={() => onMore(next)} size="sm" variant="ghost">
            Show more
          </Button>
        </li>
      ) : null}
    </>
  );
}
