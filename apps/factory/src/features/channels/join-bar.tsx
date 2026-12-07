// What stands where the composer would on a channel you are not a member of: "You're viewing
// #eng." with Join channel and Details. Joining shows at once (optimistic), and the composer
// takes its place.
// After t3code@cba2f06 apps/web/src/components/chat/ReadOnlyComposerBar.tsx (the bar in the
// composer lane) and apps/web/src/components/chat/ComposerSurface.tsx (the card around it).
import { ComposerSurface } from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ComposerSurface";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
  ReadOnlyComposerStatus,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/chat/ReadOnlyComposerBar";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useQuery } from "@tanstack/react-query";

import { q } from "~/data/queries";

import { openChannelSettings } from "./channel-dialogs-store";
import { ChannelIcon } from "./channel-icon";
import { useJoinChannel } from "./mutations";

export function JoinChannelBar({ board, path }: { board: string; path: string }) {
  const { data: info } = useQuery(q.channelInfo(board, path));
  const join = useJoinChannel();
  const canJoin = info?.rights.join ?? true;
  return (
    <ComposerSurface.Shell>
      <ComposerSurface.Host>
        <ReadOnlyComposerBar
          actions={
            <div className="flex shrink-0 items-center gap-1.5">
              <Button onClick={() => openChannelSettings(path, "about")} size="sm" variant="ghost">
                Details
              </Button>
              {canJoin ? (
                <Button
                  disabled={join.isPending}
                  onClick={() => join.mutate({ board, path })}
                  size="sm"
                >
                  {join.isPending ? <Spinner className="size-3.5" /> : null}
                  Join channel
                </Button>
              ) : null}
            </div>
          }
        >
          <ReadOnlyComposerLead>
            <ChannelIcon
              className="text-muted-foreground"
              openTo={info?.membership.openTo}
              visibility={info?.membership.visibility}
            />
            <span className="min-w-0 truncate">
              You're viewing <span className="font-semibold">#{path}</span>.
            </span>
          </ReadOnlyComposerLead>
          <ReadOnlyComposerStatus>
            {canJoin ? "Join to post here and keep it in your sidebar." : "A member can add you."}
          </ReadOnlyComposerStatus>
        </ReadOnlyComposerBar>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
