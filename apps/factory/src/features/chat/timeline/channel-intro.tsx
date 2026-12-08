// An empty channel: who made it, when, and how to start its first discussion.
// After t3code@cba2f06 apps/web/src/components/GitActionsControl.tsx (heading type) and
// apps/web/src/components/settings/ProjectsSettings.tsx (subline type).
import { ActorName } from "~/components/actor-name";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { formatDay, useTimeZone } from "~/lib/time";

export function ChannelIntro({
  channel,
  createdBy,
  createdAt,
  visibility,
}: {
  channel: string;
  createdBy: string | null;
  createdAt: number;
  /** A private channel shows a lock instead of "#". */
  visibility?: "public" | "private";
}) {
  const zone = useTimeZone();
  return (
    <div>
      <h2 className="text-sm font-semibold text-foreground">
        This is the start of{" "}
        <span className="whitespace-nowrap">
          {visibility === "private" ? (
            <>
              <ChannelIcon
                visibility="private"
                className="inline size-3.5 align-[-2px] text-muted-foreground"
              />{" "}
            </>
          ) : (
            "#"
          )}
          {channel}
        </span>
      </h2>
      <p className="mt-1 text-sm text-muted-foreground" suppressHydrationWarning>
        {createdBy ? (
          <>
            <ActorName actor={createdBy} className="font-medium text-foreground" /> made this
            channel{" "}
          </>
        ) : (
          "This channel was made "
        )}
        {formatDay(createdAt, zone).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}. Use
        New thread to start the first discussion.
      </p>
    </div>
  );
}
