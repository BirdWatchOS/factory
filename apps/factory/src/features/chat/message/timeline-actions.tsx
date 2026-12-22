import { useQueryClient } from "@tanstack/react-query";
// Everything a message row can do, created once per timeline instead of once per row: the
// optimistic writes, the editing state, links, and the two dialogs (delete and labels), which
// render once here and open for whichever row asked. When a dialog closes, focus goes back to
// the row it was opened from (or the row now in its place), because the toolbar button that
// opened it is gone by then.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { visibleLabels } from "~/components/label-chips";
import { appOrigin } from "~/components/message-text";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { isPendingId, type ThreadData } from "~/data/optimistic";
import { deleteMessageTitle } from "./delete-title";
import { q, type Me } from "~/data/queries";
import { useEditingStore } from "~/features/chat/composer/editing-store";
import { useMessageMutations } from "~/features/chat/mutations";
import { useActorNames } from "~/features/chat/queries";
import { actorParts, type MessageView } from "~/lib/board";
import { taskHeading } from "~/features/tasks/task-title";
import { useNavigate } from "~/lib/router";
import { messageAddress, taskSearch, threadSearch } from "~/lib/navigation";

/** What the reader may do in this channel or thread (channelInfo.rights, thread.rights). */
export interface TimelineRights {
  post: boolean;
  react: boolean;
  label: boolean;
  manage: boolean;
}

/** Where the rows are shown: the channel's timeline, or the thread panel. */
export type TimelineKind = "channel" | "thread";

export interface TimelineActions {
  board: string;
  /** The conversation's channel path. */
  channel: string | null;
  me: Me;
  rights: TimelineRights;
  kind: TimelineKind;
  /** A touch screen: rows show an always-visible "More actions" button instead of hover tools. */
  coarsePointer: boolean;
  /** Display names by actor, for headers and tooltips. */
  names: ReadonlyMap<string, string>;
  /** The message being edited in place, if any. */
  editingId: string | null;
  /** Adds the reader's reaction, or takes it back if they already reacted with it. */
  react: (message: MessageView, emoji: string) => void;
  /** Whether the reader reacted to `message` with `emoji` (a glyph or a stored name). */
  reacted: (message: MessageView, emoji: string) => boolean;
  canReact: (message: MessageView) => boolean;
  canEdit: (message: MessageView) => boolean;
  canDelete: (message: MessageView) => boolean;
  /** The message's address, for "Copy link". */
  linkTo: (message: MessageView) => string;
  /** The text as people read it (mentions as @name), for "Copy text". */
  plainText: (message: MessageView) => string;
  openThread: (message: MessageView) => void;
  startEditing: (message: MessageView) => void;
  stopEditing: () => void;
  /** `origin`: an element in the row that asked, so focus can return to the row afterwards. */
  requestDelete: (message: MessageView, origin?: HTMLElement | null) => void;
  requestLabels: (message: MessageView, origin?: HTMLElement | null) => void;
  /** "Mark unread from here"; null where the view does not offer it. */
  markUnread: ((message: MessageView) => void) | null;
}

const TimelineActionsContext = createContext<TimelineActions | null>(null);

export function useTimelineActions(): TimelineActions {
  const actions = use(TimelineActionsContext);
  if (!actions) throw new Error("useTimelineActions() needs a TimelineActionsProvider.");
  return actions;
}

/** "user:toan+claude" in a message's text becomes "@claude". */
function mentionsAsNames(text: string): string {
  return text.replace(
    /@\[([^\]\s]{1,120})\]/g,
    (_match, actor: string) => `@${actorParts(actor).name}`,
  );
}

export function isOwn(message: MessageView, me: Me): boolean {
  return message.author.actor === me.actor || message.author.principal === me.principal;
}

function settled(message: MessageView): boolean {
  return !isPendingId(message.id) && !message.deleted;
}

/** Where focus returns after a dialog: the row's message, its list, and its place in the list. */
interface RowSpot {
  id: string;
  list: Element;
  index: number;
}

function rowSpot(id: string, origin: HTMLElement | null | undefined): RowSpot | null {
  const row = origin?.closest<HTMLElement>("[data-timeline-row]");
  const list = row?.closest("[data-timeline-rows]");
  if (!row || !list) return null;
  return { id, list, index: Array.from(list.querySelectorAll("[data-timeline-row]")).indexOf(row) };
}

/**
 * Focuses the row again, or the row that took its place when it is gone (a deleted message
 * without replies leaves the channel), once the dialog has left the page.
 */
function focusRowSpot(spot: RowSpot) {
  requestAnimationFrame(() => {
    if (!spot.list.isConnected) return;
    const rows = Array.from(spot.list.querySelectorAll<HTMLElement>("[data-timeline-row]"));
    const row =
      rows.find((element) => element.dataset.rowId === spot.id) ??
      rows[Math.min(spot.index, rows.length - 1)];
    row?.focus({ preventScroll: true });
  });
}

/**
 * Renders nothing; calls `onGone` when the dialog around it unmounts, which happens once its
 * closing animation ends. Base UI hands focus back at that moment, so this runs right after.
 */
function OnDialogGone({ onGone }: { onGone: () => void }) {
  const gone = useStableCallback(onGone);
  useEffect(() => gone, [gone]);
  return null;
}

export function TimelineActionsProvider({
  board,
  channel,
  me,
  rights,
  kind,
  onMarkUnread,
  linkTo,
  children,
}: {
  board: string;
  channel: string | null;
  me: Me;
  rights: TimelineRights;
  kind: TimelineKind;
  onMarkUnread?: (message: MessageView) => void;
  /** A message's address for "Copy link", when it is not on a working board (direct messages). */
  linkTo?: (message: MessageView) => string;
  children: ReactNode;
}) {
  // The actions must stay the same object while the timeline scrolls: a new one renders every
  // row again (hundreds in a long thread) on each step. So what the caller passes is narrowed to
  // values that only change when they mean something new: the rights as their four answers, and
  // the callbacks through stable functions, so an inline object or arrow can't break it.
  const { post, react: mayReact, label: mayLabel, manage } = rights;
  const steadyRights: TimelineRights = { post, react: mayReact, label: mayLabel, manage };
  const link = useStableCallback((message: MessageView) =>
    linkTo ? linkTo(message) : messageAddress(appOrigin(), board, message),
  );
  const offersMarkUnread = onMarkUnread !== undefined;
  const markUnread = useStableCallback((message: MessageView) => onMarkUnread?.(message));
  const mutations = useMessageMutations(me);
  const editingId = useEditingStore((state) => state.editingId);
  const startEditing = useEditingStore((state) => state.startEditing);
  const stopEditing = useEditingStore((state) => state.stopEditing);
  const names = useActorNames();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<MessageView | null>(null);
  const [labelling, setLabelling] = useState<MessageView | null>(null);
  // The row a dialog was opened from, then (once it starts closing) the row to focus when it is
  // gone. Two steps, so a dialog that mounts twice in development never moves focus early.
  const openedFrom = useRef<RowSpot | null>(null);
  const returnTo = useRef<RowSpot | null>(null);
  const closeDialog = (close: () => void) => {
    returnTo.current = openedFrom.current;
    openedFrom.current = null;
    close();
  };
  const onDialogGone = () => {
    const spot = returnTo.current;
    returnTo.current = null;
    if (spot) focusRowSpot(spot);
  };

  const reacted = (message: MessageView, emoji: string) => {
    const glyphs = message.reactionGlyphs ?? {};
    return Object.entries(message.reactions).some(
      ([key, actors]) => (key === emoji || glyphs[key] === emoji) && actors.includes(me.actor),
    );
  };

  const actions: TimelineActions = {
    board,
    channel,
    me,
    rights: steadyRights,
    kind,
    coarsePointer,
    names,
    editingId,
    react: (message, emoji) => {
      if (!settled(message) || !mayReact) return;
      mutations.react({ board, id: message.id, emoji, remove: reacted(message, emoji) });
    },
    reacted,
    canReact: (message) => mayReact && settled(message),
    // A titled task's description is edited in place in the task panel (D153), not as a
    // message. An old task whose title is its text's first line keeps "Edit message".
    canEdit: (message) =>
      settled(message) &&
      isOwn(message, me) &&
      !(message.task && message.re === null && !taskHeading(message).legacy),
    canDelete: (message) => settled(message) && (isOwn(message, me) || manage),
    linkTo: link,
    plainText: (message) => mentionsAsNames(message.text),
    openThread: (message) =>
      void navigate({
        to: ".",
        search: (message.channel === null ? taskSearch : threadSearch)(message.re ?? message.id),
      }),
    startEditing: (message) => startEditing(message.id),
    stopEditing,
    requestDelete: (message, origin) => {
      openedFrom.current = rowSpot(message.id, origin);
      setDeleting(message);
    },
    requestLabels: (message, origin) => {
      openedFrom.current = rowSpot(message.id, origin);
      setLabelling(message);
    },
    markUnread: offersMarkUnread ? markUnread : null,
  };

  return (
    <TimelineActionsContext value={actions}>
      {children}
      <DeleteMessageDialog
        message={deleting}
        me={me}
        names={names}
        onClose={() => closeDialog(() => setDeleting(null))}
        onConfirm={(message) => mutations.remove({ board, id: message.id })}
        onGone={onDialogGone}
      />
      <LabelsDialog
        // A fresh editor per message, so the draft starts from that message's labels.
        key={labelling?.id ?? "none"}
        message={labelling}
        onClose={() => closeDialog(() => setLabelling(null))}
        onGone={onDialogGone}
        onSave={(message, change) => mutations.labels({ board, id: message.id, ...change })}
      />
    </TimelineActionsContext>
  );
}

function DeleteMessageDialog({
  message,
  me,
  names,
  onClose,
  onConfirm,
  onGone,
}: {
  message: MessageView | null;
  me: Me;
  names: ReadonlyMap<string, string>;
  onClose: () => void;
  onConfirm: (message: MessageView) => void;
  /** The dialog has closed and left the page. */
  onGone: () => void;
}) {
  const queryClient = useQueryClient();
  // Keep the last message while the dialog animates out.
  const [shown, setShown] = useState<MessageView | null>(message);
  if (message && message !== shown) setShown(message);
  const target = message ?? shown;
  if (!target) return null;
  const author = isOwn(target, me)
    ? null
    : (names.get(target.author.actor) ?? actorParts(target.author.actor).name);
  const openTask = target.task && !["completed", "failed", "canceled"].includes(target.task.status);
  const hasReplies =
    (queryClient.getQueryData<ThreadData>(q.thread(target.board, target.id).queryKey)?.replies
      .length ?? 0) > 0;
  return (
    <ConfirmDialog
      confirmLabel="Delete message"
      description={
        openTask
          ? "It disappears for everyone, and its task is canceled. Replies stay."
          : hasReplies
            ? "It disappears for everyone. Its replies stay."
            : "It disappears for everyone."
      }
      onConfirm={() => onConfirm(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={message !== null}
      title={deleteMessageTitle({
        id: target.id,
        author,
        files: target.deleted ? [] : (target.attachments ?? []),
      })}
    >
      <OnDialogGone onGone={onGone} />
    </ConfirmDialog>
  );
}

function LabelsDialog({
  message,
  onClose,
  onGone,
  onSave,
}: {
  message: MessageView | null;
  onClose: () => void;
  /** The dialog has closed and left the page. */
  onGone: () => void;
  onSave: (
    message: MessageView,
    change: { set?: Record<string, string>; unset?: string[] },
  ) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    message ? Object.fromEntries(visibleLabels(message.labels)) : {},
  );
  if (!message) return null;

  const save = () => {
    const before = Object.fromEntries(visibleLabels(message.labels));
    const set: Record<string, string> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (before[key] !== value) set[key] = value;
    }
    const unset = Object.keys(before).filter((key) => !(key in draft));
    if (Object.keys(set).length > 0 || unset.length > 0) {
      onSave(message, {
        ...(Object.keys(set).length > 0 ? { set } : {}),
        ...(unset.length > 0 ? { unset } : {}),
      });
    }
    onClose();
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
    >
      <DialogPopup className="max-w-md">
        <OnDialogGone onGone={onGone} />
        <DialogHeader>
          <DialogTitle>Labels on #{message.id}</DialogTitle>
          <DialogDescription>
            Labels are written key: value, such as kind: bug. Agents and task filters read them.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id="message-labels-form"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <LabelsEditor onChange={setDraft} value={draft} />
          </form>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button form="message-labels-form" type="submit">
            Save labels
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
