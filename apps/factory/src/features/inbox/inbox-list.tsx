// The Inbox list: All, Needs you, Mentions and Assigned as tabs (kept in the URL), "Mark all
// read", and the items. j and k move between items, o or Enter opens one, e marks it read.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import {
  Toggle,
  ToggleGroup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/toggle-group";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CheckCheckIcon, InboxIcon } from "lucide-react";
import { useRef } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { useMe } from "~/data/queries";
import { useMarkInboxRead, useMarkThreadRead } from "~/data/read-state";

import { keyboardBusy, useListKeys } from "../tasks/list-keys";
import { InboxRow } from "./inbox-row";
import {
  type InboxItem,
  inboxCounts,
  inboxItems,
  inboxQuery,
  type InboxTab,
  newestInThread,
} from "./queries";

const TAB_LABELS: Record<InboxTab | "all", string> = {
  all: "All",
  needs: "Needs you",
  mentions: "Mentions",
  assigned: "Assigned",
};

const EMPTY_TEXT: Record<InboxTab | "all", { title: string; description: string }> = {
  all: {
    title: "You're all caught up.",
    description: "Tasks waiting on you, mentions of you and tasks assigned to you show up here.",
  },
  needs: {
    title: "Nothing is waiting on you.",
    description: "Your tasks that ask a question or wait for approval show up here.",
  },
  mentions: {
    title: "No mentions yet.",
    description: "Messages that @mention you or one of your agents show up here.",
  },
  assigned: {
    title: "Nothing is assigned to you.",
    description: "Open tasks assigned to you or one of your agents show up here.",
  },
};

export function InboxList({
  board,
  tab,
  onTabChange,
  selectedThread,
}: {
  board: string;
  tab: InboxTab | undefined;
  onTabChange: (tab: InboxTab | undefined) => void;
  /** The thread open in the side panel, marked in the list. */
  selectedThread: string | null;
}) {
  const me = useMe();
  const inbox = useQuery({ ...inboxQuery(board), placeholderData: keepPreviousData });
  const markThread = useMarkThreadRead();
  const markAll = useMarkInboxRead();
  const listRef = useRef<HTMLDivElement>(null);
  useListKeys(listRef, "a[data-inbox-row]");

  const items = inbox.data ? inboxItems(inbox.data, tab) : [];
  const counts = inbox.data ? inboxCounts(inbox.data) : null;
  const markRead = (item: InboxItem) =>
    markThread({ board, root: Number(item.root), through: newestInThread(item) });

  useHotkeys(
    "e",
    () => {
      const active = document.activeElement;
      const root = active?.closest<HTMLElement>("[data-inbox-root]")?.dataset.inboxRoot;
      const item = root ? items.find((candidate) => candidate.root === root) : undefined;
      if (item?.unread) markRead(item);
    },
    { preventDefault: true, ignoreEventWhen: keyboardBusy },
  );

  const view = tab ?? "all";
  const tabCount = (option: InboxTab | "all"): number | null => {
    if (!counts) return null;
    if (option === "needs") return counts.needs;
    if (option === "mentions") return counts.mentions;
    if (option === "assigned") return counts.assigned;
    return null;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Show"
          onValueChange={(value) => {
            const next = value[0] as InboxTab | "all" | undefined;
            if (!next) return;
            onTabChange(next === "all" ? undefined : next);
          }}
          value={[view]}
          variant="segmented"
        >
          {(["all", "needs", "mentions", "assigned"] as const).map((option) => {
            const count = tabCount(option);
            return (
              <Toggle key={option} value={option}>
                {TAB_LABELS[option]}
                {count !== null && count > 0 ? (
                  <span className="text-muted-foreground tabular-nums">{count}</span>
                ) : null}
              </Toggle>
            );
          })}
        </ToggleGroup>
        <Button
          className="ms-auto"
          disabled={!counts || counts.unread === 0}
          onClick={() => markAll(board)}
          size="sm"
          variant="outline"
        >
          <CheckCheckIcon aria-hidden="true" />
          Mark all read
        </Button>
      </div>

      {inbox.isPending ? (
        <RowSkeleton count={4} label="Loading your inbox" variant="message" />
      ) : inbox.isError ? (
        <ErrorState
          error={inbox.error}
          onRetry={() => void inbox.refetch()}
          title="Your inbox could not load"
        />
      ) : items.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>{EMPTY_TEXT[view].title}</EmptyTitle>
            <EmptyDescription>{EMPTY_TEXT[view].description}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div
          aria-busy={inbox.isPlaceholderData || undefined}
          className={cn("transition-opacity", inbox.isPlaceholderData && "opacity-60")}
          ref={listRef}
        >
          <ul aria-label={TAB_LABELS[view]} className="flex flex-col gap-px">
            {items.map((item) => (
              <li key={item.key}>
                <InboxRow
                  item={item}
                  me={me}
                  onMarkRead={markRead}
                  selected={item.root === selectedThread}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
