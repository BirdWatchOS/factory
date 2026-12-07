// A channel's timeline: its threads' first messages, oldest at the top and the newest at the
// bottom, like Slack. Rows sit on the composer when there are few of them. It opens at the "New"
// divider when there is something new, otherwise at the end; loads older pages as you scroll up
// without jumping; follows new messages while you are at the end; and marks the channel read as
// rows come on screen. The composer floats over its bottom edge; a public members-only channel
// you are not in shows a Join bar there instead.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (timeline column with the composer
// overlaid) and apps/web/src/components/chat/MessagesTimeline.tsx (scroller rows).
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
import { announce } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { observeResize } from "@birdwatch/factory-ui/src/vendor/t3code/lib/observeResize";
import { useDebouncer } from "@tanstack/react-pacer";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { RowSkeleton } from "~/components/row-skeleton";
import { type ChannelMessage, isPendingId } from "~/data/optimistic";
import { type ChannelInfo, type Me, q, type SidebarChannel, useMe } from "~/data/queries";
import { subscribeExplicitChannelRead, useMarkChannelRead } from "~/data/read-state";
import { JoinChannelBar } from "~/features/channels/join-bar";
import { Composer, useFailedSends } from "~/features/chat/composer";
import { FailedRow } from "~/features/chat/message/failed-row";
import { authorDisplay, MessageRow } from "~/features/chat/message/message-row";
import { TimelineActionsProvider } from "~/features/chat/message/timeline-actions";
import { useActorNames } from "~/features/chat/queries";
import { useDocumentActive } from "~/features/chat/use-document-active";
import { titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";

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
  type TimelineRow,
} from "./timeline-model";
import { UnreadDivider } from "./unread-divider";
import { MAX_AUTO_LOAD, useChannelPages } from "./use-channel-pages";

/** The column every row, divider and the composer line up in. */
export const TIMELINE_LANE = "mx-auto w-full min-w-0 max-w-(--chat-content-max-width)";

/**
 * The side gutter outside the lane. It follows the channel column's own width (the page root is
 * the container), not the window's, so a narrow column next to an open thread keeps a small
 * gutter. Same sizes and threshold as the composer lane, so rows and the composer line up.
 */
export const TIMELINE_GUTTER = "px-3 @min-[40rem]:px-12";

/** How far above the top the next older page starts loading. */
const LOAD_OLDER_MARGIN = "800px 0px 0px 0px";

/** How long a linked message (?message=) stays highlighted. */
const FLASH_MS = 2600;

export function ChannelTimeline({
  board,
  channel,
  info,
}: {
  board: string;
  channel: string;
  info: NonNullable<ChannelInfo>;
}) {
  const me = useMe();
  const { data: sidebarRow } = useSuspenseQuery({
    ...q.sidebar(board),
    select: (sidebar) => sidebar.channels.find((row) => row.path === channel) ?? null,
  });
  // The read mark when the channel opened. Marking read while you look does not move the
  // "New" divider; it stays where it was until you leave the channel or mark it read.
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
        sidebarRow={sidebarRow}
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
  sidebarRow,
}: {
  board: string;
  channel: string;
  info: NonNullable<ChannelInfo>;
  me: Me;
  openedAfter: number | null;
  sidebarRow: SidebarChannel | null;
}) {
  const zone = useTimeZone();
  const active = useDocumentActive();
  const navigate = useNavigate();
  const { scrollToEnd, scrollToMessage } = useMessageScroller();
  const scrollable = useMessageScrollerScrollable();
  const visibility = useMessageScrollerVisibility();
  const markChannelRead = useMarkChannelRead();
  const pages = useChannelPages({ board, channel, newAfter: openedAfter });

  // The "New" divider: frozen at a mark (rows above it are new), or live (null: no divider,
  // and the channel reads as you look). It freezes when you scroll up or leave the tab, so what
  // arrives meanwhile shows under "New"; it goes live again at the end once nothing is new, and
  // when you mark the channel read (Esc, or "Mark as read" in the title menu).
  const [frozenAt, setFrozenAt] = useState<number | null>(openedAfter);
  // "Mark unread from here" holds the mark back until you leave the channel.
  const [holdRead, setHoldRead] = useState(false);
  // Anchors the first view on the divider, then lets go so later rows never pull the view.
  const [anchorArmed, setAnchorArmed] = useState(true);
  const settled = pages.ready && !anchorArmed;

  // Everything below is computed once per change of rows or of the divider, so a scroll step
  // (which only changes what is on screen) costs the visible rows, not the whole channel.
  const rows = useMemo(
    () => buildTimeline(pages.messages, { timeZone: zone, newAfter: frozenAt, me: me.actor }),
    [pages.messages, zone, frozenAt, me.actor],
  );
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row.message])), [rows]);
  const byId = useMemo(() => new Map(rows.map((row) => [row.message.id, row])), [rows]);
  const newMessages = useMemo(
    () => rows.filter((row) => isNewFor(row.message, frozenAt, me.actor)).map((row) => row.message),
    [rows, frozenAt, me.actor],
  );
  const newest = useMemo(() => newestNumber(pages.messages), [pages.messages]);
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
  } else if (settled && frozenAt !== null && !hasNew && active && atEnd && !holdRead) {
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
  const { maybeExecute: markSoon, cancel: cancelMark } = useDebouncer(
    (through: number) => markChannelRead({ board, channel, through }),
    { wait: 1000, onUnmount: (debouncer) => debouncer.flush() },
  );
  useEffect(() => {
    if (settled && active && !holdRead && highestSeen !== null) markSoon(highestSeen);
  }, [settled, active, holdRead, highestSeen, markSoon]);

  // Marking the channel read on purpose (Esc here or in the shell, the title menu) clears the
  // "New" divider and lets the channel read as you look again.
  useEffect(
    () =>
      subscribeExplicitChannelRead((markedBoard, markedChannel) => {
        if (markedBoard !== board || markedChannel !== channel) return;
        setFrozenAt(null);
        setHoldRead(false);
      }),
    [board, channel],
  );

  // Esc in the composer: mark everything read. It handles the key only when there was
  // something to clear, so Esc keeps its other meanings otherwise.
  const lastRoot = sidebarRow?.lastRootN ?? null;
  const unreadHere = sidebarRow?.unread === true && lastRoot !== null;
  const onEscape = () => {
    if (!unreadHere && !hasNew) return false;
    cancelMark();
    if (lastRoot !== null) markChannelRead({ board, channel, through: lastRoot, explicit: true });
    setFrozenAt(null);
    setHoldRead(false);
    return true;
  };

  // Screen readers hear messages from others as they arrive.
  const announcedThrough = useRef<number | null>(null);
  const names = useActorNames();
  useEffect(() => {
    if (!settled) return;
    const seen = announcedThrough.current;
    announcedThrough.current = newest;
    if (seen === null || newest === null || newest <= seen) return;
    const fresh = pages.messages.filter((message) => {
      const n = messageNumber(message);
      return n !== null && n > seen && message.author.actor !== me.actor;
    });
    const only = fresh.length === 1 ? fresh[0] : undefined;
    if (only) {
      const author = authorDisplay(only.author.actor, names);
      announce(`${author.name}: ${titleOf(only.text).slice(0, 140)}`, "channel-timeline");
    } else if (fresh.length > 1) {
      announce(`${fresh.length} new messages in # ${channel}`, "channel-timeline");
    }
  }, [settled, newest, pages.messages, me.actor, names, channel]);

  // A linked message (?message=n, without a thread): scroll to it and flash it once.
  const search = useSearch({ from: "/_authed/board/$board" });
  const wanted =
    search.thread === undefined && search.message !== undefined ? String(search.message) : null;
  const wantedRow = wanted === null ? undefined : byId.get(wanted);
  const [linked, setLinked] = useState<{ id: string; key: string } | null>(null);
  if (settled && wantedRow && linked?.id !== wantedRow.message.id) {
    setLinked({ id: wantedRow.message.id, key: wantedRow.key });
  }
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!linked || scrolledFor.current === linked.id) return;
    scrolledFor.current = linked.id;
    scrollToMessage(linked.key, { align: "center" });
    void navigate({ to: ".", search: (prev) => ({ ...prev, message: undefined }), replace: true });
  }, [linked, scrollToMessage, navigate]);
  useEffect(() => {
    if (!linked) return;
    const timer = window.setTimeout(() => setLinked(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [linked]);
  // Not loaded yet: load older pages up to a limit, then open it as a thread instead.
  const { loadOlder } = pages;
  const missing = settled && wanted !== null && !wantedRow;
  const canSearchOlder = !pages.exhausted && pages.loaded < MAX_AUTO_LOAD;
  useEffect(() => {
    if (!missing || wanted === null) return;
    if (canSearchOlder) loadOlder();
    else void navigate({ to: ".", search: threadSearch(wanted), replace: true });
  }, [missing, wanted, canSearchOlder, loadOlder, navigate]);

  // Older pages load when the top comes near.
  const [nearTop, setNearTop] = useState(false);
  const observeTop = useCallback((node: HTMLDivElement | null) => {
    if (!node || typeof IntersectionObserver === "undefined") return;
    const root = node.closest<HTMLElement>("[data-slot=message-scroller-viewport]");
    const observer = new IntersectionObserver(
      (entries) => setNearTop(entries.some((entry) => entry.isIntersecting)),
      { root, rootMargin: LOAD_OLDER_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const canLoadOlder = !pages.exhausted && !pages.loadingOlder;
  useEffect(() => {
    if (settled && nearTop && canLoadOlder) loadOlder();
  }, [settled, nearTop, canLoadOlder, loadOlder]);

  // The composer floats over the timeline; its height (which includes the space kept for the
  // home indicator on phones) pads the end and lifts the jump button.
  const composer = useRef<HTMLDivElement>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  useLayoutEffect(() => {
    const node = composer.current;
    if (!node) return;
    setComposerHeight(node.getBoundingClientRect().height);
    return observeResize(node, (entries) => {
      const entry = entries.at(-1);
      if (entry) setComposerHeight(entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height);
    });
  }, []);

  const markUnread = (message: { id: string }) => {
    const n = Number(message.id);
    if (!Number.isInteger(n)) return;
    cancelMark();
    markChannelRead({ board, channel, through: n, unread: true });
    setFrozenAt(n - 1);
    setHoldRead(true);
  };

  const failed = useFailedSends({ board, channel });
  const unseenCount =
    frozenAt === null ? 0 : countNew(newMessages, Math.max(frozenAt, seenThrough ?? 0), me.actor);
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

  // The owner's rule: a public members-only channel you are not in offers Join, not a composer.
  const { membership } = info;
  const mustJoin =
    membership.kind === "members" && membership.visibility === "public" && !membership.isMember;

  return (
    <TimelineActionsProvider
      board={board}
      channel={channel}
      kind="channel"
      me={me}
      onMarkUnread={markUnread}
      rights={info.rights}
    >
      <div className="@container relative flex min-h-0 flex-1 flex-col">
        {pages.ready ? (
          <MessageScroller>
            <MessageScrollerViewport className="scroll-fade-t" preserveScrollOnPrepend>
              <div aria-hidden="true" className="h-px" ref={observeTop} />
              {pages.loadingOlder ? (
                <div className={TIMELINE_GUTTER}>
                  <RowSkeleton
                    className={TIMELINE_LANE}
                    count={3}
                    label="Loading older messages"
                    variant="message"
                  />
                </div>
              ) : null}
              {/* justify-end: with few rows they sit on the composer, the intro right above. */}
              <MessageScrollerContent
                aria-label={`Messages in # ${channel}`}
                className={cn("justify-end gap-0 pt-3 sm:pt-4", TIMELINE_GUTTER)}
                data-timeline-rows=""
                role="feed"
                style={{ paddingBottom: composerHeight + 8 }}
              >
                {pages.exhausted ? (
                  <div className={TIMELINE_LANE}>
                    <ChannelIntro
                      channel={channel}
                      createdAt={info.createdAt}
                      createdBy={info.createdBy}
                      empty={rows.length === 0}
                      visibility={membership.visibility}
                    />
                  </div>
                ) : null}
                {rows.map((row) => (
                  <ChannelRowItem
                    anchor={anchorArmed && row.unread}
                    flash={linked?.key === row.key}
                    key={row.key}
                    row={row}
                    tabStop={row.key === lastKey}
                  />
                ))}
                {failed.map((send) => (
                  <MessageScrollerItem
                    className={cn(TIMELINE_LANE, "pt-2")}
                    key={send.key}
                    messageId={`failed:${send.key}`}
                  >
                    <FailedRow actor={me.actor} send={send} />
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <JumpToLatest bottom={composerHeight} newCount={unseenCount} />
          </MessageScroller>
        ) : (
          <div className={cn("min-h-0 flex-1 overflow-hidden", TIMELINE_GUTTER)}>
            <RowSkeleton
              className={cn(TIMELINE_LANE, "pt-4")}
              count={6}
              label="Loading messages"
              variant="message"
            />
          </div>
        )}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 pt-1.5 sm:pt-2"
          ref={composer}
        >
          <div className="chat-composer-lane">
            {/* Clears the home indicator on phones (the page uses viewport-fit=cover). */}
            <div className="pointer-events-auto mx-auto w-full max-w-(--chat-content-max-width) pb-[max(--spacing(3),env(safe-area-inset-bottom))]">
              {mustJoin ? (
                <JoinChannelBar board={board} path={channel} />
              ) : (
                // The composer shows the read-only bar itself when you can't post.
                <Composer
                  allowTask
                  onEscape={onEscape}
                  placeholder={`Message #${channel}`}
                  target={{ board, channel }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </TimelineActionsProvider>
  );
}

function ChannelRowItem({
  row,
  anchor,
  flash,
  tabStop,
}: {
  row: TimelineRow<ChannelMessage>;
  anchor: boolean;
  flash: boolean;
  tabStop: boolean;
}) {
  const starts = !row.grouped && row.day === null && !row.unread;
  return (
    <MessageScrollerItem
      className={cn(
        TIMELINE_LANE,
        "[contain-intrinsic-size:auto_3.5rem] has-[[data-engaged]]:[content-visibility:visible]",
        starts && "pt-2",
      )}
      messageId={row.key}
      scrollAnchor={anchor}
    >
      {row.day !== null ? <DayDivider at={row.message.createdAt} /> : null}
      {row.unread ? <UnreadDivider /> : null}
      <MessageRow
        flash={flash}
        grouped={row.grouped}
        message={row.message}
        tabStop={tabStop}
        thread={row.message.thread}
      />
    </MessageScrollerItem>
  );
}
