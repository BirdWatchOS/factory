// The thread panel's header: "Thread" and its channel, then copy link and close. Below the sm
// breakpoint the panel fills the screen, so a back arrow leads back to the channel. When the
// panel sits inline, the window's fixed panel toggle already closes it at the top right, so the
// header leaves room for those controls and hides its own close button.
// After t3code@cba2f06 apps/web/src/components/WorkspacePageHeader.tsx (topbar height and
// spacing).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, LinkIcon, XIcon } from "lucide-react";
import type { Ref } from "react";

import { CopyButton } from "~/components/copy-button";
import { channelUrl } from "~/features/chat/channel-header";

export function ThreadHeader({
  board,
  channel,
  root,
  headingId,
  headingRef,
  onClose,
}: {
  board: string;
  /** The thread's channel, once the thread has loaded. */
  channel: string | null;
  /** The root message number. */
  root: string;
  headingId: string;
  headingRef?: Ref<HTMLHeadingElement>;
  onClose: () => void;
}) {
  return (
    <header className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 ps-4 pe-2 [[data-panel-placement=inline]_&]:pe-28">
      {channel ? (
        <Button
          aria-label={`Back to # ${channel}`}
          className="-ms-2 sm:hidden"
          onClick={onClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <ArrowLeftIcon aria-hidden="true" />
        </Button>
      ) : null}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h2
          className="shrink-0 font-medium text-sm outline-none"
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
        >
          Thread
        </h2>
        {channel ? (
          <Link
            className="min-w-0 truncate rounded-sm text-muted-foreground text-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            params={{ board, _splat: channel }}
            search={(prev) => ({ ...prev })}
            to="/board/$board/c/$"
          >
            # {channel}
          </Link>
        ) : null}
      </div>
      {channel ? (
        <CopyButton
          icon={LinkIcon}
          label="Copy link"
          size="icon-sm"
          value={() => `${channelUrl(board, channel)}?thread=${encodeURIComponent(root)}`}
          variant="ghost"
        />
      ) : null}
      <SharedTooltipTrigger
        label="Close thread (Esc)"
        render={
          <Button
            aria-label="Close thread"
            className="[[data-panel-placement=inline]_&]:hidden"
            onClick={onClose}
            size="icon-sm"
            type="button"
            variant="ghost"
          />
        }
      >
        <XIcon aria-hidden="true" />
      </SharedTooltipTrigger>
    </header>
  );
}
