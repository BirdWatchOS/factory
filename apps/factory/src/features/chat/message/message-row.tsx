// One message in a timeline: avatar and name on the first row of a group, the time in the gutter
// on later ones, then the text, labels, the task card, reactions and the thread summary. The
// toolbar mounts while the row is hovered or focused. ArrowUp and ArrowDown move between rows;
// E edits your message, T opens its thread. The editor (Tiptap) loads only when you edit.
// After t3code@cba2f06 apps/web/src/components/chat/MessagesTimeline.tsx (row frame, hover
// actions, grouped rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { EllipsisIcon } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  lazy,
  type PointerEvent,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";

import { Avatar } from "~/components/avatar";
import { EmojiPicker } from "~/components/emoji-picker";
import { visibleLabels, LabelChips } from "~/components/label-chips";
import { MessageText } from "~/components/message-text";
import { isPendingId, type ThreadInfo } from "~/data/optimistic";
import { actorParts, type MessageView, titleOf } from "~/lib/board";
import { formatClock, formatFull, useTimeZone } from "~/lib/time";

import { DeletedAvatar, DeletedBody } from "./deleted-row";
import { MessageMenu } from "./message-menu";
import { MessageToolbar } from "./message-toolbar";
import { PENDING_BODY_CLASS, PendingGutter, PendingStatus } from "./pending-row";
import { Reactions } from "./reactions";
import { TaskCard } from "./task-card";
import { ThreadSummary } from "./thread-summary";
import { useTimelineActions } from "./timeline-actions";

// Tiptap and ProseMirror are large; a row only needs them while its message is being edited.
const MessageEditor = lazy(() =>
  import("~/features/chat/composer/message-editor").then((module) => ({
    default: module.MessageEditor,
  })),
);

/**
 * How long the toolbar stays after one of its popups closes. Long enough for the popup's closing
 * animation, after which it hands focus back to its button; without the toolbar, focus would fall
 * to the page.
 */
const POPUP_FOCUS_RETURN_MS = 400;

/** How an author reads in a header: a person's name, or an agent's name and whose it is. */
export function authorDisplay(
  actor: string,
  names: ReadonlyMap<string, string>,
): { name: string; via: string | null } {
  const parts = actorParts(actor);
  if (parts.via) {
    const principal = actor.slice(0, actor.indexOf("+"));
    return { name: parts.name, via: names.get(principal) ?? parts.via };
  }
  return { name: names.get(actor) ?? parts.name, via: null };
}

/** "2:41", for the gutter of a grouped row. */
function gutterClock(at: number, timeZone: string): string {
  return format(new TZDate(at, timeZone), "h:mm");
}

/** Moves focus to the row `step` rows away in the same list. */
function focusSibling(row: HTMLElement, step: number) {
  const list = row.closest("[data-timeline-rows]");
  if (!list) return;
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-timeline-row]"));
  rows[rows.indexOf(row) + step]?.focus();
}

function EditedMark({ at }: { at: number }) {
  const zone = useTimeZone();
  return (
    <SharedTooltipTrigger
      label={`Edited ${formatFull(at, zone)}`}
      render={<span className="shrink-0 text-2xs text-muted-foreground" />}
    >
      (edited)
    </SharedTooltipTrigger>
  );
}

export interface MessageRowProps {
  message: MessageView;
  /** A channel root's thread, for the reply summary under it. */
  thread?: ThreadInfo | null;
  /** Continues the group above: no avatar or name. */
  grouped?: boolean;
  /** Flash it, for a linked message (?message=). */
  flash?: boolean;
  /** The row Tab lands on in its list (one per list; arrows move from there). */
  tabStop?: boolean;
  /** The thread panel shows the full task details instead of the inline card. */
  hideTask?: boolean;
}

export function MessageRow({
  message,
  thread = null,
  grouped = false,
  flash = false,
  tabStop = false,
  hideTask = false,
}: MessageRowProps) {
  const actions = useTimelineActions();
  const zone = useTimeZone();
  const [engaged, setEngaged] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const [lingering, setLingering] = useState(false);
  const [touchMenuOpen, setTouchMenuOpen] = useState(false);
  const [touchPickerOpen, setTouchPickerOpen] = useState(false);
  const touchButton = useRef<HTMLButtonElement>(null);

  const pending = isPendingId(message.id);
  const deleted = message.deleted;
  const editing = actions.editingId === message.id && !pending && !deleted;
  const settled = !pending && !deleted;
  const tools = settled && !editing && (engaged || popupOpen || lingering);
  const mentioned =
    message.mentions.includes(actions.me.actor) && message.author.actor !== actions.me.actor;
  const author = authorDisplay(message.author.actor, actions.names);
  const clock = formatClock(message.createdAt, zone);
  const excerpt = deleted ? "This message was deleted." : titleOf(message.text).slice(0, 140);
  const label = `${author.name}${author.via ? ` via ${author.via}` : ""}, ${pending ? "sending" : clock}: ${excerpt}`;
  const isTaskRoot = message.task !== undefined && message.re === null;
  const canEdit = actions.canEdit(message);
  const canOpenThread = actions.kind === "channel" && message.re === null && !pending;
  // Claims the row's letter keys, so typing them on a focused row does not jump to the composer.
  const shortcuts = [canEdit ? "E" : null, canOpenThread ? "T" : null].filter(Boolean).join(" ");

  const onPopupChange = (open: boolean) => {
    setPopupOpen(open);
    if (!open) setLingering(true);
  };
  useEffect(() => {
    if (!lingering) return;
    const timer = window.setTimeout(() => setLingering(false), POPUP_FOCUS_RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [lingering]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      focusSibling(event.currentTarget, event.key === "ArrowUp" ? -1 : 1);
    } else if ((event.key === "e" || event.key === "E") && canEdit) {
      event.preventDefault();
      actions.startEditing(message);
    } else if ((event.key === "t" || event.key === "T") && canOpenThread) {
      event.preventDefault();
      actions.openThread(message);
    }
  };

  const onPointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    // Keep the toolbar while focus is inside it, so a keyboard user does not lose their place.
    if (!event.currentTarget.contains(document.activeElement)) setEngaged(false);
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setEngaged(false);
  };

  return (
    <div
      aria-keyshortcuts={shortcuts || undefined}
      aria-label={label}
      className={cn(
        "group/timeline-row relative flex gap-2.5 rounded-lg px-2 py-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[grouped=true]:py-0.5",
        tools && "bg-accent",
        mentioned && "border-warning border-s-2 bg-warning-surface/50 hover:bg-warning-surface/70",
        flash && "animate-message-flash",
        actions.coarsePointer && settled && "pe-11",
      )}
      data-engaged={tools ? "" : undefined}
      data-grouped={grouped}
      data-row-id={message.id}
      data-timeline-row=""
      onBlur={onBlur}
      onFocus={() => setEngaged(true)}
      onKeyDown={onKeyDown}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setEngaged(true);
      }}
      onPointerLeave={onPointerLeave}
      role="article"
      tabIndex={tabStop ? 0 : -1}
    >
      <div className="w-8 shrink-0">
        {grouped ? (
          pending ? (
            <PendingGutter />
          ) : (
            <time
              className="pointer-events-none absolute start-2 top-1.5 w-8 text-end text-2xs text-muted-foreground tabular-nums opacity-0 group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:opacity-100"
              dateTime={new Date(message.createdAt).toISOString()}
              suppressHydrationWarning
            >
              {gutterClock(message.createdAt, zone)}
            </time>
          )
        ) : deleted ? (
          <DeletedAvatar />
        ) : (
          <Avatar actor={message.author.actor} className="mt-0.5" size="md" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {grouped || deleted ? null : (
          <div className="flex min-w-0 items-baseline gap-2 leading-tight">
            <span className="min-w-0 truncate font-semibold text-foreground text-sm">
              {author.name}
            </span>
            {author.via ? (
              <span className="shrink-0 text-muted-foreground text-xs">via {author.via}</span>
            ) : null}
            {pending ? (
              <PendingStatus />
            ) : (
              <SharedTooltipTrigger
                label={`${formatFull(message.createdAt, zone)} · #${message.id}`}
                render={
                  <time
                    className="shrink-0 text-muted-foreground text-xs tabular-nums"
                    dateTime={new Date(message.createdAt).toISOString()}
                    suppressHydrationWarning
                  />
                }
              >
                {clock}
              </SharedTooltipTrigger>
            )}
            {message.editedAt && !editing ? <EditedMark at={message.editedAt} /> : null}
          </div>
        )}
        {deleted ? (
          <DeletedBody />
        ) : editing ? (
          <Suspense
            fallback={
              <MessageText
                className="chat-markdown text-foreground/90"
                me={actions.me.actor}
                text={message.text}
              />
            }
          >
            <MessageEditor message={message} onDone={actions.stopEditing} />
          </Suspense>
        ) : (
          <div className={cn(pending && PENDING_BODY_CLASS)}>
            <MessageText
              className="chat-markdown text-foreground/90"
              me={actions.me.actor}
              text={message.text}
            />
            {grouped && message.editedAt ? <EditedMark at={message.editedAt} /> : null}
          </div>
        )}
        {!deleted && visibleLabels(message.labels).length > 0 ? (
          <LabelChips className="mt-1" labels={message.labels} />
        ) : null}
        {isTaskRoot && !hideTask && !deleted && message.task ? (
          <TaskCard message={message} task={message.task} />
        ) : null}
        {deleted ? null : <Reactions message={message} />}
        {thread && thread.replies > 0 && actions.kind === "channel" ? (
          <ThreadSummary message={message} thread={thread} />
        ) : null}
      </div>
      {tools ? <MessageToolbar message={message} onPopupChange={onPopupChange} /> : null}
      {actions.coarsePointer && settled ? (
        <>
          <MessageMenu
            anchor={touchButton}
            message={message}
            onAddReaction={() => setTouchPickerOpen(true)}
            onOpenChange={setTouchMenuOpen}
            open={touchMenuOpen}
            touch
            trigger={
              <Button
                aria-label="More actions"
                className="absolute end-1 top-0.5"
                ref={touchButton}
                size="icon-sm"
                type="button"
                variant="ghost-muted"
              >
                <EllipsisIcon aria-hidden="true" />
              </Button>
            }
          />
          {actions.canReact(message) ? (
            <EmojiPicker
              align="end"
              onOpenChange={setTouchPickerOpen}
              onPick={(emoji) => actions.react(message, emoji)}
              open={touchPickerOpen}
              side="bottom"
              trigger={
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute end-1 top-0.5 size-8"
                />
              }
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}
