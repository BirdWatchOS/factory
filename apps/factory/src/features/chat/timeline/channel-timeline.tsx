// A channel's topic cards in posted order, oldest at the top. Replies keep each card in place.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx and
// apps/web/src/components/chat/MessagesTimeline.tsx (content lane and scroller rows).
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
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { announce } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { useDebouncer } from "@tanstack/react-pacer";
import { useSuspenseQuery } from "@tanstack/react-query";
import { validateBoardSearch } from "~/lib/board-search";
import { useNavigate, useSearch } from "~/lib/router";
import { PlusIcon } from "lucide-react";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { RowSkeleton } from "~/components/row-skeleton";
import { isPendingId, rowKey } from "~/data/optimistic";
import { type ChannelInfo, type Me, q, useMe } from "~/data/queries";
import { subscribeExplicitChannelRead, useMarkChannelRead } from "~/data/read-state";
import { authorDisplay } from "~/components/actor-name";
import { channelPostGate } from "~/features/channels/post-gate";
import { newThreadUploads } from "~/features/chat/new-thread-dialog";
import { useActorNames } from "~/features/chat/queries";
import { useDocumentActive } from "~/features/chat/use-document-active";
import { useFileDrop } from "~/features/files/drop-target";
import { useFilesEnabled } from "~/features/files/files-settings";
import { uploads } from "~/features/files/upload-store";
import { useListKeys } from "~/features/tasks/list-keys";
import { threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";

import { TopicCard } from "./topic-card";
import { topicTitle } from "./topic-card-model";

import { ChannelIntro } from "./channel-intro";
import { DayDivider } from "./day-divider";
import { JumpToLatest } from "./jump-to-latest";
import {
  buildTimeline,
  countNew,
  highestNumberIn,
  isNewFor,
  messageNumber,
  newAfterMark,
  newestNumber,
  showChannelIntro,
} from "./timeline-model";
import { UnreadDivider } from "./unread-divider";
import { useChannelPages } from "./use-channel-pages";

/** The column every card and divider line up in. */
export const TIMELINE_LANE = "mx-auto w-full min-w-0 max-w-(--chat-content-max-width)";

/**
 * The side gutter outside the lane. It follows the channel column's own width (the page root is
 * the container), not the window's, so a narrow column next to an open thread keeps a small
 * gutter. Header and cards share these sizes and this threshold.
 */
export const TIMELINE_GUTTER = "px-3 @min-[40rem]:px-6 @min-[52rem]:px-12";

/** How far above the top the next older page starts loading. */
const LOAD_OLDER_MARGIN = "800px 0px 0px 0px";

export function ChannelTimeline({
  board,
  channel,
  info,
  creating = false,
  setCreating,
  returnFocusRef,
}: {
  board: string;
  channel: string;
  info: NonNullable<ChannelInfo>;
  creating?: boolean;
  setCreating: (open: boolean) => void;
  /** Set to the end row's button when it opens the dialog, so closing returns focus there. */
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const me = useMe();
  const { data: sidebarRow } = useSuspenseQuery({
    ...q.sidebar(board),
    select: (sidebar) => sidebar.channels.find((row) => row.path === channel) ?? null,
  });
  // The read mark when the channel opened. Marking read while you look does not move the
  // "New" divider; it stays where it was until you leave the channel or mark it read. Without a
  // mark there is no divider and the channel opens at the end, like Slack.
  const [openedAfter] = useState<number | null>(() =>
    newAfterMark(sidebarRow?.readThroughN, sidebarRow?.lastRootN),
  );
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="last-anchor">
      <ChannelTimelineBody
        board={board}
        channel={channel}
        info={info}
        me={me}
        openedAfter={openedAfter}
        creating={creating}
        setCreating={setCreating}
        returnFocusRef={returnFocusRef}
      />
    </MessageScrollerProvider>
  );
}

function ChannelTimelineBody({
  board,
  channel,
  info,
  me,
  openedAfter,
  creating,
  setCreating,
  returnFocusRef,
}: {
  board: string;
  channel: string;
  info: NonNullable<ChannelInfo>;
  me: Me;
  openedAfter: number | null;
  creating: boolean;
  setCreating: (open: boolean) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const zone = useTimeZone();
  const active = useDocumentActive();
  const navigate = useNavigate();
  const { scrollToEnd } = useMessageScroller();
  const scrollable = useMessageScrollerScrollable();
  const visibility = useMessageScrollerVisibility();
  const markChannelRead = useMarkChannelRead();
  const pages = useChannelPages({ board, channel, newAfter: openedAfter });

  // The "New" divider: frozen at a mark (rows numbered above it are new), or live (null: no divider,
  // and the channel reads as you look). It freezes when you scroll up or leave the tab, so what
  // arrives meanwhile shows under "New"; it goes live again at the end once nothing is new, and
  // when you mark the channel read (Esc, or "Mark as read" in the title menu).
  const [frozenAt, setFrozenAt] = useState<number | null>(openedAfter);
  // Anchors the first view on the divider, then lets go so later rows never pull the view.
  const [anchorArmed, setAnchorArmed] = useState(true);
  const settled = pages.ready && !anchorArmed;

  // Everything below is computed once per change of rows or of the divider, so a scroll step
  // (which only changes what is on screen) costs the visible rows, not the whole channel.
  const messages = useMemo(() => pages.threads.map((t) => t.root), [pages.threads]);
  const threadsByKey = useMemo(
    () => new Map(pages.threads.map((t) => [rowKey(t.root), t])),
    [pages.threads],
  );
  const rows = useMemo(
    () => buildTimeline(messages, { timeZone: zone, newAfter: frozenAt, me: me.actor }),
    [messages, zone, frozenAt, me.actor],
  );
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row.message])), [rows]);
  const newMessages = useMemo(
    () => rows.filter((row) => isNewFor(row.message, frozenAt, me.actor)).map((row) => row.message),
    [rows, frozenAt, me.actor],
  );
  const newest = useMemo(() => newestNumber(messages), [messages]);
  const atEnd = !scrollable.end;
  const highestSeen = highestNumberIn(visibility.visibleMessageIds, byKey);
  const hasNew = newMessages.length > 0;

  // The highest row this view has shown, so scrolling back up does not count rows you already
  // saw as new again.
  const [seenThrough, setSeenThrough] = useState<number | null>(null);
  if (highestSeen !== null && (seenThrough === null || highestSeen > seenThrough)) {
    setSeenThrough(highestSeen);
  }

  if (settled && frozenAt === null && newest !== null && (!active || !atEnd)) {
    setFrozenAt(newest);
  } else if (settled && frozenAt !== null && !hasNew && active && atEnd) {
    setFrozenAt(null);
  }

  useEffect(() => {
    if (!pages.ready || !anchorArmed) return;
    // Two frames: the scroller applies its first position when the rows mount.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAnchorArmed(false));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [pages.ready, anchorArmed]);

  // Read marks follow what is on screen, a second after it settles.
  // Leaving the channel sends the last one at once.
  const { maybeExecute: markSoon } = useDebouncer(
    (through: number) => markChannelRead({ board, channel, through }),
    { wait: 1000, onUnmount: (debouncer) => debouncer.flush() },
  );
  useEffect(() => {
    if (settled && active && highestSeen !== null) markSoon(highestSeen);
  }, [settled, active, highestSeen, markSoon]);

  // Marking the channel read on purpose (Esc in the shell, or the title menu) clears the
  // "New" divider and lets the channel read as you look again.
  useEffect(
    () =>
      subscribeExplicitChannelRead((markedBoard, markedChannel) => {
        if (markedBoard !== board || markedChannel !== channel) return;
        setFrozenAt(null);
      }),
    [board, channel],
  );

  // Announce only newly arrived roots; reply updates do not move this watermark.
  const announcedThrough = useRef<number | null>(null);
  const names = useActorNames();
  useEffect(() => {
    if (!settled) return;
    const previous = announcedThrough.current;
    announcedThrough.current = newest;
    if (previous === null || newest === null || newest <= previous) return;
    for (const thread of pages.threads) {
      if (
        thread.root.deleted ||
        (messageNumber(thread.root) ?? 0) <= previous ||
        thread.root.author.actor === me.actor
      )
        continue;
      const author = authorDisplay(thread.root.author.actor, names);
      announce(`New thread by ${author.name}: ${topicTitle(thread)}`, `timeline-${thread.root.id}`);
    }
  }, [settled, newest, pages.threads, me.actor, names]);

  const search = useSearch(validateBoardSearch);
  // The card whose thread is open in the panel.
  const selected = search.thread === undefined ? null : String(search.thread);
  useEffect(() => {
    if (search.thread === undefined && search.task === undefined && search.message !== undefined)
      void navigate({ to: ".", search: threadSearch(search.message), replace: true });
  }, [search.thread, search.task, search.message, navigate]);
  const { loadOlder } = pages;
  const containerRef = useRef<HTMLDivElement>(null);
  useListKeys(containerRef, "[data-topic-card]", { enabled: !creating });

  // Older pages load when the top comes near.
  const [nearTop, setNearTop] = useState(false);
  const observeTop = useCallback((node: HTMLDivElement | null) => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const root = node.closest<HTMLElement>("[data-slot=message-scroller-viewport]");
    const observer = new IntersectionObserver(
      // One callback can carry an old entry and a newer one for the sentinel: the newest wins.
      (entries) => setNearTop(entries.at(-1)?.isIntersecting ?? false),
      { root, rootMargin: LOAD_OLDER_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const canLoadOlder = !pages.exhausted && !pages.loadingOlder;
  useEffect(() => {
    if (settled && nearTop && canLoadOlder) loadOlder();
  }, [settled, nearTop, canLoadOlder, loadOlder]);

  const { membership } = info;
  const { canPost } = channelPostGate(info);
  const showIntro = showChannelIntro(pages.exhausted, rows.length);
  // Files dropped on the timeline start a thread: the New thread dialog opens with them.
  const filesEnabled = useFilesEnabled();
  const drop = useFileDrop({
    label: "Drop files to start a thread",
    enabled: filesEnabled && canPost,
    onFiles: (picked) => {
      uploads.attach(newThreadUploads(board, channel), board, picked);
      setCreating(true);
    },
  });

  const unseenCount =
    frozenAt === null ? 0 : countNew(newMessages, Math.max(frozenAt, seenThrough ?? 0), me.actor);
  // Your own send scrolls to the end, even when you had scrolled up.
  const lastRow = rows.at(-1);
  const ownPendingKey =
    lastRow && isPendingId(lastRow.message.id) && lastRow.message.author.actor === me.actor
      ? lastRow.key
      : null;
  useEffect(() => {
    if (ownPendingKey !== null) scrollToEnd({ behavior: "smooth" });
  }, [ownPendingKey, scrollToEnd]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col" ref={containerRef} {...drop.dropProps}>
      {drop.overlay}
      {pages.ready ? (
        <MessageScroller>
          <MessageScrollerViewport
            aria-label={`#${channel}`}
            className="scroll-fade-t"
            preserveScrollOnPrepend
          >
            <div aria-hidden="true" className="h-px" ref={observeTop} />
            <MessageScrollerContent
              aria-label={`Threads in #${channel}`}
              className={cn("gap-0 pt-2 pb-6", TIMELINE_GUTTER)}
              data-timeline-rows=""
              role="feed"
            >
              {/* A feed holds only articles (axe's aria-required-children): the intro and the
                  New thread button sit in articles of their own. */}
              {showIntro ? (
                <div aria-label={`About #${channel}`} className={TIMELINE_LANE} role="article">
                  <ChannelIntro
                    channel={channel}
                    createdAt={info.createdAt}
                    createdBy={info.createdBy}
                    visibility={membership.visibility}
                  />
                </div>
              ) : null}
              {rows.map((row, index) => (
                <MessageScrollerItem
                  key={row.key}
                  className="w-[calc(100%+8px)] min-w-0 max-w-[calc(var(--chat-content-max-width)+8px)] self-center px-1 py-1"
                  messageId={row.key}
                  scrollAnchor={anchorArmed && row.unread}
                >
                  {row.day !== null ? (
                    <DayDivider
                      at={row.message.createdAt}
                      className={index === 0 ? "-mt-3 -mb-1.5" : undefined}
                    />
                  ) : null}
                  {row.unread ? <UnreadDivider /> : null}
                  <TopicCard
                    me={me.actor}
                    selected={selected === row.message.id}
                    thread={threadsByKey.get(row.key)!}
                  />
                </MessageScrollerItem>
              ))}
              {canPost && !showIntro ? (
                // A plain div stays outside the scroller's message visibility/read registry and
                // the keyboard list, which walks only data-topic-card links.
                <div
                  aria-label="New thread"
                  className={cn(TIMELINE_LANE, "px-1 pt-2")}
                  role="article"
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(event) => {
                      if (returnFocusRef) returnFocusRef.current = event.currentTarget;
                      setCreating(true);
                    }}
                  >
                    <PlusIcon aria-hidden="true" />
                    New thread in #{channel}
                    <Kbd>C</Kbd>
                  </Button>
                </div>
              ) : null}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <JumpToLatest bottom={12} newCount={unseenCount} unit="thread" />
        </MessageScroller>
      ) : (
        <div className={cn("min-h-0 flex-1 overflow-hidden", TIMELINE_GUTTER)}>
          <RowSkeleton
            className={cn(TIMELINE_LANE, "pt-[35px]")}
            count={6}
            label="Loading threads"
          />
        </div>
      )}
    </div>
  );
}
