// What channel screens show when channelInfo is null: the channel was removed, or it is private
// and you are not a member.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

export const NO_ACCESS_TEXT = "You don't have access to this channel, or it was removed.";

export function NoChannelAccess({ className }: { className?: string }) {
  return (
    <p className={cn("px-3 text-muted-foreground text-sm sm:px-4", className)} role="status">
      {NO_ACCESS_TEXT}
    </p>
  );
}
