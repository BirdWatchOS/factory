// One thread in the right panel: the task's details first when the root is a task, then the
// root, "N replies", the replies grouped like the channel, and the reply composer. With few
// replies they sit on the composer. It opens at the first reply that is new to you (under a
// "New" line), else at a linked reply, else at the end; follows new replies; and marks the
// thread read up to the replies you have actually seen.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (scroller column with the composer
// under it) and apps/web/src/components/chat/MessagesTimeline.tsx.
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerVisibility,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { TimelineSystemDivider } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/TimelineSystemDivider";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { announce } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { useDebouncer } from "@tanstack/react-pacer";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MessageSquareOffIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";

import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { isPendingId, type ThreadData } from "~/data/optimistic";
import { type Me, q, useMe } from "~/data/queries";
import { useMarkThreadRead } from "~/data/read-state";
import { Composer, useFailedSends } from "~/features/chat/composer";
import { FailedRow } from "~/features/chat/message/failed-row";
import { authorDisplay, MessageRow } from "~/features/chat/message/message-row";
import { TimelineActionsProvider } from "~/features/chat/message/timeline-actions";
import { useActorNames } from "~/features/chat/queries";
import { JumpToLatest } from "~/features/chat/timeline/jump-to-latest";
import {
  buildTimeline,
  countNew,
  highestNumberIn,
  isNewFor,
  messageNumber,
  newAfterMark,
  newestNumber,
  orderMessages,
  type TimelineMessage,
} from "~/features/chat/timeline/timeline-model";
import { UnreadDivider } from "~/features/chat/timeline/unread-divider";
import { useDocumentActive } from "~/features/chat/use-document-active";
import { TaskDetails } from "~/features/tasks/task-details";
import { titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";

import { ThreadHeader } from "./thread-header";

/** How long a linked reply (?message=) stays highlighted. */
const FLASH_MS = 2600;

/** The most replies board.thread sends; older ones are left out (`truncated`). */
const THREAD_REPLY_LIMIT = 1000;

const ROW_ITEM =
  "min-w-0 px-3 [contain-intrinsic-size:auto_3.5rem] has-[[data-engaged]]:[content-visibility:visible]";

function isEditable(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select, [contenteditable]") !== null)
  );
}

export function ThreadView({
  board,
  id,
  highlight,
  onClose,
}: {
  board: string;
  /** The root message number (a reply's number is moved to its root). */
  id: string;
  /** A reply to scroll to and flash (?message=). */
  highlight?: string;
  onClose: () => void;
}) {
  const me = useMe();
  const navigate = useNavigate();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const thread = useQuery(q.thread(board, id));
  const data = thread.data;

  // Focus returns to whatever opened the panel when it closes.
  useEffect(() => {
    const opener = document.activeElement;
    const node = panel.current;
    return () => {
      const focus = document.activeElement;
      const lost = focus === null || focus === document.body || (node?.contains(focus) ?? false);
      if (lost && opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);

  // Opened by a reply's number (the quick switcher, a link to a reply): show it as its root's
  // thread with the reply flashed, so replies, failed sends and edits all key on the root.
  const rootId = data?.root.id;
  const misaddressed = rootId !== undefined && rootId !== id;
  useEffect(() => {
    if (!misaddressed || rootId === undefined) return;
    void navigate({
      to: ".",
      search: threadSearch(Number(rootId), Number(highlight ?? id)),
      replace: true,
    });
  }, [misaddressed, rootId, highlight, id, navigate]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Keys from menus and pickers (rendered outside the panel) are theirs to handle.
    const inside = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (event.key !== "Escape" || event.defaultPrevented || !inside || isEditable(event.target)) {
      return;
    }
    event.preventDefault();
    onClose();
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex h-full min-h-0 w-full min-w-0 flex-col bg-background"
      onKeyDown={onKeyDown}
      ref={panel}
    >
      <ThreadHeader
        board={board}
        channel={data?.root.channel ?? null}
        headingId={headingId}
        headingRef={heading}
        onClose={onClose}
        root={rootId ?? id}
      />
      {thread.isError && data === undefined ? (
        <ErrorState
          className="flex-1"
          error={thread.error}
          onClose={onClose}
          onRetry={() => void thread.refetch()}
          title="Couldn't load this thread"
        />
      ) : data === undefined || misaddressed ? (
        <RowSkeleton className="px-3 pt-2" count={3} label="Loading thread" variant="message" />
      ) : data === null ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquareOffIcon />
              </EmptyMedia>
              <EmptyTitle>Thread not found</EmptyTitle>
              <EmptyDescription>
                Message #{id} was deleted, or it is in a channel you can't read.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : (
        <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor" key={data.root.id}>
          <ThreadBody
            board={board}
            focusHeading={() => heading.current?.focus({ preventScroll: true })}
            highlight={highlight}
            me={me}
            onClose={onClose}
            thread={data}
          />
        </MessageScrollerProvider>
      )}
    </section>
  );
}

function ThreadBody({
  board,
  thread,
  me,
  highlight,
  focusHeading,
  onClose,
}: {
  board: string;
  thread: ThreadData;
  me: Me;
  highlight: string | undefined;
  focusHeading: () => void;
  onClose: () => void;
}) {
  const zone = useTimeZone();
  const active = useDocumentActive();
  const navigate = useNavigate();
  const names = useActorNames();
  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const visibility = useMessageScrollerVisibility();
  const markThreadRead = useMarkThreadRead();
  const root = thread.root;
  const rootN = messageNumber(root);
  const rights = thread.rights;

  const replies = useMemo(() => orderMessages(thread.replies), [thread.replies]);
  const newest = Math.max(rootN ?? 0, newestNumber(replies) ?? 0) || null;
  // The "New" line: your mark when the panel opened. It stays put while you read, as in the
  // channel; "Mark unread from here" moves it.
  const [newAfter, setNewAfter] = useState<number | null>(() =>
    newAfterMark(thread.readThrough, newest),
  );
  const rows = useMemo(
    () => buildTimeline(replies, { timeZone: zone, newAfter, me: me.actor }),
    [replies, zone, newAfter, me.actor],
  );
  const byKey = useMemo(() => {
    const map = new Map<string, TimelineMessage>(rows.map((row) => [row.key, row.message]));
    map.set("root", root);
    return map;
  }, [rows, root]);
  const newReplies = useMemo(
    () => rows.filter((row) => isNewFor(row.message, newAfter, me.actor)).map((row) => row.message),
    [rows, newAfter, me.actor],
  );
  const highestSeen = highestNumberIn(visibility.visibleMessageIds, byKey);
  const [seenThrough, setSeenThrough] = useState<number | null>(null);
  if (highestSeen !== null && (seenThrough === null || highestSeen > seenThrough)) {
    setSeenThrough(highestSeen);
  }
  const unseenCount =
    newAfter === null ? 0 : countNew(newReplies, Math.max(newAfter, seenThrough ?? 0), me.actor);

  const lastKey = rows.at(-1)?.key;
  // Your own send scrolls to the end, even when you had scrolled up.
  const lastRow = rows.at(-1);
  const ownPendingKey =
    lastRow && isPendingId(lastRow.message.id) && lastRow.message.author.actor === me.actor
      ? lastRow.key
      : null;
  useEffect(() => {
    if (ownPendingKey !== null) scrollToEnd({ behavior: "smooth" });
  }, [ownPendingKey, scrollToEnd]);

  // Opens at a linked reply or the first new one, then lets go so later replies never pull
  // the view.
  const [anchorArmed, setAnchorArmed] = useState(true);
  useEffect(() => {
    if (!anchorArmed) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAnchorArmed(false));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [anchorArmed]);

  // Without a composer to focus, focus goes to the heading (once, when the thread opens).
  const focusedOnce = useRef(false);
  useEffect(() => {
    if (focusedOnce.current) return;
    focusedOnce.current = true;
    if (!rights.post) focusHeading();
  }, [rights.post, focusHeading]);

  // Read marks follow the replies on screen, a moment after they settle; closing the panel
  // sends the last one at once. "Mark unread from here" holds them back until it closes.
  const [holdRead, setHoldRead] = useState(false);
  const { maybeExecute: markSoon, cancel: cancelMark } = useDebouncer(
    (through: number) => {
      if (rootN !== null) markThreadRead({ board, root: rootN, through });
    },
    { wait: 500, onUnmount: (debouncer) => debouncer.flush() },
  );
  useEffect(() => {
    if (!anchorArmed && active && !holdRead && highestSeen !== null) markSoon(highestSeen);
  }, [anchorArmed, active, holdRead, highestSeen, markSoon]);

  // A linked reply: scroll to it, flash it, then drop ?message so a reload does not repeat it.
  const target =
    highlight === undefined
      ? undefined
      : highlight === root.id
        ? { key: "root", id: root.id }
        : rows.find((row) => row.message.id === highlight);
  const targetKey = target?.key ?? null;
  const [flashKey, setFlashKey] = useState<string | null>(null);
  if (targetKey !== null && flashKey !== targetKey && highlight !== undefined)
    setFlashKey(targetKey);
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (flashKey === null || scrolledFor.current === flashKey) return;
    scrolledFor.current = flashKey;
    scrollToMessage(flashKey, { align: "center" });
    void navigate({ to: ".", search: (prev) => ({ ...prev, message: undefined }), replace: true });
  }, [flashKey, scrollToMessage, navigate]);
  useEffect(() => {
    if (flashKey === null) return;
    const timer = window.setTimeout(() => setFlashKey(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashKey]);
  // The first view opens at the linked reply, or else at the first new one.
  const anchorKey = targetKey ?? rows.find((row) => row.unread)?.key ?? null;

  // Screen readers hear replies from others as they arrive.
  const announcedThrough = useRef<number | null>(newest);
  useEffect(() => {
    const seen = announcedThrough.current;
    announcedThrough.current = newest;
    if (seen === null || newest === null || newest <= seen) return;
    const fresh = replies.filter((reply) => {
      const n = messageNumber(reply);
      return n !== null && n > seen && reply.author.actor !== me.actor;
    });
    const only = fresh.length === 1 ? fresh[0] : undefined;
    if (only) {
      const author = authorDisplay(only.author.actor, names);
      announce(`${author.name} replied: ${titleOf(only.text).slice(0, 140)}`, "thread-view");
    } else if (fresh.length > 1) {
      announce(`${fresh.length} new replies`, "thread-view");
    }
  }, [newest, replies, me.actor, names]);

  const markUnread = (message: { id: string }) => {
    const n = Number(message.id);
    if (!Number.isInteger(n) || rootN === null) return;
    cancelMark();
    markThreadRead({ board, root: rootN, through: n, unread: true });
    setNewAfter(n - 1);
    setHoldRead(true);
  };

  const failed = useFailedSends({ board, root: root.id });
  const count = replies.length;
  const countLabel = `${count.toLocaleString("en-US")}${thread.truncated ? "+" : ""} ${count === 1 ? "reply" : "replies"}`;

  return (
    <TimelineActionsProvider
      board={board}
      channel={root.channel}
      kind="thread"
      me={me}
      onMarkUnread={markUnread}
      rights={rights}
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <MessageScroller>
          <MessageScrollerViewport className="scroll-fade-t" preserveScrollOnPrepend={false}>
            {/* justify-end: with few replies they sit on the composer. */}
            <MessageScrollerContent
              aria-label="Thread messages"
              className="justify-end gap-0 pt-1 pb-3"
              data-timeline-rows=""
              role="feed"
            >
              {root.task && !root.deleted ? (
                <MessageScrollerItem className="min-w-0 px-3 pb-2" messageId="task">
                  <TaskDetails board={board} rights={rights} root={root} task={root.task} />
                </MessageScrollerItem>
              ) : null}
              <MessageScrollerItem
                className={ROW_ITEM}
                messageId="root"
                scrollAnchor={anchorArmed && anchorKey === "root"}
              >
                <MessageRow
                  flash={flashKey === "root"}
                  hideTask
                  message={root}
                  tabStop={lastKey === undefined}
                />
              </MessageScrollerItem>
              {count > 0 ? (
                <MessageScrollerItem className="min-w-0 px-3" messageId="replies-divider">
                  <TimelineSystemDivider label={countLabel} />
                  {thread.truncated ? (
                    <p className="pb-1 text-center text-2xs text-muted-foreground">
                      Showing the latest {THREAD_REPLY_LIMIT.toLocaleString("en-US")} replies.
                    </p>
                  ) : null}
                </MessageScrollerItem>
              ) : null}
              {rows.map((row) => (
                <MessageScrollerItem
                  className={cn(
                    ROW_ITEM,
                    !row.grouped && row.day === null && !row.unread && "pt-2",
                  )}
                  key={row.key}
                  messageId={row.key}
                  scrollAnchor={anchorArmed && anchorKey === row.key}
                >
                  {row.unread ? <UnreadDivider /> : null}
                  <MessageRow
                    flash={flashKey === row.key}
                    grouped={row.grouped}
                    message={row.message}
                    tabStop={row.key === lastKey}
                  />
                </MessageScrollerItem>
              ))}
              {failed.map((send) => (
                <MessageScrollerItem
                  className="min-w-0 px-3 pt-2"
                  key={send.key}
                  messageId={`failed:${send.key}`}
                >
                  <FailedRow actor={me.actor} send={send} />
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <JumpToLatest bottom={0} newCount={unseenCount} unit="reply" />
        </MessageScroller>
      </div>
      {/* Clears the home indicator when the panel is a full-height sheet on phones. */}
      <div className="shrink-0 px-3 pb-[max(--spacing(3),env(safe-area-inset-bottom))]">
        <Composer
          autoFocus
          // Esc in an empty reply box closes the thread, as the close button's tooltip says.
          onEscape={({ empty }) => {
            if (!empty) return false;
            onClose();
            return true;
          }}
          placeholder="Reply…"
          target={{ board, root: root.id }}
        />
      </div>
    </TimelineActionsProvider>
  );
}
