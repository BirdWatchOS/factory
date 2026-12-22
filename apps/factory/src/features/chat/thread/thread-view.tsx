// One thread in the right panel: task details with root actions, or the root message,
// then "N replies", the replies grouped like the channel, and the reply composer.
// Opens with the parent and unread reply together when they fit, a linked message, or the end.
// A long thread loads 200 replies at a time (use-thread-pages.ts): the opening post, Linked and
// "N replies" show once the first page is loaded, and pages load both ways as you scroll toward an
// edge, one per approach; an approach made while another page loads gets its page once that one
// lands, and a page that fails shows a Try again row. Once you settle, three pages stay rendered,
// or four while the screen sits across two of them.
// It follows new replies and marks the thread read up to the replies you have actually seen.
// A task's chat also shows its history (status, assignee and priority changes) as quiet rows
// between the replies, in time order (features/tasks/task-history.ts).
// In direct mode it is a direct message conversation's page (features/direct, D152): a flat chat
// with no visible root, Linked section, "N replies" divider or context strip, and Escape does not
// close it.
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
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { announce } from "@birdwatch/factory-ui/src/vendor/t3code/lib/announce";
import { useDebouncer } from "@tanstack/react-pacer";
import { useNavigate } from "~/lib/router";
import { MessageSquareOffIcon } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { isPendingId, type ThreadData } from "~/data/optimistic";
import { type Me, useMe } from "~/data/queries";
import { useMarkThreadRead } from "~/data/read-state";
import { Composer, ReadOnlyComposer, useFailedSends } from "~/features/chat/composer";
import { draftKeyFor } from "~/features/chat/composer/drafts-store";
import type { MentionScope } from "~/features/chat/composer/suggestion-menu";
import { putBackWaitingSend } from "~/features/chat/composer/waiting-sender";
import { useFileDrop } from "~/features/files/drop-target";
import { useFilesEnabled } from "~/features/files/files-settings";
import { uploads } from "~/features/files/upload-store";
import { WaitingRow } from "~/features/files/waiting-row";
import { useWaitingSends } from "~/features/files/waiting-sends";
import { TimelineDivider } from "~/features/chat/timeline/day-divider";
import { FailedRow } from "~/features/chat/message/failed-row";
import { MessageRow } from "~/features/chat/message/message-row";
import { authorDisplay, namesLoading } from "~/components/actor-name";
import { TimelineActionsProvider } from "~/features/chat/message/timeline-actions";
import { useActorNames } from "~/features/chat/queries";
import { SCROLL_EDGE_PX } from "~/features/chat/timeline/jump-to-latest";
import {
  buildTimeline,
  countNew,
  highestNumberIn,
  isNewFor,
  messageNumber,
  newestNumber,
  type TimelineMessage,
} from "~/features/chat/timeline/timeline-model";
import { UnreadDivider } from "~/features/chat/timeline/unread-divider";
import { useDocumentActive } from "~/features/chat/use-document-active";
import { pickedThread } from "~/features/links/link-model";
import { LinkedSection } from "~/features/links/linked-section";
import { useLinkShortcut } from "~/features/links/link-shortcut";
import { useRememberOpened } from "~/features/links/recent-roots";
import { RunCard } from "~/features/tasks/agent-run/run-card";
import { RunReplyNote } from "~/features/tasks/agent-run/reply-note";
import { TaskDetails } from "~/features/tasks/task-details";
import { mergeTaskHistory } from "~/features/tasks/task-history";
import { TaskHistoryRow } from "~/features/tasks/task-history-row";
import { TASK_PANEL_KEYS, taskTargetKey } from "~/features/tasks/task-keys";
import { taskTitle } from "~/features/tasks/task-title";
import { type MessageView, titleOf } from "~/lib/board";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";
import { PANEL_INSET_CLASS } from "~/shell/panel-width";

import { openingScrollTop, openingScrollTopWithoutParent } from "./opening-scroll";
import { ContextStrip } from "./context-strip";
import { KeepOnPrepend, type ListHead } from "./keep-on-prepend";
import {
  CONTEXT_STRIP_PX,
  LABEL_GAP_PX,
  labelNudgeTop,
  sectionVisibleBelowStrip,
} from "./label-nudge";
import { ThreadHeader } from "./thread-header";
import {
  type EdgeWatch,
  rebaseEdges,
  reopenEdge,
  type ScrollSample,
  watchEdges,
} from "./thread-pages-model";
import { PanelScrollPill } from "./panel-scroll-pill";
import { gateScrollerSync } from "./scroll-gate";
import { UnreadAboveBar } from "./unread-above-bar";
import { type ThreadPages, useThreadPages } from "./use-thread-pages";

/** How long a linked message (?message=) stays highlighted: animate-message-flash's 4s. */
const FLASH_MS = 4100;

// A row showing its hover toolbar marks its item (data-row-tools, message-row.tsx), so the item
// paints past its box and the toolbar above the row is not clipped.
const ROW_ITEM = cn(
  "min-w-0 [contain-intrinsic-size:auto_3.5rem] data-[row-tools]:[content-visibility:visible]",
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

/** How much of the list sits above and below the screen. */
function scrollSample(port: HTMLElement): ScrollSample {
  return {
    top: port.scrollTop,
    bottom: Math.max(0, port.scrollHeight - port.scrollTop - port.clientHeight),
  };
}

const NO_ROOM = { older: false, newer: false };

/** In place of a page at an edge that failed to load: says so and asks for it again. */
function PageRetryRow({ side, onRetry }: { side: "older" | "newer"; onRetry: () => void }) {
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-2 py-3 text-muted-foreground text-sm"
      role="alert"
    >
      <span>Couldn't load {side === "older" ? "earlier" : "later"} replies.</span>
      <Button onClick={onRetry} size="sm" variant="outline">
        Try again
      </Button>
    </div>
  );
}

/**
 * One reply in the list. Memoized on plain props, so a list that rebuilds (a reply arrives, a page
 * loads) renders again only the rows whose reply or place changed.
 */
const ReplyItem = memo(function ReplyItem({
  className,
  first,
  flash,
  grouped,
  message,
  messageId,
  tabStop,
  unread,
}: {
  className: string;
  /** The list's first item: nothing above it for the hover toolbar to rise over. */
  first: boolean;
  flash: boolean;
  grouped: boolean;
  message: MessageView;
  messageId: string;
  tabStop: boolean;
  unread: boolean;
}) {
  return (
    <MessageScrollerItem className={className} messageId={messageId}>
      {unread ? (
        <div className="scroll-mt-11" data-panel-section-label="new">
          <UnreadDivider />
        </div>
      ) : null}
      <MessageRow
        first={first && !unread}
        flash={flash}
        grouped={grouped}
        message={message}
        tabStop={tabStop}
      />
    </MessageScrollerItem>
  );
});

function isEditable(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select, [contenteditable]") !== null)
  );
}

/**
 * A direct message conversation's page (features/direct/conversation-page.tsx): the thread view
 * as a flat chat, with no visible root, links, reply count or context strip.
 */
export interface DirectMode {
  /** The conversation's name for screen readers ("Maya and Toan"): it has no header to name it. */
  label: string;
  /** The composer's placeholder: "Message Maya", or "Jot something down" for notes. */
  placeholder: string;
  /** Shown instead of the composer (a one-to-one with a deactivated person). */
  blocked: string | null;
  /** What the start of the conversation shows, once it is loaded. */
  intro: ReactNode;
  /** Shown just above the composer ("Maya is typing…"). */
  status?: ReactNode;
  /** A message's address, for Copy link. */
  linkTo: (message: { id: string }) => string;
  /** The search param that holds the message to flash ("m"). */
  highlightParam: string;
  /** Someone typed in the composer (for the typing hint). */
  onType?: () => void;
  /** A message left the composer (New message then shows the conversation's own page). */
  onSent?: () => void;
  /** The @ menu's people: the conversation's members first, people only. */
  mentions: MentionScope;
}

/** The newest message number in the thread: its root or its last loaded reply. */
function newestOf(rootN: number | null, replies: readonly TimelineMessage[]): number | null {
  // Kept out of ThreadBody: React Compiler 1.0 cannot compile `??` inside a call followed by `||`,
  // and skipping ThreadBody re-rendered every row on each scroll step.
  const newest = Math.max(rootN ?? 0, newestNumber(replies) ?? 0);
  return newest === 0 ? null : newest;
}

/**
 * Marks the list's items on screen to keep rendering (data-keep-rendered) when the rest go back to
 * rendering only near the screen. Chrome draws an item that takes content-visibility: auto while
 * on screen blank for a frame, then lays it out again, which counts as a layout shift.
 */
function keepShownRendered(port: HTMLElement | null, list: HTMLElement | null): void {
  if (!port || !list) return;
  const view = port.getBoundingClientRect();
  for (const node of list.children) {
    if (!(node instanceof HTMLElement)) continue;
    const box = node.getBoundingClientRect();
    if (box.bottom > view.top && box.top < view.bottom) node.dataset.keepRendered = "";
  }
}

/** The list item for a scroller key, among the list's own children. */
function itemFor(list: HTMLElement | null, key: string): HTMLElement | undefined {
  if (!list) return undefined;
  return Array.from(list.children).find(
    (node): node is HTMLElement => node instanceof HTMLElement && node.dataset.messageId === key,
  );
}

/** Where the reply at the top of the screen sat before far pages were let go. */
interface KeptPlace {
  key: string;
  top: number;
}

const NO_KEYS: readonly string[] = [];

/**
 * What the replies on screen drive: the read mark, the pages kept live, letting far pages go, and
 * the count on the "Scroll to end" pill. The scroller's list of items on screen changes on nearly
 * every scroll step of a long thread, and the scroller reports it in an animation frame
 * callback. Only this small part renders again for it there, not the whole thread (ThreadBody).
 */
function ScreenWatch({
  active,
  anchorArmed,
  atLiveEnd,
  byKey,
  canTrim,
  caughtUp,
  contentRef,
  holdRead,
  keepAtRef,
  markSoon,
  me,
  newAfter,
  newReplies,
  onJump,
  rootN,
  showRange,
  trim,
  unreadNewer,
  viewportRef,
  visibleRef,
}: {
  active: boolean;
  anchorArmed: boolean;
  atLiveEnd: boolean;
  byKey: ReadonlyMap<string, TimelineMessage>;
  canTrim: boolean;
  caughtUp: boolean;
  contentRef: RefObject<HTMLDivElement | null>;
  holdRead: boolean;
  keepAtRef: RefObject<KeptPlace | null>;
  markSoon: (through: number) => void;
  me: string;
  newAfter: number | null;
  newReplies: readonly TimelineMessage[];
  onJump: () => void;
  rootN: number | null;
  showRange: (range: readonly [number, number] | null) => void;
  trim: () => void;
  unreadNewer: number;
  viewportRef: RefObject<HTMLDivElement | null>;
  visibleRef: RefObject<readonly string[]>;
}) {
  const visibility = useMessageScrollerVisibility();
  const visible = visibility.visibleMessageIds;
  // KeepOnPrepend reads them just before the list changes.
  useLayoutEffect(() => {
    visibleRef.current = visible;
  }, [visible, visibleRef]);

  const highestSeen = highestNumberIn(visible, byKey);
  const [seenThrough, setSeenThrough] = useState<number | null>(null);
  if (highestSeen !== null && (seenThrough === null || highestSeen > seenThrough)) {
    setSeenThrough(highestSeen);
  }
  const unseenCount =
    newAfter === null ? 0 : countNew(newReplies, Math.max(newAfter, seenThrough ?? 0), me);

  // While unread replies sit above the loaded ones, the mark waits: moving it would mark them read.
  useEffect(() => {
    if (!anchorArmed && active && !holdRead && caughtUp && highestSeen !== null)
      markSoon(highestSeen);
  }, [anchorArmed, active, holdRead, caughtUp, highestSeen, markSoon]);

  // Which replies are on screen, so pages far from it stop refetching. When only the items
  // above the replies show (the opening post, Linked, the divider), the root's number stands in,
  // so the first page stays live and the rest go idle.
  const visibleNumbers = visible
    .map((key) => {
      const message = byKey.get(key);
      return key === "root" || key === "task" || !message ? null : messageNumber(message);
    })
    .filter((n) => n !== null);
  const onlyAbove =
    visibleNumbers.length === 0 &&
    visible.some((key) => !key.startsWith("retry-") && !key.startsWith("event:"));
  if (onlyAbove && rootN !== null) visibleNumbers.push(rootN);
  const lowestShown = visibleNumbers.length > 0 ? Math.min(...visibleNumbers) : null;
  const highestShown = visibleNumbers.length > 0 ? Math.max(...visibleNumbers) : null;
  useEffect(() => {
    showRange(lowestShown === null || highestShown === null ? null : [lowestShown, highestShown]);
  }, [lowestShown, highestShown, showRange]);

  // Pages far off screen stop showing once you settle; ThreadBody keeps the reply at the top of
  // the screen in place while they go. Its place is read in an animation frame, with the frame's
  // own layout, rather than in the effect right after a commit, where it forced one. A new reply
  // at the top cancels the frame, so at most one trim is asked for per frame.
  const firstOnScreen = visible[0];
  useEffect(() => {
    if (anchorArmed || !canTrim) return;
    const frame = requestAnimationFrame(() => {
      const port = viewportRef.current;
      const node =
        firstOnScreen === undefined ? undefined : itemFor(contentRef.current, firstOnScreen);
      keepAtRef.current =
        port && node && firstOnScreen !== undefined
          ? {
              key: firstOnScreen,
              top: node.getBoundingClientRect().top - port.getBoundingClientRect().top,
            }
          : null;
      trim();
    });
    return () => cancelAnimationFrame(frame);
  }, [anchorArmed, canTrim, trim, firstOnScreen, viewportRef, contentRef, keepAtRef]);

  return (
    <PanelScrollPill atLiveEnd={atLiveEnd} newCount={unseenCount + unreadNewer} onJump={onJump} />
  );
}

export function ThreadView({
  board,
  id,
  highlight,
  onClose,
  onBack,
  direct,
  task = false,
}: {
  board: string;
  /** The root message number (a reply's number is moved to its root). */
  id: string;
  /** The address names a task: before it loads, the panel calls it a task, not a thread. */
  task?: boolean;
  /** A message (root or reply) to scroll to and flash (?message=). */
  highlight?: string;
  onClose: () => void;
  /** Back to the Files list, when it opened this thread: a Back button in the header. */
  onBack?: (() => void) | undefined;
  /** A direct message conversation's page instead of a panel (DirectMode). */
  direct?: DirectMode;
}) {
  const me = useMe();
  const navigate = useNavigate();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  const pages = useThreadPages({ board, id, highlight, me: me.actor });
  const thread = pages.head;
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
    if (!misaddressed || rootId === undefined || direct) return;
    void navigate({
      to: ".",
      search: (data?.root.channel === null ? taskSearch : threadSearch)(
        Number(rootId),
        Number(highlight ?? id),
      ),
      replace: true,
    });
  }, [misaddressed, rootId, highlight, id, navigate, data?.root.channel, direct]);

  // Files dropped anywhere on the panel go to its composer's tray, when you may reply here.
  const filesEnabled = useFilesEnabled();
  const replyTarget = data && !misaddressed ? { board, root: data.root.id } : null;
  const drop = useFileDrop({
    label: "Drop files to attach",
    enabled: filesEnabled && replyTarget !== null && data?.rights.post === true,
    onFiles: (picked) => {
      if (replyTarget) uploads.attach(draftKeyFor(replyTarget), board, picked);
    },
  });

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Keys from menus and pickers (rendered outside the panel) are theirs to handle.
    const inside = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (
      direct ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      !inside ||
      isEditable(event.target)
    ) {
      return;
    }
    event.preventDefault();
    onClose();
  };

  // An open task takes S, P, A, L and I (features/tasks/task-keys.ts), also with nothing
  // focused: the letters stay out of the reply box.
  const taskKeys =
    data?.root.task && !data.root.deleted && !misaddressed
      ? {
          "data-task-target": taskTargetKey("panel", board, data.root.id),
          ...(data.rights.post ? { "data-surface-launcher-keys": TASK_PANEL_KEYS } : {}),
        }
      : {};

  return (
    <section
      // A conversation's page has no header, so its heading is not there to name the section.
      {...(direct ? { "aria-label": direct.label } : { "aria-labelledby": headingId })}
      // No grain here: a code block's line numbers paint the page colour alone under the block
      // (chat.css).
      className="relative flex h-full min-h-0 w-full min-w-0 flex-col bg-background [--code-block-under:var(--background)]"
      onKeyDown={onKeyDown}
      ref={panel}
      {...taskKeys}
      {...drop.dropProps}
    >
      {drop.overlay}
      {direct ? null : (
        <ThreadHeader
          board={board}
          channel={data?.root.channel ?? null}
          headingId={headingId}
          headingRef={heading}
          onBack={onBack}
          onClose={onClose}
          root={rootId ?? id}
          scrolled={scrolled && !stripShown}
          title={
            data?.root.task
              ? taskTitle(data.root)
              : data
                ? (data.root.title ?? (titleOf(data.root.text) || "Untitled thread"))
                : task
                  ? "Task"
                  : "Thread"
          }
          message={data?.root}
          rights={data?.rights}
          task={
            data?.root.task && !data.root.deleted
              ? { root: data.root, canEdit: data.rights.post }
              : undefined
          }
        />
      )}
      {thread.isError && data === undefined ? (
        <ErrorState
          className="flex-1"
          error={thread.error}
          onClose={onClose}
          onRetry={() => void thread.refetch()}
          title={
            direct
              ? "Couldn't load this conversation"
              : task
                ? "Couldn't load this task"
                : "Couldn't load this thread"
          }
        />
      ) : data === undefined || misaddressed ? (
        <RowSkeleton
          className={cn(PANEL_INSET_CLASS, "pt-2")}
          count={3}
          label={direct ? "Loading messages" : task ? "Loading task" : "Loading thread"}
          variant="message"
        />
      ) : data === null ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquareOffIcon />
              </EmptyMedia>
              <EmptyTitle>
                {direct ? "Conversation not found" : task ? "Task not found" : "Thread not found"}
              </EmptyTitle>
              <EmptyDescription>
                {direct
                  ? "It may have been removed, or you are not in it."
                  : task
                    ? `Task #${id} was deleted, or it does not exist.`
                    : `Message #${id} was deleted, or it is in a channel you can't read.`}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : !pages.ready || pages.window === null ? (
        <RowSkeleton
          className={cn(PANEL_INSET_CLASS, "pt-2")}
          count={3}
          label="Loading thread"
          variant="message"
        />
      ) : (
        // A jump to other replies starts a fresh list (a new generation). Appended pages follow
        // the end only once the newest reply is loaded.
        <MessageScrollerProvider
          autoScroll={pages.next === null}
          defaultScrollPosition="start"
          scrollEdgeThreshold={PANEL_END_PADDING_PX}
          scrollPreviousItemPeek={0}
          key={`${data.root.id}:${pages.window.generation}`}
        >
          <ThreadBody
            board={board}
            direct={direct}
            focusHeading={() => heading.current?.focus({ preventScroll: true })}
            highlight={highlight}
            me={me}
            onClose={onClose}
            onScrolledChange={setScrolled}
            onStripChange={setStripShown}
            pages={pages}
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
  pages,
  me,
  highlight,
  focusHeading,
  onClose,
  onScrolledChange,
  onStripChange,
  direct,
}: {
  board: string;
  direct: DirectMode | undefined;
  /** The newest page: the root, rights, links and reply count. */
  thread: ThreadData;
  /** The replies loaded around where the panel opened. */
  pages: ThreadPages;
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
  // The keys of the items on screen, from the scroller, for KeepOnPrepend (ScreenWatch fills it).
  const visibleRef = useRef<readonly string[]>(NO_KEYS);
  // True while the newest reply is below the fold, which is exactly when the pill shows.
  const { end: belowFold } = useMessageScrollerScrollable();
  const pillShown = belowFold || pages.next !== null;
  const scrollMask = panelScrollMask(pillShown ? PANEL_PILL_FADE_PX : PANEL_BOTTOM_FADE_PX);
  const markThreadRead = useMarkThreadRead();
  const root = thread.root;
  const openingKey = root.task && !root.deleted ? "task" : "root";
  const [openingHidden, setOpeningHidden] = useState(false);
  const [linkedLabelVisible, setLinkedLabelVisible] = useState(false);
  const rootN = messageNumber(root);
  const rights = thread.rights;
  // The link picker suggests the threads and tasks opened last (features/links/recent-roots.ts).
  useRememberOpened(board, root.deleted || isPendingId(root.id) ? null : root.id);
  const taskOpening = Boolean(root.task) && !root.deleted;
  // Every row of the Linked section, the private blockers and blocked tasks included.
  const linkedTotal =
    thread.links.length +
    thread.needs.length +
    thread.dependents.length +
    (thread.privateNeeds?.length ?? 0) +
    (thread.privateDependents?.length ?? 0);
  const canLink = rights.post && !root.deleted;

  const replies = pages.replies;
  const newest = newestOf(rootN, replies);
  // The window reaches back to the opening post, and down to the newest reply.
  const showOpening = pages.older === null;
  // Mod+Shift+L works wherever the panel is scrolled: it loads the opening (and the Linked
  // section with it) first when a long thread or task opened at its latest reply.
  const linkMenu = useLinkShortcut({
    enabled: canLink,
    openingLoaded: showOpening,
    loadOpening: pages.jumpToStart,
  });
  // A task's Linked section holds its blockers too, and sits in the task's body (TaskDetails).
  const linked = (
    <LinkedSection
      board={board}
      root={pickedThread(thread)}
      links={thread.links}
      relations={
        root.task
          ? {
              blockedBy: thread.needs,
              blocking: thread.dependents,
              privateBlockedBy: thread.privateNeeds,
              privateBlocking: thread.privateDependents,
            }
          : null
      }
      canLink={canLink}
      canCreateTask
      menuRef={linkMenu}
    />
  );
  const atLiveEnd = pages.next === null;
  // The "New" line: your mark when the panel opened (use-thread-pages.ts). It is drawn only
  // while the loaded replies reach back to it, so it never lands on the first loaded row.
  const caughtUp = pages.unreadOlder === 0;
  const newAfter = caughtUp ? pages.newAfter : null;
  const rows = useMemo(
    () =>
      buildTimeline(replies, {
        timeZone: zone,
        newAfter,
        me: me.actor,
        ownNewThrough: pages.ownNewThrough,
      }),
    [replies, zone, newAfter, me.actor, pages.ownNewThrough],
  );
  // The task's history between the loaded replies: from the first loaded reply (or the start,
  // with the opening post loaded) to the last (or now, at the live end).
  const taskEvents = root.task && !root.deleted ? thread.taskEvents : undefined;
  const items = useMemo(
    () =>
      mergeTaskHistory(rows, taskEvents ?? [], {
        from: showOpening ? null : (rows[0]?.message.createdAt ?? Number.POSITIVE_INFINITY),
        to: atLiveEnd ? null : (rows.at(-1)?.message.createdAt ?? Number.NEGATIVE_INFINITY),
      }),
    [rows, taskEvents, showOpening, atLiveEnd],
  );
  // A reply's own row (its item may also hold the "New" line), or a history row's item.
  const rowFor = useStableCallback((key: string): HTMLElement | null => {
    const item = itemFor(content.current, key);
    return item?.querySelector<HTMLElement>("[data-timeline-row]") ?? item ?? null;
  });
  // The replies and what sits above them, for KeepOnPrepend.
  const head = useMemo<ListHead>(
    () => ({
      above: `${pages.failedOlder ? "retry" : ""}/${showOpening ? "opening" : ""}`,
      keys: items.map((item) => (item.kind === "history" ? item.entry.key : item.row.key)),
    }),
    [items, pages.failedOlder, showOpening],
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

  // Messages sent while their files upload show after the replies until their pending row is
  // there (the same React key), or their post fails into a failed row.
  const failed = useFailedSends({ board, root: root.id });
  const allWaiting = useWaitingSends(draftKeyFor({ board, root: root.id }));
  const waiting = useMemo(() => {
    const stored = new Set(rows.map((row) => row.key));
    const refused = new Set(failed.map((send) => send.key));
    return allWaiting.filter(
      (send) => !stored.has(send.key) && !(send.status === "sending" && refused.has(send.key)),
    );
  }, [allWaiting, rows, failed]);
  const lastWaitingKey = waiting.at(-1)?.key ?? null;
  useEffect(() => {
    if (lastWaitingKey !== null) scrollToEnd({ behavior: "smooth" });
  }, [lastWaitingKey, scrollToEnd]);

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

  // A linked message: scroll to it, flash it, then drop ?message so a reload does not repeat it.
  const target =
    highlight === undefined
      ? undefined
      : highlight === root.id
        ? showOpening
          ? { key: "root", id: root.id }
          : undefined
        : rows.find((row) => row.message.id === highlight);
  const targetKey = target?.key ?? null;
  // A new ?message that is not loaded reopens the window around it.
  const { openAt } = pages;
  useEffect(() => {
    if (!anchorArmed && highlight !== undefined && targetKey === null) openAt(highlight);
  }, [anchorArmed, highlight, targetKey, openAt]);
  // It lights up once the list stands at its place, so the light is not spent before it shows.
  const [flashKey, setFlashKey] = useState<string | null>(null);
  if (targetKey !== null && flashKey !== targetKey && highlight !== undefined && !anchorArmed)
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
    const offset = (node: HTMLElement) =>
      node.getBoundingClientRect().top - port.getBoundingClientRect().top + port.scrollTop;
    // The opening post is not loaded: place the anchor alone, under the context strip.
    if (!parent) {
      const maxScroll = Math.max(0, port.scrollHeight - port.clientHeight);
      const top = openingScrollTopWithoutParent({
        anchorTop: anchor ? offset(anchor) : null,
        ...(anchor ? { anchorHeight: anchor.offsetHeight } : {}),
        height: port.clientHeight,
        bottomInset: PANEL_BOTTOM_FADE_PX,
        maxScroll,
        linked,
      });
      if (!anchor || top === maxScroll) scrollToEnd();
      else {
        const padding = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
        scrollToMessage(anchor.dataset.messageId!, {
          align: "start",
          scrollMargin: offset(anchor) - top - padding,
        });
      }
      return;
    }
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
    const param = direct?.highlightParam ?? "message";
    void navigate({ to: ".", search: (prev) => ({ ...prev, [param]: undefined }), replace: true });
  }, [anchorArmed, highlight, targetKey, positionThread, navigate, direct?.highlightParam]);
  useEffect(() => {
    if (flashKey === null) return;
    const timer = window.setTimeout(() => setFlashKey(null), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashKey]);
  const anchorKey = targetKey ?? rows.find((row) => row.unread)?.key ?? null;
  // Jump to latest lands at the end and the opening post's link at the top, whatever is unread.
  const focus = pages.window?.focus ?? "auto";
  useEffect(() => {
    if (!anchorArmed) return;
    let frame = 0;
    const afterFrames = (count: number, run: () => void) => {
      frame = requestAnimationFrame(() => (count > 1 ? afterFrames(count - 1, run) : run()));
    };
    afterFrames(2, () => {
      if (focus === "latest" && targetKey === null) scrollToEnd();
      else if (focus === "start" && targetKey === null) scrollToStart();
      else positionThread(anchorKey, targetKey !== null);
      if (targetKey !== null) scrolledFor.current = targetKey;
      // While armed, every row renders, so the opening place is measured true. The scroller lands
      // its jump a frame later and the labels' nudge two frames after that; then the rows go
      // back to rendering only near the screen. The rows on screen keep rendering
      // (keepShownRendered): a row that took content-visibility: auto while on screen drew blank
      // for a frame and then jumped in (a layout shift of 0.18 on a long thread).
      afterFrames(3, () => {
        keepShownRendered(viewport.current, content.current);
        setAnchorArmed(false);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [anchorArmed, anchorKey, targetKey, positionThread, focus, scrollToEnd, scrollToStart]);

  // A page loads only when you scroll toward an edge of the shown replies and come within
  // LOAD_MARGIN_PX of it, once per approach (watchEdges in thread-pages-model.ts). An approach
  // made while a shown page is still loading waits, and gets its page once there is room, even
  // when you are already at the very top or bottom and cannot scroll on. A page landing never
  // loads one by itself, so a panel left alone loads nothing.
  const { loadOlder, loadNewer, loading, canTrim, trim, failedOlder, failedNewer, retryEdge } =
    pages;
  const roomOlder = !showOpening && !loading;
  const roomNewer = !atLiveEnd && !loading;
  const edges = useRef<EdgeWatch | null>(null);
  useEffect(() => {
    const port = viewport.current;
    if (!anchorArmed && port) edges.current = watchEdges(null, scrollSample(port), NO_ROOM).watch;
  }, [anchorArmed]);
  const checkEdges = (port: HTMLElement, settled: boolean) => {
    const room = { older: roomOlder, newer: roomNewer };
    const { watch, load } = watchEdges(edges.current, scrollSample(port), room, { settled });
    edges.current = watch;
    if (load === "older") loadOlder();
    else if (load === "newer") loadNewer();
  };
  const onListScroll = useStableCallback((port: HTMLElement) => {
    onScrolledChange(port.scrollTop > 0);
    if (!anchorArmed) checkEdges(port, false);
  });
  // The scroller hears only the scroll events that can change what it tracks (scroll-gate.ts);
  // this list hears them all.
  useEffect(() => {
    const port = viewport.current;
    if (!port) return;
    return gateScrollerSync(port, {
      threshold: PANEL_END_PADDING_PX,
      onScroll: () => onListScroll(port),
    });
  }, [onListScroll]);
  // Room came back (the loading page landed): an approach still waiting loads its page now.
  const settleEdges = useStableCallback(() => {
    const port = viewport.current;
    if (!anchorArmed && port && edges.current !== null) checkEdges(port, true);
  });
  useEffect(() => {
    if (roomOlder || roomNewer) settleEdges();
  }, [roomOlder, roomNewer, settleEdges]);
  // A failed edge page no longer spends its approach: the next scroll toward it, or its Try again
  // row, asks for it again.
  useEffect(() => {
    if (failedOlder) edges.current = reopenEdge(edges.current, "older");
  }, [failedOlder]);
  useEffect(() => {
    if (failedNewer) edges.current = reopenEdge(edges.current, "newer");
  }, [failedNewer]);

  // Pages far off screen stop showing once you settle (ScreenWatch asks for that and notes the
  // reply at the top of the screen here). The reply keeps its place while the pages above it go:
  // the layout effect runs after every commit and acts only on the one that let them go.
  const keepAt = useRef<KeptPlace | null>(null);
  // All reads first, then the one write: the edges' sample is worked out from the values read,
  // not read again after the scroll moved.
  useLayoutEffect(() => {
    const keep = keepAt.current;
    const port = viewport.current;
    if (keep === null || !port) return;
    keepAt.current = null;
    const node = itemFor(content.current, keep.key);
    const shift = node
      ? node.getBoundingClientRect().top - port.getBoundingClientRect().top - keep.top
      : 0;
    const { scrollTop, scrollHeight, clientHeight } = port;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const top =
      Math.abs(shift) >= 1 ? Math.min(maxScroll, Math.max(0, scrollTop + shift)) : scrollTop;
    if (top !== scrollTop) port.scrollTop = top;
    edges.current = rebaseEdges(edges.current, {
      top,
      bottom: Math.max(0, scrollHeight - top - clientHeight),
    });
  });

  // "N unread replies above" is spoken once when it appears.
  const unreadAbove = pages.unreadOlder > 0;
  useEffect(() => {
    if (unreadAbove)
      announce("Unread replies above. Jump to the first one from the bar.", "unread-above");
  }, [unreadAbove]);

  // Screen readers hear replies from others as they arrive; a page of older or newer replies
  // loading is not news.
  const announcedThrough = useRef<number | null>(newest);
  const wasAtLiveEnd = useRef(atLiveEnd);
  useEffect(() => {
    const seen = announcedThrough.current;
    const live = wasAtLiveEnd.current && atLiveEnd;
    announcedThrough.current = newest;
    wasAtLiveEnd.current = atLiveEnd;
    if (!live || seen === null || newest === null || newest <= seen) return;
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
  }, [newest, replies, me.actor, names, atLiveEnd]);

  // Stable, so the rows' actions (TimelineActionsProvider) stay the same object across renders.
  const markUnread = useStableCallback((message: { id: string }) => {
    const n = Number(message.id);
    if (!Number.isInteger(n) || rootN === null) return;
    cancelMark();
    markThreadRead({ board, root: rootN, through: n, unread: true });
    pages.markNewFrom(n);
    setHoldRead(true);
  });

  // The header's scroll border belongs to this thread's list; the next thread starts without it.
  useEffect(() => () => onScrolledChange(false), [onScrolledChange]);
  // The strip stands in for the opening post while it is scrolled away or not loaded yet. While
  // it is not loaded, it also counts as hidden, so the frame it first renders in keeps the strip
  // until it is measured, rather than blinking it off.
  if (!showOpening && !openingHidden) setOpeningHidden(true);
  // A direct message conversation has no opening post to stand in for.
  const stripShown = !direct && (!showOpening || openingHidden);
  useEffect(() => onStripChange(stripShown), [stripShown, onStripChange]);
  useEffect(() => () => onStripChange(false), [onStripChange]);

  // Observe the whole opening item, rather than the author line: a long post is still context.
  // The strip overlays the viewport, so appearing never changes the scroller's geometry.
  // The opening post renders once the first page is loaded.
  useEffect(() => {
    if (!showOpening) return;
    const port = viewport.current;
    const opening = content.current?.querySelector<HTMLElement>(
      `[data-message-id="${openingKey}"]`,
    );
    if (!port || !opening) return;
    // A sliver of the opening post that would sit under the strip counts as hidden, so the strip
    // covers it instead of leaving half a row at the top edge. The observer's own boxes say so
    // (its root box starts under the strip): measured with the frame's layout, never forced.
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        const edge = entry?.rootBounds?.top;
        if (entry && edge !== undefined) setOpeningHidden(entry.boundingClientRect.bottom <= edge);
      },
      // 0.01 as well: a post that only touched the edge (ratio 0) reports again once it shows.
      { root: port, rootMargin: `-${CONTEXT_STRIP_PX}px 0px 0px 0px`, threshold: [0, 0.01] },
    );
    observer.observe(opening);
    return () => observer.disconnect();
  }, [openingKey, showOpening]);

  useEffect(() => {
    if (!showOpening || linkedTotal === 0) return;
    const port = viewport.current;
    const label = content.current?.querySelector<HTMLElement>(
      '[data-panel-section-label="linked"]',
    );
    if (!port || !label) return;
    // The observer reports each time the label crosses the strip's edge or the bottom, which is
    // each time the answer changes, with boxes from the frame's own layout (0.01 as well: a label
    // that only touched an edge reports again once it shows). Reading the boxes on every scroll
    // event instead forced a layout there.
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        const root = entry?.rootBounds;
        if (!entry || !root) return;
        setLinkedLabelVisible(
          sectionVisibleBelowStrip(entry.boundingClientRect, {
            top: root.top - CONTEXT_STRIP_PX,
            bottom: root.bottom,
          }),
        );
      },
      { root: port, rootMargin: `-${CONTEXT_STRIP_PX}px 0px 0px 0px`, threshold: [0, 0.01] },
    );
    observer.observe(label);
    return () => observer.disconnect();
  }, [linkedTotal, showOpening]);

  const jumpToLinked = () => {
    const port = viewport.current;
    const list = content.current;
    const label = list?.querySelector<HTMLElement>('[data-panel-section-label="linked"]');
    const item = label?.closest<HTMLElement>("[data-message-id]");
    // A task's Linked section sits in its body (the "task" item), a thread's in its own item.
    const itemId = item?.getAttribute("data-message-id");
    if (!port || !list || !label || !item || !itemId) return;
    const padding = Number.parseFloat(getComputedStyle(list).paddingTop) || 0;
    scrollToMessage(itemId, {
      align: "start",
      scrollMargin:
        CONTEXT_STRIP_PX +
        LABEL_GAP_PX -
        padding -
        (label.getBoundingClientRect().top - item.getBoundingClientRect().top),
    });
  };

  const count = Math.max(thread.replyCount, replies.length);
  const countLabel = `${count.toLocaleString("en-US")} ${count === 1 ? "reply" : "replies"}`;

  return (
    <TimelineActionsProvider
      board={board}
      channel={root.channel}
      kind="thread"
      me={me}
      onMarkUnread={markUnread}
      rights={rights}
      {...(direct ? { linkTo: direct.linkTo } : {})}
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <MessageScroller>
          <MessageScrollerViewport
            // Named apart from the channel's list beside it ("Messages" by default), so the page has
            // no two regions with the same name.
            aria-label={direct ? "Messages" : root.task && !root.deleted ? "Task chat" : "Thread"}
            // The shared viewport mask fades 24px under the header, which left a ghost row there.
            // Panels have no top fade (the header's border marks the scroll) and a 12px bottom fade.
            // The shared viewport's scroll-driven fade animations (theme.css) only feed the mask
            // this replaces, so they are off: they would restyle the viewport on every scroll frame.
            // The context strip covers the list's top: focus scrolling (ArrowUp through the
            // replies) stops under it, and a row's hover toolbar treats it as covered
            // (toolbar-place.ts).
            style={{
              scrollPaddingTop: stripShown ? CONTEXT_STRIP_PX : 0,
              scrollPaddingBottom: PANEL_END_PADDING_PX,
              scrollbarGutter: "stable",
              maskImage: scrollMask,
              WebkitMaskImage: scrollMask,
              animation: "none",
            }}
            // KeepOnPrepend holds the screen still when older replies land.
            preserveScrollOnPrepend={false}
            ref={viewport}
          >
            <KeepOnPrepend head={head} rowFor={rowFor} viewport={viewport} visible={visibleRef}>
              <MessageScrollerContent
                aria-busy={loading || undefined}
                aria-label={direct ? "Direct messages" : "Thread messages"}
                className={cn(
                  "justify-start gap-0 pt-3 after:hidden [&>[data-keep-rendered]]:[content-visibility:visible]",
                  anchorArmed &&
                    "[&>[data-slot=message-scroller-item]]:[content-visibility:visible]",
                )}
                data-timeline-rows=""
                ref={content}
                role="feed"
                // Keep the final line clear of both the pill and the bottom mask.
                style={{ paddingBottom: PANEL_END_PADDING_PX }}
              >
                {/* A feed holds only articles (axe's aria-required-children): each item that is not a
                  message sits in an article of its own. */}
                {failedOlder ? (
                  <MessageScrollerItem
                    aria-label="Earlier replies"
                    className={cn("min-w-0", PANEL_INSET_CLASS)}
                    messageId="retry-older"
                    role="article"
                  >
                    <PageRetryRow onRetry={() => retryEdge("older")} side="older" />
                  </MessageScrollerItem>
                ) : null}
                {!showOpening ? null : direct ? (
                  <MessageScrollerItem
                    aria-label="Start of the conversation"
                    className={cn("min-w-0", PANEL_INSET_CLASS)}
                    messageId="intro"
                    role="article"
                  >
                    {direct.intro}
                  </MessageScrollerItem>
                ) : root.task && !root.deleted ? (
                  <MessageScrollerItem
                    aria-label="Task details"
                    className={cn(
                      "min-w-0",
                      flashKey === "root" && "animate-message-flash rounded-lg",
                    )}
                    messageId="task"
                    role="article"
                  >
                    <TaskDetails
                      board={board}
                      canEdit={rights.post}
                      linked={linked}
                      root={root}
                      runCard={
                        <RunCard canPost={rights.post} root={root} taskEvents={thread.taskEvents} />
                      }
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
                      first={!failedOlder}
                      flash={flashKey === "root"}
                      message={root}
                      tabStop={lastKey === undefined}
                    />
                  </MessageScrollerItem>
                )}
                {showOpening && !direct && !taskOpening ? (
                  <MessageScrollerItem
                    aria-label="Linked items"
                    className={cn("min-w-0 pt-3", PANEL_INSET_CLASS)}
                    messageId="linked"
                    role="article"
                  >
                    {linked}
                  </MessageScrollerItem>
                ) : null}
                {showOpening && count > 0 && !direct ? (
                  <MessageScrollerItem
                    aria-label={countLabel}
                    className={cn("min-w-0", PANEL_INSET_CLASS)}
                    messageId="replies-divider"
                    role="article"
                  >
                    <div className="scroll-mt-11" data-panel-section-label="replies">
                      <TimelineDivider label={countLabel} />
                    </div>
                  </MessageScrollerItem>
                ) : null}
                {[
                  ...items.map((item, index) => {
                    const previous = items[index - 1];
                    if (item.kind === "history") {
                      return (
                        <MessageScrollerItem
                          className={cn(ROW_ITEM, previous?.kind === "history" ? "pt-0" : "pt-2")}
                          key={item.entry.key}
                          messageId={item.entry.key}
                          role="article"
                        >
                          <TaskHistoryRow entry={item.entry} />
                        </MessageScrollerItem>
                      );
                    }
                    const { row } = item;
                    // A history row breaks a group: the next reply shows its author again.
                    const grouped = row.grouped && previous?.kind !== "history";
                    return (
                      <ReplyItem
                        className={cn(
                          ROW_ITEM,
                          grouped
                            ? row.unread ||
                              index === 0 ||
                              (previous?.kind === "message" && previous.row.grouped)
                              ? "pt-1"
                              : "pt-0.5"
                            : !row.unread && index > 0 && "pt-3",
                        )}
                        first={index === 0 && !showOpening && !failedOlder}
                        flash={flashKey === row.key}
                        grouped={grouped}
                        key={row.key}
                        message={row.message}
                        messageId={row.key}
                        tabStop={row.key === lastKey}
                        unread={row.unread}
                      />
                    );
                  }),
                  // One list with the replies, so a waiting send's item stays mounted when its
                  // pending row takes its key.
                  ...waiting.map((send) => (
                    <MessageScrollerItem
                      className={cn(ROW_ITEM, "pt-3")}
                      key={send.key}
                      messageId={send.key}
                    >
                      <WaitingRow actor={me.actor} onPutBack={putBackWaitingSend} send={send} />
                    </MessageScrollerItem>
                  )),
                ]}
                {failedNewer ? (
                  <MessageScrollerItem
                    aria-label="Later replies"
                    className={cn("min-w-0", PANEL_INSET_CLASS)}
                    messageId="retry-newer"
                    role="article"
                  >
                    <PageRetryRow onRetry={() => retryEdge("newer")} side="newer" />
                  </MessageScrollerItem>
                ) : null}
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
            </KeepOnPrepend>
          </MessageScrollerViewport>
          <ScreenWatch
            active={active}
            anchorArmed={anchorArmed}
            atLiveEnd={atLiveEnd}
            byKey={byKey}
            canTrim={canTrim}
            caughtUp={caughtUp}
            contentRef={content}
            holdRead={holdRead}
            keepAtRef={keepAt}
            markSoon={markSoon}
            me={me.actor}
            newAfter={newAfter}
            newReplies={newReplies}
            onJump={pages.jumpToLatest}
            rootN={rootN}
            showRange={pages.showRange}
            trim={trim}
            unreadNewer={pages.unreadNewer}
            viewportRef={viewport}
            visibleRef={visibleRef}
          />
        </MessageScroller>
        <UnreadAboveBar
          count={pages.unreadOlder}
          onJump={pages.jumpToUnread}
          top={stripShown ? CONTEXT_STRIP_PX : 0}
        />
        {stripShown ? (
          <ContextStrip
            opening={
              root.task
                ? {
                    kind: "task",
                    title: taskTitle(root),
                    state: root.task.status,
                  }
                : {
                    kind: "thread",
                    actor: root.author.actor,
                    author: namesLoading(names)
                      ? null
                      : authorDisplay(root.author.actor, names).name,
                    preview: titleOf(root.text),
                  }
            }
            linkCount={linkedTotal}
            showLinked={linkedTotal > 0 && !linkedLabelVisible}
            onOpening={() => {
              if (showOpening) scrollToStart();
              else pages.jumpToStart();
              focusHeading();
            }}
            onLinked={showOpening ? jumpToLinked : pages.jumpToStart}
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
        onInput={direct?.onType}
      >
        {direct?.status}
        {root.task && !direct ? <RunReplyNote root={root} /> : null}
        {direct?.blocked ? (
          <ReadOnlyComposer text={direct.blocked} />
        ) : (
          <Composer
            // A task opens without the cursor in its reply box, so S, P, A, L and I change it at
            // once (features/tasks/task-keys.ts); a click, Tab or typing another letter starts a reply.
            autoFocus={!root.task}
            // Esc in an empty reply box closes the thread, as the close button's tooltip says. A
            // direct message conversation is a page, not a panel: Esc leaves it open.
            onEscape={({ empty }) => {
              if (!empty || direct) return false;
              onClose();
              return true;
            }}
            placeholder={
              direct ? direct.placeholder : root.task ? "Comment on task…" : "Reply in thread…"
            }
            target={{ board, root: root.id }}
            {...(direct
              ? { mentionScope: direct.mentions }
              : root.task?.run
                ? { mentionScope: { agent: root.task.run.actor } }
                : {})}
            {...(direct?.onSent ? { onSent: direct.onSent } : {})}
          />
        )}
      </div>
    </TimelineActionsProvider>
  );
}
