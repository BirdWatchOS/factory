// The hover toolbar on a message: three quick reactions, the emoji picker, reply in thread, copy
// link, and the "More" menu. Rows mount it only while hovered or focused (or while one of its
// popups is open), so a long channel does not carry hundreds of idle menus.
// After t3code@cba2f06 apps/web/src/components/chat/MessagesTimeline.tsx (row actions) and
// apps/web/src/components/ui/shared-tooltip.tsx.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import {
  SharedTooltipTrigger,
  useSharedTooltip,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "~/lib/router";
import { EllipsisVerticalIcon, LinkIcon, MessageSquareTextIcon, SmilePlusIcon } from "lucide-react";
import { type Ref, useRef, useState } from "react";

import { CopyButton } from "~/components/copy-button";
import { EmojiPicker } from "~/components/emoji-picker";
import type { MessageView } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import { MessageMenu, QUICK_REACTIONS } from "./message-menu";
import { useTimelineActions } from "./timeline-actions";
import {
  FULL_TOOLBAR,
  TOOLBAR_END_PX,
  type ToolbarPlace,
  type ToolbarShape,
} from "./toolbar-place";

/** The class for the named place (toolbar-place.ts); a number is a pixel offset from the row's top. */
export const TOOLBAR_PLACE_CLASS: Record<Exclude<ToolbarPlace, number>, string> = {
  above: "bottom-[calc(100%-2px)]",
  hidden: "invisible top-0",
};

const ADD_REACTION_TIP = { render: () => "Add reaction", contentKey: "add-reaction" } as const;
const MORE_TIP = { render: () => "More actions", contentKey: "more-actions" } as const;

export function MessageToolbar({
  message,
  place = "above",
  shape = FULL_TOOLBAR,
  onPopupChange,
  onMarkedUnread,
  ref,
}: {
  message: MessageView;
  place?: ToolbarPlace;
  /**
   * Its gap from the row's end and the quick reactions it leaves out: fewer only beside an
   * opening post's name line (toolbar-place.ts fitOnNameLine).
   */
  shape?: ToolbarShape;
  /** Whether one of the toolbar's popups is open, so the row keeps it mounted. */
  onPopupChange: (open: boolean) => void;
  /** "Mark unread from here" was chosen: where focus goes when the menu closes. */
  onMarkedUnread?: () => HTMLElement | null;
  /** The row places the toolbar when it mounts (toolbar-place.ts). */
  ref?: Ref<HTMLDivElement>;
}) {
  const actions = useTimelineActions();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const pickerTip = useSharedTooltip(ADD_REACTION_TIP);
  const moreTip = useSharedTooltip(MORE_TIP);
  const canReact = actions.canReact(message);
  const showReply = actions.kind === "channel" && message.re === null;
  const quick = canReact ? QUICK_REACTIONS.slice(0, QUICK_REACTIONS.length - shape.drop) : [];

  const changePicker = (open: boolean) => {
    setPickerOpen(open);
    onPopupChange(open || menuOpen);
  };
  const changeMenu = (open: boolean) => {
    setMenuOpen(open);
    onPopupChange(open || pickerOpen);
  };

  return (
    <div
      aria-label="Message actions"
      className={cn(
        "dropdown-glass absolute end-2 z-10 flex items-center gap-0.5 rounded-lg p-0.5 shadow-sm pointer-coarse:hidden",
        typeof place === "number" ? null : TOOLBAR_PLACE_CLASS[place],
      )}
      // How many quick reactions the whole toolbar has and how many it leaves out, so the row
      // measures its whole width whatever shape it shows (toolbar-place.ts).
      data-reactions={canReact ? QUICK_REACTIONS.length : 0}
      data-reactions-left-out={canReact ? shape.drop : 0}
      ref={ref}
      role="toolbar"
      style={{
        ...(typeof place === "number" ? { top: place } : {}),
        ...(shape.end === TOOLBAR_END_PX ? {} : { insetInlineEnd: shape.end }),
      }}
    >
      {quick.map((reaction) => (
        <SharedTooltipTrigger
          key={reaction.emoji}
          label={`React with ${reaction.label}`}
          render={
            <Button
              aria-label={`React with ${reaction.label}`}
              aria-pressed={actions.reacted(message, reaction.emoji)}
              onClick={() => actions.react(message, reaction.emoji)}
              size="icon-xs"
              type="button"
              variant="ghost-muted"
            />
          }
        >
          <span aria-hidden="true" className="font-emoji text-sm leading-none">
            {reaction.emoji}
          </span>
        </SharedTooltipTrigger>
      ))}
      {canReact ? (
        <EmojiPicker
          align="end"
          onOpenChange={changePicker}
          onPick={(emoji) => actions.react(message, emoji)}
          open={pickerOpen}
          side="top"
          trigger={
            <Button
              {...(pickerTip ?? {})}
              aria-label="Add reaction"
              size="icon-xs"
              type="button"
              variant="ghost-muted"
            >
              <SmilePlusIcon aria-hidden="true" />
            </Button>
          }
        />
      ) : null}
      {showReply ? (
        <SharedTooltipTrigger
          label={
            <span className="inline-flex items-center gap-1.5">
              Reply in thread <Kbd>T</Kbd>
            </span>
          }
          render={
            <Button
              aria-label="Reply in thread"
              render={<Link search={threadSearch(message.id)} to="." />}
              size="icon-xs"
              variant="ghost-muted"
            />
          }
        >
          <MessageSquareTextIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      ) : null}
      <CopyButton icon={LinkIcon} label="Copy link" value={() => actions.linkTo(message)} />
      <MessageMenu
        anchor={moreRef}
        message={message}
        onOpenChange={changeMenu}
        {...(onMarkedUnread ? { onMarkedUnread } : {})}
        open={menuOpen}
        trigger={
          <Button
            {...(moreTip ?? {})}
            aria-label="More actions"
            ref={moreRef}
            size="icon-xs"
            type="button"
            variant="ghost-muted"
          >
            <EllipsisVerticalIcon aria-hidden="true" />
          </Button>
        }
      />
    </div>
  );
}
