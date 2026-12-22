// One message in a timeline: avatar and name on the first row of a group, the time in the gutter
// on later ones, then the text, labels, reactions and the thread summary. The
// toolbar mounts while the row is hovered or focused; a row the list scrolls under a resting
// pointer shows its hover color while the list scrolls and gets the toolbar once the pointer
// moves or the scroll settles (scroll-hover.ts). The toolbar floats above the row when there is
// room, and otherwise stays whole in sight inside the list, clear of the row's name line and time
// when it can (toolbar-place.ts). ArrowUp and ArrowDown move between rows;
// E edits your message, T opens its thread. The editor (Tiptap) loads only when you edit.
// After t3code@cba2f06 apps/web/src/components/chat/MessagesTimeline.tsx (row frame, hover
// actions, grouped rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { ListTooltipPlacement, ListTooltipTrigger } from "~/components/list-tooltip";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { validateBoardSearch } from "~/lib/board-search";
import { useSearch } from "~/lib/router";
import { EllipsisIcon } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { ActorName, authorDisplay, nameText, namesLoading } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { EmojiPicker } from "~/components/emoji-picker";
import { visibleLabels, LabelChips } from "~/components/label-chips";
import { MessageText } from "~/components/message-text";
import { isPendingId } from "~/data/optimistic";
// Loaded with the row, not lazily: the thread's reply box already loads Tiptap, and a lazy editor
// opened ~300 ms after Up the first time, so letters typed at once went into the reply box.
import { MessageEditor } from "~/features/chat/composer";
import { AttachmentList } from "~/features/files/attachment-list";
import { attachmentsLabel } from "~/features/files/attachments";
import { type MessageView, titleOf } from "~/lib/board";
import { formatClock, formatFull, useTimeZone } from "~/lib/time";

import { CollapsibleBody } from "./collapsible-body";
import { DeletedAvatar, DeletedBody } from "./deleted-row";
import { MessageMenu } from "./message-menu";
import { MessageToolbar } from "./message-toolbar";
import { PENDING_BODY_CLASS, PendingGutter, PendingStatus } from "./pending-row";
import { Reactions } from "./reactions";
import { enteredByScroll, whenScrollSettles } from "./scroll-hover";
import { useTimelineActions } from "./timeline-actions";
import {
  forgetReach,
  keepWhileOnTooltip,
  keepWhileReaching,
  reached,
  waitForReach,
} from "./toolbar-reach";
import {
  FIRST_ROW_ROOM_CLASS,
  measureToolbarPlace,
  NAME_TIP_ABOVE,
  placeRow,
  roomAfterScroll,
  type RowPlacement,
  rowTooltipSide,
  samePlacement,
} from "./toolbar-place";

/**
 * How long the toolbar stays after one of its popups closes. Long enough for the popup's closing
 * animation, after which it hands focus back to its button; without the toolbar, focus would fall
 * to the page.
 */
const POPUP_FOCUS_RETURN_MS = 400;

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
    <ListTooltipTrigger
      label={`Edited ${formatFull(at, zone)}`}
      render={<span className="shrink-0 text-xs leading-4 text-muted-foreground" />}
    >
      (edited)
    </ListTooltipTrigger>
  );
}

export interface MessageRowProps {
  message: MessageView;
  /** Continues the group above: no avatar or name. */
  grouped?: boolean;
  /** Flash it, for a linked message (?message=). */
  flash?: boolean;
  /** The row Tab lands on in its list (one per list; arrows move from there). */
  tabStop?: boolean;
  /**
   * Under a task's details in the thread panel, which already show its text, author and time:
   * only the reactions, toolbar and editor remain.
   */
  hideBody?: boolean;
  /** Folds opening posts taller than 320px behind "Show more". */
  collapsible?: boolean;
  /**
   * The row that starts its list (a thread's opening post): no row above for the hover toolbar to
   * rise over. The row leaves room above itself for the toolbar, as Slack does
   * (FIRST_ROW_ROOM_CLASS). Not a first loaded reply with older pages above: the context strip
   * covers that room there.
   */
  first?: boolean;
}

/**
 * Whether focus goes back to the row after Mark unread: it sits on something inside the row (the
 * control Base UI fell back to), or on nothing. Not when it already moved somewhere else.
 */
export function returnsFocusToRow(row: Element, active: Element | null, body: Element | null) {
  if (active === row) return false;
  return active === null || active === body || row.contains(active);
}

export function MessageRow({
  message,
  grouped = false,
  flash = false,
  tabStop = false,
  hideBody = false,
  collapsible = false,
  first = false,
}: MessageRowProps) {
  const actions = useTimelineActions();
  const openThread = useSearch(validateBoardSearch).thread;
  const selected = actions.kind === "channel" && String(openThread) === message.id;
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
  // When an edit ends, focus goes back to the message box. The editor is gone by then, so the row
  // never hears a blur and would keep its highlight and toolbar over its own text. Adjusted while
  // rendering, so the toolbar never shows for a frame. A pointer still over the row brings the
  // toolbar back right after (the effect below), or as soon as it moves (onPointerMove).
  const [wasEditing, setWasEditing] = useState(editing);
  if (wasEditing !== editing) {
    setWasEditing(editing);
    if (!editing) {
      setEngaged(false);
      setPopupOpen(false);
    }
  }
  // Where the toolbar floats: measured when it mounts, before paint, from the room around the row
  // on screen, so it stays whole in sight (under the context strip, inside the list) and clear of
  // the row's name line and small controls (toolbar-place.ts). Measured again each time it mounts,
  // and moved on as the list scrolls while it shows. The name line's tooltips open away from it
  // (toolbar-place.ts nameLineTip).
  const [rowPlace, setRowPlace] = useState<RowPlacement | null>(null);
  if (!tools && rowPlace !== null) setRowPlace(null);
  const place = rowPlace?.place ?? "above";
  const nameTip = rowPlace?.tip ?? NAME_TIP_ABOVE;
  const mentioned =
    message.mentions.includes(actions.me.actor) && message.author.actor !== actions.me.actor;
  const author = authorDisplay(message.author.actor, actions.names);
  const clock = formatClock(message.createdAt, zone);
  const files = deleted ? [] : (message.attachments ?? []);
  const excerpt = deleted
    ? "This message was deleted."
    : [titleOf(message.text).slice(0, 140), attachmentsLabel(files)].filter(Boolean).join(", ");
  // Who wrote it and when: its row's name begins with it, and its code blocks' regions are named
  // after it, "Code, ts, Maya, 10:42" (scroll-region.ts), so two replies' blocks differ.
  const byline = `${author.name}${author.via ? ` via ${author.via}` : ""}, ${pending ? "sending" : clock}`;
  const label = `${byline}: ${excerpt}`;
  const canEdit = actions.canEdit(message);
  const canOpenThread = actions.kind === "channel" && message.re === null && !pending;
  // Claims the row's letter keys, so typing them on a focused row does not jump to the composer.
  const shortcuts = [canEdit ? "E" : null, canOpenThread ? "T" : null].filter(Boolean).join(" ");

  // "Mark unread from here" puts the "New" line right above this row, where the toolbar floats:
  // the row lets go of its toolbar, and takes focus without showing it again, until the pointer
  // comes back or focus moves on.
  const row = useRef<HTMLDivElement>(null);
  const quiet = useRef(false);
  // The row took focus that way: focus on the row alone then keeps no toolbar once the pointer goes.
  const quietFocus = useRef(false);
  // The menu closed after Mark unread: focus that lands inside the row goes to the row itself.
  const returningFocus = useRef(false);
  const onMarkedUnread = () => {
    quiet.current = true;
    setEngaged(false);
    return row.current;
  };
  const onPopupChange = (open: boolean) => {
    setPopupOpen(open);
    if (open) return;
    if (!quiet.current) {
      setLingering(true);
      return;
    }
    // The toolbar unmounts with its menu, so the menu cannot hand focus back to its More actions
    // button: Base UI then focuses the nearest control instead, such as the row's reaction chip,
    // where Enter or Space would toggle a reaction. The row takes focus (without showing the
    // toolbar) from wherever in it focus lands meanwhile, or from nowhere, two frames on, after
    // the menu's own focus return; a keyboard user keeps their place.
    returningFocus.current = true;
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        returningFocus.current = false;
        const target = row.current;
        if (target && returnsFocusToRow(target, document.activeElement, document.body)) {
          target.focus({ preventScroll: true });
        }
      }),
    );
  };
  // An edit that ends under a resting pointer (Save or Escape with the mouse still) gives the row
  // its hover toolbar back at once, as Slack does, instead of waiting for the pointer to move. A
  // frame later, so the hover state has caught up with the row's new height. Not on touch, where
  // the tap on Save leaves a sticky hover behind.
  const editedBefore = useRef(editing);
  useEffect(() => {
    const ended = editedBefore.current && !editing;
    editedBefore.current = editing;
    if (!ended || actions.coarsePointer) return;
    const frame = window.requestAnimationFrame(() => {
      if (!quiet.current && row.current?.matches(":hover")) setEngaged(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editing, actions.coarsePointer]);
  // Runs when the toolbar mounts, before paint, so it never shows a frame in its first place
  // ("above", out of sight for the topmost row on screen) and then jumps. Stable, so it runs once
  // per mount.
  const placeToolbar = useCallback((toolbar: HTMLDivElement | null) => {
    const target = row.current;
    let measured = toolbar && target ? measureToolbarPlace(target) : null;
    if (measured === null) return;
    const port = measured.port;
    setRowPlace(placeRow(measured.room));
    // The list scrolled while the toolbar shows (a tall row stays under the pointer): the toolbar
    // moves on from the scroll offset alone, rendered at once (flushSync) so it moves in the same
    // frame as the scroll and never shows a frame under the strip or out of sight.
    // Heard in the capture phase on the list's parent, before the list's own listeners: a long
    // thread holds most scroll events back from its scroller there (thread/scroll-gate.ts).
    const onScroll = (event: Event) => {
      const current = measured;
      if (event.target !== port || !current) return;
      const next = placeRow(roomAfterScroll(current));
      flushSync(() => setRowPlace((last) => (samePlacement(last, next) ? last : next)));
    };
    const scroller = port.parentElement ?? port;
    scroller.addEventListener("scroll", onScroll, { capture: true, passive: true });
    // Again a frame later: focus scrolling (ArrowUp to a row off screen) moves the row after the
    // focus event that showed the toolbar.
    const frame = window.requestAnimationFrame(() => {
      measured = row.current ? measureToolbarPlace(row.current) : null;
      if (measured) setRowPlace(placeRow(measured.room));
    });
    return () => {
      window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, []);
  // Its list item paints past its own box while the toolbar shows (content-visibility clips it),
  // so the "above" toolbar is not cut off. Set on the item here, before paint, instead of a
  // :has() rule that every item of a long list would have to match.
  useLayoutEffect(() => {
    if (!tools) return;
    const item = row.current?.closest<HTMLElement>('[data-slot="message-scroller-item"]');
    if (!item) return;
    item.dataset.rowTools = "";
    return () => {
      delete item.dataset.rowTools;
    };
  }, [tools]);
  // A row the list scrolled under a resting pointer: its toolbar shows once the scroll settles,
  // if the pointer is still on it.
  const settleWait = useRef<(() => void) | null>(null);
  const stopSettleWait = () => {
    settleWait.current?.();
    settleWait.current = null;
  };
  const waitForSettle = () => {
    stopSettleWait();
    settleWait.current = whenScrollSettles(() => {
      settleWait.current = null;
      if (!quiet.current && row.current?.matches(":hover")) setEngaged(true);
    });
  };
  useEffect(
    () => () => {
      settleWait.current?.();
    },
    [],
  );
  useEffect(() => {
    if (!lingering) return;
    const timer = window.setTimeout(() => setLingering(false), POPUP_FOCUS_RETURN_MS);
    return () => window.clearTimeout(timer);
  }, [lingering]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    quiet.current = false;
    quietFocus.current = false;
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

  // Where the pointer last moved inside the row: the course it leaves on (toolbar-reach.ts).
  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  // Shows the toolbar, unless the pointer is on its way to another row's toolbar: then once that
  // ends without it arriving, if the pointer is still here.
  const engage = (self: HTMLElement) => {
    const waits = waitForReach(self, () => {
      if (!quiet.current && self.matches(":hover")) setEngaged(true);
    });
    if (!waits) setEngaged(true);
  };
  useEffect(() => {
    const self = row.current;
    return () => {
      if (self) forgetReach(self);
    };
  }, []);

  const onPointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    stopSettleWait();
    // Keep the toolbar while focus is inside it, so a keyboard user does not lose their place.
    const self = event.currentTarget;
    const focused = document.activeElement;
    const quietRow = quietFocus.current && focused === self;
    if (!quietRow && self.contains(focused)) return;
    const hide = () => setEngaged(false);
    // The pointer moved onto one of the row's tooltips: the toolbar stays while it is there.
    if (keepWhileOnTooltip(self, event.relatedTarget, hide)) return;
    // The pointer left on its way up to the toolbar, over the gap or the row above: the toolbar
    // stays until it arrives or turns away.
    const toolbar = place === "hidden" ? null : self.querySelector(':scope > [role="toolbar"]');
    const from = lastPoint.current;
    const to = { x: event.clientX, y: event.clientY };
    if (toolbar && from && keepWhileReaching(self, from, to, toolbar.getBoundingClientRect(), hide))
      return;
    hide();
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    quiet.current = false;
    quietFocus.current = false;
    setEngaged(false);
  };

  const timestamp = pending ? (
    <PendingStatus />
  ) : (
    <ListTooltipTrigger
      label={`${formatFull(message.createdAt, zone)} · #${message.id}`}
      render={
        <time
          className="shrink-0 text-xs leading-4 whitespace-nowrap text-muted-foreground tabular-nums"
          dateTime={new Date(message.createdAt).toISOString()}
          suppressHydrationWarning
        />
      }
    >
      {clock}
    </ListTooltipTrigger>
  );
  const panelAgent = actions.kind === "thread" && author.via !== null;

  return (
    <div
      aria-keyshortcuts={shortcuts || undefined}
      aria-label={label}
      className={cn(
        "group/timeline-row relative flex gap-2.5 rounded-lg px-2 py-1 outline-none pointer-hover:bg-accent pointer-hover:[--row-bg:var(--accent)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[grouped=true]:py-0.5",
        tools && "bg-accent [--row-bg:var(--accent)]",
        mentioned &&
          "rounded-s-none bg-warning/5 py-1.5 [--row-bg:color-mix(in_oklab,var(--warning)_5%,var(--background))] shadow-[inset_2px_0_0_var(--warning)] pointer-hover:bg-warning/5 pointer-hover:[--row-bg:color-mix(in_oklab,var(--warning)_5%,var(--background))] rtl:shadow-[inset_-2px_0_0_var(--warning)] data-[grouped=true]:py-1.5 dark:bg-warning/10 dark:[--row-bg:color-mix(in_oklab,var(--warning)_10%,var(--background))] dark:pointer-hover:bg-warning/10 dark:pointer-hover:[--row-bg:color-mix(in_oklab,var(--warning)_10%,var(--background))]",
        selected &&
          !mentioned &&
          "rounded-[10px] bg-selection-surface [--row-bg:var(--selection-surface)] pointer-hover:bg-selection-surface pointer-hover:[--row-bg:var(--selection-surface)]",
        hideBody && "py-0 data-[grouped=true]:py-0",
        first && FIRST_ROW_ROOM_CLASS,
        // In the panel the text ends at the panel's 16px right inset, with the divider and composer.
        actions.kind === "thread" && "pe-0",
        flash && "animate-message-flash",
        // The always-visible touch menu button still needs its lane.
        actions.coarsePointer && settled && "pe-11",
      )}
      data-engaged={tools ? "" : undefined}
      // The opening post's toolbar stays on its top edge (toolbar-place.ts FIRST_ROW_ATTRIBUTE).
      data-first-row={first ? "" : undefined}
      data-grouped={grouped}
      data-row-id={message.id}
      data-timeline-row=""
      onBlur={onBlur}
      onFocus={(event) => {
        if (returningFocus.current && event.target !== event.currentTarget) {
          event.currentTarget.focus({ preventScroll: true });
          return;
        }
        if (!quiet.current) setEngaged(true);
        else if (event.target === event.currentTarget) quietFocus.current = true;
      }}
      onKeyDown={onKeyDown}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch") return;
        quiet.current = false;
        lastPoint.current = { x: event.clientX, y: event.clientY };
        // Back from the way to its own toolbar, which it kept meanwhile.
        if (reached(event.currentTarget)) return;
        // The list scrolled this row under a resting pointer: hover only, until the pointer moves
        // or the scroll settles.
        if (enteredByScroll(event)) waitForSettle();
        else engage(event.currentTarget);
      }}
      onPointerLeave={onPointerLeave}
      onPointerMove={(event) => {
        if (event.pointerType === "touch") return;
        lastPoint.current = { x: event.clientX, y: event.clientY };
        if (engaged || quiet.current || editing) return;
        if (enteredByScroll(event)) waitForSettle();
        else engage(event.currentTarget);
      }}
      ref={row}
      role="article"
      tabIndex={tabStop ? 0 : -1}
    >
      {hideBody ? null : (
        <div className="w-8 shrink-0">
          {grouped ? (
            pending ? (
              <PendingGutter />
            ) : (
              <time
                className="pointer-events-none absolute start-2 top-[4.5px] w-8 text-end text-xs leading-4 text-muted-foreground tabular-nums opacity-0 group-pointer-hover/timeline-row:opacity-100 group-focus-within/timeline-row:opacity-100"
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
      )}
      {/* Its tooltips open away from the toolbar (toolbar-place.ts rowTooltipSide). */}
      <ListTooltipPlacement value={{ side: rowTooltipSide(place) }}>
        <div className="@container/message min-w-0 flex-1">
          {grouped || deleted || hideBody ? null : (
            <ListTooltipPlacement value={nameTip}>
              <div className="flex min-w-0 items-baseline gap-2 leading-tight" data-row-header="">
                {panelAgent ? (
                  // One line: "via …" truncates first. The agent name never shrinks (even a sub-pixel
                  // shrink ellipsizes it); a very long one is capped and truncates on its own.
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <ActorName
                      actor={message.author.actor}
                      showVia={false}
                      className="max-w-[45%] shrink-0 items-baseline text-sm leading-5 font-semibold"
                    />
                    <span aria-hidden className="shrink-0 text-xs leading-4 text-muted-foreground">
                      ·
                    </span>
                    <ListTooltipTrigger
                      label={
                        namesLoading(actions.names)
                          ? `${author.name} (agent)`
                          : `${author.name} (agent) via ${author.via}`
                      }
                      render={
                        <span
                          tabIndex={0}
                          className="min-w-0 shrink-[1000] truncate rounded-sm text-xs leading-4 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                      }
                    >
                      via{" "}
                      {nameText(actions.names, message.author.actor, { part: "via", short: true })}
                    </ListTooltipTrigger>
                    <span aria-hidden className="shrink-0 text-xs leading-4 text-muted-foreground">
                      ·
                    </span>
                    {timestamp}
                  </span>
                ) : (
                  <>
                    <ActorName
                      actor={message.author.actor}
                      className="text-sm leading-5 font-semibold"
                    />
                    {timestamp}
                  </>
                )}
                {message.editedAt && !editing ? <EditedMark at={message.editedAt} /> : null}
              </div>
            </ListTooltipPlacement>
          )}
          {deleted ? (
            <DeletedBody />
          ) : editing ? (
            <MessageEditor message={message} onDone={actions.stopEditing} />
          ) : hideBody ? null : (
            <div className={cn("text-sm", pending && PENDING_BODY_CLASS)} data-code-place={byline}>
              {collapsible ? (
                <CollapsibleBody>
                  <MessageText
                    className="chat-markdown text-sm leading-5 text-foreground/90"
                    me={actions.me.actor}
                    text={message.text}
                  />
                </CollapsibleBody>
              ) : (
                <MessageText
                  className="chat-markdown text-sm leading-5 text-foreground/90"
                  me={actions.me.actor}
                  text={message.text}
                />
              )}
              {grouped && message.editedAt ? <EditedMark at={message.editedAt} /> : null}
            </div>
          )}
          {/* Outside CollapsibleBody, so "Show more" never hides a long opening post's files.
            While the message is edited, its files show as chips in the editor's tray. */}
          {files.length > 0 && !hideBody && !editing ? (
            <AttachmentList
              message={message}
              messageLink={pending ? undefined : () => actions.linkTo(message)}
            />
          ) : null}
          {!deleted && !hideBody && visibleLabels(message.labels).length > 0 ? (
            <LabelChips className="mt-1" labels={message.labels} />
          ) : null}
          {deleted ? null : (
            <Reactions className={collapsible ? "mt-1.5" : undefined} message={message} />
          )}
        </div>
      </ListTooltipPlacement>
      {tools ? (
        <MessageToolbar
          message={message}
          onMarkedUnread={onMarkedUnread}
          onPopupChange={onPopupChange}
          place={place}
          ref={placeToolbar}
        />
      ) : null}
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
