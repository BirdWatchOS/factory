// The "More" menu on a message: edit, copy, labels, mark unread and delete. On touch screens the
// same menu also carries the reactions and the toolbar's actions, since there is no hover.
// After t3code@cba2f06 apps/web/src/components/chat/MessageCopyButton.tsx (anchored copy toast).
import { anchoredToastManager, toastManager } from "@birdwatch/factory-ui/src/components/toast";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import {
  CopyIcon,
  HashIcon,
  LinkIcon,
  MailIcon,
  MessageSquareTextIcon,
  PencilIcon,
  SmilePlusIcon,
  TagIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactElement, type RefObject, useRef } from "react";

import { errorText, type MessageView } from "~/lib/board";

import { useTimelineActions } from "./timeline-actions";

/** The three reactions on every message's toolbar. */
export const QUICK_REACTIONS = [
  { emoji: "👍", label: "thumbs up" },
  { emoji: "👀", label: "eyes" },
  { emoji: "✅", label: "check mark" },
] as const;

/** Copies text and says so next to `anchor` (or in a toast when it is gone). */
export async function copyWithToast(text: string, anchor: HTMLElement | null): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    if (anchor?.isConnected) {
      anchoredToastManager.add({
        title: "Copied",
        timeout: 1000,
        positionerProps: { anchor },
        data: { tooltipStyle: true },
      });
    } else {
      toastManager.add({ type: "success", title: "Copied" });
    }
  } catch (error) {
    toastManager.add({ type: "error", title: "Couldn't copy", description: errorText(error) });
  }
}

/**
 * Focuses `target` as the menu closes, and returns false so Base UI focuses nothing after it.
 * Base UI moves focus to the element finalFocus returns only when it is a tab stop; otherwise to
 * its first tab stop inside. A row is not one (tabIndex -1, outside the list's own tab stop), so
 * its first control would take focus instead: its reaction chip, where Enter or Space would toggle
 * a reaction. A keyboard close shows the focus ring, as Base UI's own return does.
 */
export function returnFocusTo(target: HTMLElement, keyboard: boolean): false {
  const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
  if (keyboard) options.focusVisible = true;
  target.focus(options);
  return false;
}

export function MessageMenu({
  message,
  open,
  onOpenChange,
  trigger,
  anchor,
  touch = false,
  onAddReaction,
  onMarkedUnread,
}: {
  message: MessageView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The button that opens it, as Base UI's render prop takes it. */
  trigger: ReactElement;
  /** Where the "Copied" confirmation shows; also the row a dialog returns focus to. */
  anchor: RefObject<HTMLElement | null>;
  /** The touch version, with reactions and the toolbar's actions at the top. */
  touch?: boolean;
  /** Touch only: opens the emoji picker. */
  onAddReaction?: () => void;
  /**
   * After "Mark unread from here": the element focus goes to when the menu closes (the row),
   * instead of the button that opened it, so the row's toolbar does not stay over the new "New"
   * label. The menu focuses it itself (returnFocusTo).
   */
  onMarkedUnread?: () => HTMLElement | null;
}) {
  const actions = useTimelineActions();
  const canReact = actions.canReact(message);
  const canEdit = actions.canEdit(message);
  const canDelete = actions.canDelete(message);
  const canLabel = actions.rights.label && !message.deleted;
  const showReply = actions.kind === "channel" && message.re === null;
  const markUnread = actions.markUnread;
  // Where focus goes once the menu closes after Mark unread; undefined for every other close.
  const focusAfter = useRef<HTMLElement | null | undefined>(undefined);

  return (
    <Menu onOpenChange={onOpenChange} open={open}>
      <MenuTrigger render={trigger} />
      <MenuPopup
        align="end"
        className="min-w-52"
        finalFocus={(closeType) => {
          const target = focusAfter.current;
          focusAfter.current = undefined;
          return target ? returnFocusTo(target, closeType === "keyboard") : true;
        }}
      >
        {touch && canReact ? (
          <>
            <div className="flex items-center gap-1 px-1 pb-1">
              {QUICK_REACTIONS.map((quick) => (
                <MenuItem
                  aria-label={`React with ${quick.label}`}
                  className="w-10 justify-center"
                  density="touch"
                  key={quick.emoji}
                  onClick={() => actions.react(message, quick.emoji)}
                >
                  <span className="font-emoji text-xl">{quick.emoji}</span>
                </MenuItem>
              ))}
            </div>
            {onAddReaction ? (
              <MenuItem onClick={onAddReaction}>
                <SmilePlusIcon aria-hidden="true" />
                Add reaction…
              </MenuItem>
            ) : null}
            <MenuSeparator />
          </>
        ) : null}
        {touch && showReply ? (
          <MenuItem onClick={() => actions.openThread(message)}>
            <MessageSquareTextIcon aria-hidden="true" />
            Reply in thread
          </MenuItem>
        ) : null}
        {canEdit ? (
          <MenuItem onClick={() => actions.startEditing(message)}>
            <PencilIcon aria-hidden="true" />
            Edit message
            <MenuShortcut>E</MenuShortcut>
          </MenuItem>
        ) : null}
        {message.deleted ? null : (
          <MenuItem onClick={() => void copyWithToast(actions.plainText(message), anchor.current)}>
            <CopyIcon aria-hidden="true" />
            Copy text
          </MenuItem>
        )}
        {touch ? (
          <MenuItem onClick={() => void copyWithToast(actions.linkTo(message), anchor.current)}>
            <LinkIcon aria-hidden="true" />
            Copy link
          </MenuItem>
        ) : null}
        <MenuItem onClick={() => void copyWithToast(`#${message.id}`, anchor.current)}>
          <HashIcon aria-hidden="true" />
          Copy ID #{message.id}
        </MenuItem>
        {canLabel ? (
          <MenuItem onClick={() => actions.requestLabels(message, anchor.current)}>
            <TagIcon aria-hidden="true" />
            Labels…
          </MenuItem>
        ) : null}
        {markUnread ? (
          <MenuItem
            onClick={() => {
              markUnread(message);
              focusAfter.current = onMarkedUnread?.();
            }}
          >
            <MailIcon aria-hidden="true" />
            Mark unread from here
          </MenuItem>
        ) : null}
        {canDelete ? (
          <>
            <MenuSeparator />
            <MenuItem
              onClick={() => actions.requestDelete(message, anchor.current)}
              variant="destructive"
            >
              <Trash2Icon aria-hidden="true" />
              Delete message
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
