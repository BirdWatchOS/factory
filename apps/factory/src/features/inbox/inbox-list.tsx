// The Inbox list: All, Unread, Mentions and Assigned as tabs (kept in the URL), "Mark all
// read", and the items (task runs' "Run ended" and "Waiting for you" show in All and Unread). j and k move between items, o or Enter opens one, e marks it read. On
// the Assigned tab, tasks can be selected to change many at once (features/tasks/selection).
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowInbox.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Tooltip,
  TooltipTrigger,
  TooltipPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/tooltip";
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
import { loadState } from "~/data/load-state";
import { q, useMe } from "~/data/queries";
import { useMarkInboxRead, useMarkThreadRead } from "~/data/read-state";

import { keyboardBusy, useListKeys } from "../tasks/list-keys";
import { SelectionBar } from "../tasks/selection/selection-bar";
import { useKeepListed, useSelectionKeys, useSelectionScope } from "../tasks/selection/selection";
import { InboxRow } from "./inbox-row";
import {
  clearsOnReply,
  type InboxItem,
  inboxCounts,
  inboxItems,
  inboxQuery,
  type InboxTab,
  markableCount,
  newestInThread,
} from "./queries";

const TAB_LABELS: Record<InboxTab | "all", string> = {
  all: "All",
  unread: "Unread",
  mentions: "Mentions",
  assigned: "Assigned",
};

const EMPTY_TEXT: Record<InboxTab | "all", { title: string; description: string }> = {
  all: {
    title: "You're all caught up.",
    description:
      "Mentions of you, tasks assigned to you, and agent runs that ended or wait for you show up here.",
  },
  unread: {
    title: "No unread items",
    description: "You’re all caught up.",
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
  const { data: mentionables = [] } = useQuery(q.mentionables(board));
  const mentionActors = [...mentionables.map((person) => person.actor), me.actor];
  const inbox = useQuery({ ...inboxQuery(board), placeholderData: keepPreviousData });
  const markThread = useMarkThreadRead();
  const listRef = useRef<HTMLDivElement>(null);
  useListKeys(listRef, "a[data-inbox-row]");
  const selectable = tab === "assigned";
  useSelectionScope(selectable ? `inbox:${board}:assigned` : null);
  useSelectionKeys(listRef, board, { enabled: selectable });
  // A selected task that leaves the Assigned tab (assigned to someone else) leaves the selection.
  useKeepListed(listRef, board);

  const items = inbox.data ? inboxItems(inbox.data, tab) : [];
  const markRead = (item: InboxItem) =>
    markThread({ board, root: Number(item.root), through: newestInThread(item) });

  useHotkeys(
    "e",
    () => {
      const active = document.activeElement;
      const root = active?.closest<HTMLElement>("[data-inbox-root]")?.dataset.inboxRoot;
      const item = root ? items.find((candidate) => candidate.root === root) : undefined;
      if (item?.unread && !clearsOnReply(item)) markRead(item);
    },
    { preventDefault: true, ignoreEventWhen: keyboardBusy },
  );

  const view = tab ?? "all";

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
          {(["all", "unread", "mentions", "assigned"] as const).map((option) => {
            const count = inbox.data
              ? inboxItems(inbox.data, option === "all" ? undefined : option).length
              : 0;
            return (
              <Toggle key={option} value={option}>
                {TAB_LABELS[option]}
                {count > 0 ? (
                  <span className="min-w-[1ch] font-medium text-muted-foreground text-xs tabular-nums">
                    {count}
                  </span>
                ) : null}
              </Toggle>
            );
          })}
        </ToggleGroup>
      </div>

      {loadState(inbox) === "loading" ? (
        <RowSkeleton count={4} label="Loading your inbox" variant="message" />
      ) : loadState(inbox) === "failed" ? (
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
          data-select-list=""
          ref={listRef}
        >
          <ul aria-label={TAB_LABELS[view]} className="flex flex-col gap-0.5">
            {items.map((item) => (
              <li key={item.key}>
                <InboxRow
                  mentionActors={mentionActors}
                  item={item}
                  me={me}
                  onMarkRead={markRead}
                  selectable={selectable}
                  selected={item.root === selectedThread}
                />
              </li>
            ))}
          </ul>
          {selectable ? <SelectionBar board={board} /> : null}
        </div>
      )}
    </div>
  );
}

// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowsPage.tsx.
export function InboxHeaderActions({ board }: { board: string }) {
  const { data } = useQuery(inboxQuery(board));
  const markAll = useMarkInboxRead();
  const unread = data ? inboxCounts(data).unread : 0;
  // "Waiting for you" items stay until you reply, so they leave nothing to mark read.
  const markable = data ? markableCount(data, unread) : 0;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          // Disabled buttons receive no pointer events; the wrapper keeps their explanation reachable.
          render={
            <span
              className="me-1 inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
              tabIndex={markable === 0 ? 0 : undefined}
            />
          }
        >
          <Button
            aria-label="Mark all read"
            disabled={markable === 0}
            onClick={() => markAll(board)}
            size="compact"
            variant="outline"
          >
            <CheckCheckIcon aria-hidden="true" />
            <span className="max-sm:hidden">Mark all read</span>
          </Button>
        </TooltipTrigger>
        <TooltipPopup>
          {markable > 0
            ? "Mark all read"
            : unread > 0
              ? "Waiting items clear when you reply"
              : "Nothing unread"}
        </TooltipPopup>
      </Tooltip>
    </>
  );
}
