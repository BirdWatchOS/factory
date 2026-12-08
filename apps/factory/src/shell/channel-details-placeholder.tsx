// The Details panel until channel settings are built: the channel's name, who made it and when,
// and its activity. right-panel.tsx shows features/channels/channel-details-panel.tsx instead
// when that file exists.
// After t3code@cba2f06 apps/web/src/components/chat/PanelLayoutControls.tsx (stock panel controls).
import { PanelHeader } from "~/shell/panel-header";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useSuspenseQuery } from "@tanstack/react-query";
import { XIcon } from "lucide-react";

import { ActorName } from "~/components/actor-name";
import { RelativeTime } from "~/components/time";
import { q } from "~/data/queries";
import { formatFull, useTimeZone } from "~/lib/time";

import type { ChannelDetailsPanelProps } from "./shell-context";
import { SHORTCUTS, shortcutText, useIsMac } from "./shortcuts";

export function ChannelDetailsPlaceholder({ board, path, onClose }: ChannelDetailsPanelProps) {
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  const zone = useTimeZone();
  const mac = useIsMac();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader>
        <h2 className="min-w-0 flex-1 truncate font-semibold text-sm">
          <span className="text-muted-foreground">#</span>
          {path}
        </h2>
        <SharedTooltipTrigger
          label={
            <span className="flex items-center gap-2">
              Close panel <Kbd>{shortcutText(SHORTCUTS.escape.keys, mac)}</Kbd>
            </span>
          }
          render={
            <Button
              aria-label="Close panel"
              onClick={onClose}
              size="icon-sm"
              variant="ghost-muted"
            />
          }
        >
          <XIcon aria-hidden className="size-4" />
        </SharedTooltipTrigger>
      </PanelHeader>
      <div className="header-scroll-fade min-h-0 flex-1 overflow-y-auto p-4">
        {info ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-3 text-sm">
            <dt className="text-muted-foreground">Created</dt>
            <dd>{formatFull(info.createdAt, zone)}</dd>
            <dt className="text-muted-foreground">Created by</dt>
            <dd>
              <ActorName actor={info.createdBy} className="font-normal" />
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
