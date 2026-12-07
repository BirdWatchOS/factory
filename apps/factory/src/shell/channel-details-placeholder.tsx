// The Details panel until channel settings are built: the channel's name, who made it and when,
// and its activity. right-panel.tsx shows features/channels/channel-details-panel.tsx instead
// when that file exists.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useSuspenseQuery } from "@tanstack/react-query";
import { XIcon } from "lucide-react";

import { ActorName } from "~/components/actor-name";
import { RelativeTime } from "~/components/time";
import { q } from "~/data/queries";
import { formatFull, useTimeZone } from "~/lib/time";

import type { ChannelDetailsPanelProps } from "./shell-context";

export function ChannelDetailsPlaceholder({ board, path, onClose }: ChannelDetailsPanelProps) {
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  const zone = useTimeZone();
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Inline, the window's fixed panel toggles sit over this header's end and close it. */}
      <header className="flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-border border-b ps-4 pe-2 [[data-panel-placement=inline]_&]:pe-28">
        <h2 className="min-w-0 flex-1 truncate font-medium text-sm">
          <span className="text-muted-foreground">#</span>
          {path}
        </h2>
        <Button
          aria-label="Close details"
          className="[[data-panel-placement=inline]_&]:hidden"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <XIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {info ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
            <dt className="text-muted-foreground">Created</dt>
            <dd>{formatFull(info.createdAt, zone)}</dd>
            <dt className="text-muted-foreground">Created by</dt>
            <dd>
              <ActorName actor={info.createdBy} />
            </dd>
            <dt className="text-muted-foreground">Threads</dt>
            <dd className="tabular-nums">{info.threadCount}</dd>
            <dt className="text-muted-foreground">Last activity</dt>
            <dd>
              <RelativeTime at={info.lastActivityAt} />
            </dd>
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">
            This channel was not found. It may have been removed.
          </p>
        )}
      </div>
    </div>
  );
}
