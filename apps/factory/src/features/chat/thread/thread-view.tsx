// One thread in the right panel: task details with root actions, or the root message,
// then "N replies", the replies grouped like the channel, and the reply composer.
// Opens with the parent and unread reply together when they fit, a linked message, or the end.
// It follows new replies and marks the thread read up to the replies you have actually seen.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (scroller column with the composer
// under it) and apps/web/src/components/chat/MessagesTimeline.tsx.
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
} from "@birdwatch/factory-ui/src/components/agent/message-scroller";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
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
import { TimelineDivider } from "~/features/chat/timeline/day-divider";
import { FailedRow } from "~/features/chat/message/failed-row";
import { MessageRow } from "~/features/chat/message/message-row";
import { authorDisplay } from "~/components/actor-name";
import { TimelineActionsProvider } from "~/features/chat/message/timeline-actions";
import { useActorNames } from "~/features/chat/queries";
import { SCROLL_EDGE_PX } from "~/features/chat/timeline/jump-to-latest";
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
import { LinkedSection } from "~/features/links/linked-section";
import { TaskDetails } from "~/features/tasks/task-details";
import { taskTitle } from "~/features/tasks/task-title";
import { titleOf } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";
import { PANEL_INSET_CLASS } from "~/shell/panel-width";

import { openingScrollTop } from "./opening-scroll";
import { ContextStrip } from "./context-strip";
import {
  CONTEXT_STRIP_PX,
  LABEL_GAP_PX,
  labelNudgeTop,
  sectionVisibleBelowStrip,
} from "./label-nudge";
import { ThreadHeader } from "./thread-header";
import { PanelScrollPill } from "./panel-scroll-pill";

/** How long a linked message (?message=) stays highlighted. */
const FLASH_MS = 2600;

/** The most replies board.thread sends; older ones are left out (`truncated`). */
const THREAD_REPLY_LIMIT = 1000;

const ROW_ITEM = cn(
  "min-w-0 [contain-intrinsic-size:auto_3.5rem] has-[[data-engaged]]:[content-visibility:visible]",
  PANEL_INSET_CLASS,
);

/** The gap between the list's faded bottom edge and the composer, so a cut-off line never touches it. */
const COMPOSER_GAP_PX = 8;
const PANEL_BOTTOM_FADE_PX = 12;

/** Reserve the stock pill's 28px touch height, 12px wrapper padding and bottom fade. */
const PANEL_END_PADDING_PX = Math.max(48, SCROLL_EDGE_PX);

// Section labels: "Linked N", the "N replies" divider and the red "New" line. The dividers are
// wrapped here, so this does not depend on the timeline components' markup. The Linked section's
// rows are kept whole too, so none sits half-hidden under the context row when the panel opens.
const PANEL_LABELS_SELECTOR =
  "[data-panel-section-label], [data-message-id='linked'] section > div";

/** While "Scroll to end" shows, replies fade out under it (as in T3) instead of running through it. */
const PANEL_PILL_FADE_PX = 40;

/** A 12px fade above the composer, inside the list's 48px end padding, so it never dims the last
 * line once you are at the end; 40px while the pill shows. The second layer keeps the scrollbar
 * lane (sized by theme.css) unmasked. */
const panelScrollMask = (fade: number) =>
  `linear-gradient(to bottom, var(--color-black) calc(100% - ${fade}px), transparent), linear-gradient(var(--color-black), var(--color-black))`;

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
  /** A message (root or reply) to scroll to and flash (?message=). */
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
  const [scrolled, setScrolled] = useState(false);
  // The context strip sits right under the header and draws the line itself.
  const [stripShown, setStripShown] = useState(false);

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
      search: (data?.root.channel === null ? taskSearch : threadSearch)(
        Number(rootId),
        Number(highlight ?? id),
      ),
      replace: true,
    });
  }, [misaddressed, rootId, highlight, id, navigate, data?.root.channel]);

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
        scrolled={scrolled && !stripShown}
        title={
          data?.root.task
            ? taskTitle(data.root)
            : data
              ? (data.root.title ?? (titleOf(data.root.text) || "Untitled thread"))
              : "Thread"
        }
        message={data?.root}
        rights={data?.rights}
        task={
          data?.root.task && !data.root.deleted
            ? { root: data.root, rights: data.rights }
            : undefined
        }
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
        <RowSkeleton
          className={cn(PANEL_INSET_CLASS, "pt-2")}
          count={3}
          label="Loading thread"
          variant="message"
        />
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
        <MessageScrollerProvider
          autoScroll
          defaultScrollPosition="start"
          scrollEdgeThreshold={PANEL_END_PADDING_PX}
          scrollPreviousItemPeek={0}
          key={data.root.id}
        >
          <ThreadBody
            board={board}
            focusHeading={() => heading.current?.focus({ preventScroll: true })}
            highlight={highlight}
            me={me}
            onClose={onClose}
            onScrolledChange={setScrolled}
            onStripChange={setStripShown}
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
  onScrolledChange,
  onStripChange,
}: {
  board: string;
  thread: ThreadData;
  me: Me;
  highlight: string | undefined;
  focusHeading: () => void;
  onClose: () => void;
  onScrolledChange: (scrolled: boolean) => void;
  onStripChange: (shown: boolean) => void;
}) {
  const zone = useTimeZone();
  const active = useDocumentActive();
  const navigate = useNavigate();
  const names = useActorNames();
  const { scrollToEnd, scrollToMessage, scrollToStart } = useMessageScroller();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const visibility = useMessageScrollerVisibility();
  // True while the newest reply is below the fold, which is exactly when the pill shows.
  const { end: belowFold } = useMessageScrollerScrollable();
  const scrollMask = panelScrollMask(belowFold ? PANEL_PILL_FADE_PX : PANEL_BOTTOM_FADE_PX);
  const markThreadRead = useMarkThreadRead();
  const root = thread.root;
  const openingKey = root.task && !root.deleted ? "task" : "root";
  const [openingHidden, setOpeningHidden] = useState(false);
  const [linkedLabelVisible, setLinkedLabelVisible] = useState(false);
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
    // Task details and root actions share one scroller item.
    map.set("task", root);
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

  // Sets the opening position once, so later replies never pull the view.
  const [anchorArmed, setAnchorArmed] = useState(true);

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

  // A linked message: scroll to it, flash it, then drop ?message so a reload does not repeat it.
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
  const nudgeFrame = useRef(0);
  const nudgeLabels = useStableCallback(() => {
    const port = viewport.current;
    const list = content.current;
    const parent = list?.querySelector<HTMLElement>(`[data-message-id="${openingKey}"]`);
    if (!port || !list || !parent) return;
    const offset = (node: HTMLElement) =>
      node.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop;
    const latest = lastKey
      ? Array.from(list.children).find(
          (node): node is HTMLElement =>
            node instanceof HTMLElement && node.dataset.messageId === lastKey,
        )
      : parent;
    port.scrollTop = labelNudgeTop({
      scrollTop: port.scrollTop,
      maxScroll: Math.max(0, port.scrollHeight - port.clientHeight),
      height: port.clientHeight,
      openingBottom: offset(parent) + parent.offsetHeight,
      latestBottom: latest ? offset(latest) + latest.offsetHeight : 0,
      bottomInset: PANEL_BOTTOM_FADE_PX,
      edgeThreshold: PANEL_END_PADDING_PX,
      labels: Array.from(list.querySelectorAll<HTMLElement>(PANEL_LABELS_SELECTOR)).map((node) => ({
        top: offset(node),
        bottom: offset(node) + node.offsetHeight,
        // Link rows sit flush under the edge; section labels keep a little room above them.
        ...(node.dataset.panelSectionLabel === undefined ? { gap: 0 } : {}),
      })),
    });
  });
  useEffect(() => () => cancelAnimationFrame(nudgeFrame.current), []);
  const positionThread = useStableCallback((anchorKey: string | null, linked: boolean) => {
    const port = viewport.current;
    const list = content.current;
    if (!port || !list) return;
    const items = Array.from(list.children).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    );
    const parentKey = openingKey;
    const parent = items.find((node) => node.dataset.messageId === parentKey);
    const key = anchorKey === "root" ? parentKey : anchorKey;
    const anchor = items.find((node) => node.dataset.messageId === key);
    const latest = items.find((node) => node.dataset.messageId === lastKey) ?? parent;
    if (!parent) {
      scrollToEnd();
      return;
    }
    const offset = (node: HTMLElement) =>
      node.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop;
    const author = parent.querySelector<HTMLElement>(
      "[data-timeline-row] > div:nth-child(2) > div:first-child",
    );
    const parentEnd =
      root.task && !root.deleted
        ? offset(parent) + parent.offsetHeight
        : author
          ? offset(author) + author.offsetHeight
          : offset(parent) + 28;
    const maxScroll = Math.max(0, port.scrollHeight - port.clientHeight);
    const top = openingScrollTop({
      parentTop: offset(parent),
      parentEnd,
      openingBottom: offset(parent) + parent.offsetHeight,
      anchorTop: anchor ? offset(anchor) : null,
      anchorBottom: anchor ? offset(anchor) + anchor.offsetHeight : null,
      latestBottom: latest ? offset(latest) + latest.offsetHeight : 0,
      bottomInset: PANEL_BOTTOM_FADE_PX,
      height: port.clientHeight,
      maxScroll,
      linked,
      task: Boolean(root.task && !root.deleted),
    });
    if (top === maxScroll) scrollToEnd();
    else {
      const target = anchor ?? parent;
      // The scroller subtracts the list's top padding from an align-start jump.
      const padding = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
      scrollToMessage(target.dataset.messageId!, {
        align: "start",
        scrollMargin: offset(target) - top - padding,
      });
    }
    // The scroller applies its jump on a frame. Measure after that settles, including any
    // content-visibility layout, so only a genuinely sliced label changes the opening offset.
    cancelAnimationFrame(nudgeFrame.current);
    nudgeFrame.current = requestAnimationFrame(() => {
      nudgeFrame.current = requestAnimationFrame(nudgeLabels);
    });
  });
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    // A fresh ?message after clearing it is a new jump, even to the same message.
    if (highlight === undefined) {
      scrolledFor.current = null;
      return;
    }
    if (anchorArmed || targetKey === null) return;
    if (scrolledFor.current !== targetKey) {
      scrolledFor.current = targetKey;
      positionThread(targetKey, true);
    }
    void navigate({ to: ".", search: (prev) => ({ ...prev, message: undefined }), replace: true });
  }, [anchorArmed, highlight, targetKey, positionThread, navigate]);
  useEffect(() => {
    if (flashKey === null) return;
    const timer = window.setTimeout(() => setFlashKey(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashKey]);
  const anchorKey = targetKey ?? rows.find((row) => row.unread)?.key ?? null;
  useEffect(() => {
    if (!anchorArmed) return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        positionThread(anchorKey, targetKey !== null);
        if (targetKey !== null) scrolledFor.current = targetKey;
        setAnchorArmed(false);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [anchorArmed, anchorKey, targetKey, positionThread]);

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

  // The header's scroll border belongs to this thread's list; the next thread starts without it.
  useEffect(() => () => onScrolledChange(false), [onScrolledChange]);
  useEffect(() => onStripChange(openingHidden), [openingHidden, onStripChange]);
  useEffect(() => () => onStripChange(false), [onStripChange]);

  // Observe the whole opening item, rather than the author line: a long post is still context.
  // The strip overlays the viewport, so appearing never changes the scroller's geometry.
  useEffect(() => {
    const port = viewport.current;
    const opening = content.current?.querySelector<HTMLElement>(
      `[data-message-id="${openingKey}"]`,
    );
    if (!port || !opening) return;
    // A sliver of the opening post that would sit under the strip counts as hidden, so the strip
    // covers it instead of leaving half a row at the top edge.
    const update = () => {
      setOpeningHidden(
        opening.getBoundingClientRect().bottom <=
          port.getBoundingClientRect().top + CONTEXT_STRIP_PX,
      );
    };
    const observer = new IntersectionObserver(update, {
      root: port,
      rootMargin: `-${CONTEXT_STRIP_PX}px 0px 0px 0px`,
    });
    observer.observe(opening);
    update();
    return () => observer.disconnect();
  }, [openingKey]);

  useEffect(() => {
    if (thread.links.length === 0) return;
    const port = viewport.current;
    const label = content.current?.querySelector<HTMLElement>(
      '[data-panel-section-label="linked"]',
    );
    if (!port || !label) return;
    const update = () => {
      setLinkedLabelVisible(
        sectionVisibleBelowStrip(label.getBoundingClientRect(), port.getBoundingClientRect()),
      );
    };
    const observer = new IntersectionObserver(update, {
      root: port,
      rootMargin: `-${CONTEXT_STRIP_PX}px 0px 0px 0px`,
      threshold: 0,
    });
    observer.observe(label);
    port.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      port.removeEventListener("scroll", update);
    };
  }, [thread.links.length]);

  const jumpToLinked = () => {
    const port = viewport.current;
    const list = content.current;
    const label = list?.querySelector<HTMLElement>('[data-panel-section-label="linked"]');
    const item = label?.closest<HTMLElement>("[data-message-id]");
    if (!port || !list || !label || !item) return;
    const padding = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
    scrollToMessage("linked", {
      align: "start",
      scrollMargin:
        CONTEXT_STRIP_PX +
        LABEL_GAP_PX -
        padding -
        (label.getBoundingClientRect().top - item.getBoundingClientRect().top),
    });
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
          <MessageScrollerViewport
            // The shared viewport mask fades 24px under the header, which left a ghost row there.
            // Panels have no top fade (the header's border marks the scroll) and a 12px bottom fade.
            style={{
              scrollPaddingBottom: PANEL_END_PADDING_PX,
              scrollbarGutter: "stable",
              maskImage: scrollMask,
              WebkitMaskImage: scrollMask,
            }}
            onScroll={(event) => onScrolledChange(event.currentTarget.scrollTop > 0)}
            preserveScrollOnPrepend={false}
            ref={viewport}
          >
            <MessageScrollerContent
              aria-label="Thread messages"
              className={cn(
                "justify-start gap-0 pt-3 after:hidden",
                anchorArmed && "[&>[data-slot=message-scroller-item]]:[content-visibility:visible]",
              )}
              data-timeline-rows=""
              ref={content}
              role="feed"
              // Keep the final line clear of both the pill and the bottom mask.
              style={{ paddingBottom: PANEL_END_PADDING_PX }}
            >
              {root.task && !root.deleted ? (
                <MessageScrollerItem
                  className={cn(
                    "min-w-0",
                    flashKey === "root" && "animate-message-flash rounded-lg",
                  )}
                  messageId="task"
                >
                  <TaskDetails
                    embedded
                    board={board}
                    rights={rights}
                    root={root}
                    task={root.task}
                  />
                  <div className={cn(PANEL_INSET_CLASS)}>
                    <MessageRow hideBody message={root} tabStop={lastKey === undefined} />
                  </div>
                </MessageScrollerItem>
              ) : (
                <MessageScrollerItem className={ROW_ITEM} messageId="root">
                  <MessageRow
                    collapsible
                    flash={flashKey === "root"}
                    message={root}
                    tabStop={lastKey === undefined}
                  />
                </MessageScrollerItem>
              )}
              <MessageScrollerItem
                className={cn(
                  "min-w-0",
                  PANEL_INSET_CLASS,
                  root.task && !root.deleted ? "pt-2" : "pt-3",
                )}
                messageId="linked"
              >
                <LinkedSection
                  board={board}
                  root={root.id}
                  links={thread.links}
                  canLink={rights.post && !root.deleted}
                  createTask={
                    root.task
                      ? undefined
                      : { title: root.title ?? (titleOf(root.text) || "Untitled thread") }
                  }
                  channel={root.channel}
                />
              </MessageScrollerItem>
              {count > 0 ? (
                <MessageScrollerItem
                  className={cn("min-w-0", PANEL_INSET_CLASS)}
                  messageId="replies-divider"
                >
                  <div className="scroll-mt-11" data-panel-section-label="replies">
                    <TimelineDivider label={countLabel} />
                  </div>
                  {thread.truncated ? (
                    <p className="pb-1 text-center text-2xs text-muted-foreground">
                      Showing the latest {THREAD_REPLY_LIMIT.toLocaleString("en-US")} replies.
                    </p>
                  ) : null}
                </MessageScrollerItem>
              ) : null}
              {rows.map((row, index) => (
                <MessageScrollerItem
                  className={cn(
                    ROW_ITEM,
                    row.grouped
                      ? row.unread || index === 0 || rows[index - 1]?.grouped
                        ? "pt-1"
                        : "pt-0.5"
                      : !row.unread && index > 0 && "pt-3",
                  )}
                  key={row.key}
                  messageId={row.key}
                >
                  {row.unread ? (
                    <div className="scroll-mt-11" data-panel-section-label="new">
                      <UnreadDivider />
                    </div>
                  ) : null}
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
                  className={cn("min-w-0 pt-2", PANEL_INSET_CLASS)}
                  key={send.key}
                  messageId={`failed:${send.key}`}
                >
                  <FailedRow actor={me.actor} send={send} />
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <PanelScrollPill newCount={unseenCount} />
        </MessageScroller>
        {openingHidden ? (
          <ContextStrip
            opening={
              root.task
                ? {
                    kind: "task",
                    title: taskTitle(root),
                    state: root.task.state,
                  }
                : {
                    kind: "thread",
                    actor: root.author.actor,
                    author: authorDisplay(root.author.actor, names).name,
                    preview: titleOf(root.text),
                  }
            }
            linkCount={thread.links.length}
            showLinked={thread.links.length > 0 && !linkedLabelVisible}
            onOpening={() => {
              scrollToStart();
              focusHeading();
            }}
            onLinked={jumpToLinked}
          />
        ) : null}
      </div>
      {/* Clears the home indicator when the panel is a full-height sheet on phones. */}
      {/* Reserve the same scrollbar lane as the viewport, including when this box cannot scroll. */}
      <div
        className={cn(
          "scrollbar-thin shrink-0 overflow-y-auto pb-[max(--spacing(3),env(safe-area-inset-bottom))]",
          PANEL_INSET_CLASS,
        )}
        style={{ scrollbarGutter: "stable", paddingTop: COMPOSER_GAP_PX }}
      >
        <Composer
          autoFocus
          // Esc in an empty reply box closes the thread, as the close button's tooltip says.
          onEscape={({ empty }) => {
            if (!empty) return false;
            onClose();
            return true;
          }}
          placeholder={root.task ? "Comment on task…" : "Reply in thread…"}
          target={{ board, root: root.id }}
        />
      </div>
    </TimelineActionsProvider>
  );
}
