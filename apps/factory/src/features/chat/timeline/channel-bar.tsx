// Channel facts and members in the content lane; the primary action lives in the top bar.
// After t3code@cba2f06 apps/web/src/components/ChatView.tsx (shared content lane) and
// apps/web/src/components/chat/ChatHeader.tsx (compact top-bar actions).
// After t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (name and description type).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { PlusIcon } from "lucide-react";
import { type RefObject, useRef } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { DescriptionText } from "~/components/message-text";
import { type ChannelInfo, useMe } from "~/data/queries";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { useJoinChannel } from "~/features/channels/mutations";
import { channelPostGate } from "~/features/channels/post-gate";
import { ChannelMembersButton } from "~/features/chat/channel-header";
import { NewThreadDialog } from "~/features/chat/new-thread-dialog";
import { focusInTaskPanel } from "~/features/tasks/task-keys";
import { keyboardBusy } from "~/features/tasks/list-keys";
import { NEW_THREAD_SHORTCUT } from "~/shell/shortcuts";

import { TIMELINE_GUTTER, TIMELINE_LANE } from "./channel-timeline";

type ChannelBarProps = {
  board: string;
  channel: string;
  info: NonNullable<ChannelInfo>;
  creating: boolean;
  setCreating: (open: boolean) => void;
  /** Where focus goes when the New thread dialog closes: the button that opened it. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export function ChannelPrimaryAction({
  board,
  channel,
  info,
  creating,
  setCreating,
  returnFocusRef,
}: ChannelBarProps) {
  const join = useJoinChannel();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { mustJoin, canPost } = channelPostGate(info);
  // Opened here or with C: closing the dialog returns focus to this button.
  const openNewThread = () => {
    if (returnFocusRef) returnFocusRef.current = buttonRef.current;
    setCreating(true);
  };
  useHotkeys(NEW_THREAD_SHORTCUT.hotkey, openNewThread, {
    preventDefault: true,
    enabled: canPost && !creating,
    // In an open task panel, C makes a new task (features/tasks/task-keys.ts).
    ignoreEventWhen: () => keyboardBusy() || focusInTaskPanel(),
  });
  if (mustJoin ? !info.rights.join : !canPost) return null;
  return (
    <SharedTooltipTrigger
      label={
        mustJoin ? (
          `Join #${channel} to post here and keep it in your sidebar`
        ) : (
          <span className="flex items-center gap-2">
            New thread <Kbd>C</Kbd>
          </span>
        )
      }
      render={
        <Button
          ref={buttonRef}
          aria-label={mustJoin ? "Join channel" : "New thread"}
          aria-disabled={(mustJoin && join.isPending) || undefined}
          variant={mustJoin ? "outline" : "default"}
          onClick={() => {
            if (mustJoin) {
              if (!join.isPending) join.mutate({ board, path: channel });
            } else {
              openNewThread();
            }
          }}
          size="compact"
          type="button"
        />
      }
    >
      {mustJoin && join.isPending ? <Spinner /> : <PlusIcon aria-hidden="true" />}
      <span className="max-sm:sr-only">{mustJoin ? "Join channel" : "New thread"}</span>
    </SharedTooltipTrigger>
  );
}

export function ChannelBar({
  board,
  channel,
  info,
  creating,
  setCreating,
  returnFocusRef,
}: ChannelBarProps) {
  const me = useMe();
  const description = info.topic?.trim() || info.description?.trim();
  const { membership } = info;
  const publicMembers = membership.kind === "members" && membership.visibility === "public";
  return (
    // The timeline below keeps a stable scrollbar gutter; reserving the same one here keeps this
    // centered lane in line with the cards and the channel intro.
    <div
      className={`${TIMELINE_GUTTER} shrink-0 overflow-hidden scrollbar-thin scrollbar-gutter-stable pt-6`}
    >
      <div className={TIMELINE_LANE}>
        <div className="flex h-6 min-w-0 items-center justify-between gap-4">
          <h2 className="flex min-w-0 items-center gap-1.5 text-base font-semibold">
            {/* The icon says "#" (or private) itself, so the name carries no "#". */}
            <ChannelIcon
              className="size-4 shrink-0 text-muted-foreground"
              visibility={info.membership.visibility}
              openTo={info.membership.openTo}
            />
            <span className="min-w-0 truncate">{channel}</span>
          </h2>
          <div className="-my-0.5 flex shrink-0 items-center">
            <ChannelMembersButton board={board} channel={channel} />
          </div>
        </div>
        {description ? (
          <p className="mt-0.5 line-clamp-1 text-xs leading-normal text-muted-foreground">
            <DescriptionText text={description} me={me.actor} />
          </p>
        ) : null}
        {publicMembers ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {membership.isMember ? "Public · Joined" : "Public"}
          </p>
        ) : null}
      </div>
      <NewThreadDialog
        board={board}
        channel={channel}
        open={creating}
        onOpenChange={setCreating}
        finalFocus={returnFocusRef}
      />
    </div>
  );
}
