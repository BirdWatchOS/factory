// The top of a channel once every older message is loaded: what it is, who made it and when.
import { ActorName } from "~/components/actor-name";
import { ChannelIcon } from "~/features/channels/channel-icon";
import { formatDay, useTimeZone } from "~/lib/time";

export function ChannelIntro({
  channel,
  createdBy,
  createdAt,
  empty,
  visibility,
}: {
  channel: string;
  createdBy: string | null;
  createdAt: number;
  /** No messages yet. */
  empty: boolean;
  /** A private channel shows a lock instead of "#". */
  visibility?: "public" | "private";
}) {
  const zone = useTimeZone();
  return (
    <div className="px-2 pt-10 pb-6">
      {/* A card tile, so it stands out on the light canvas as well as on black. */}
      <div
        aria-hidden="true"
        className="mb-3 grid size-12 place-items-center rounded-xl bg-card text-muted-foreground shadow-xs ring-1 ring-border dark:bg-accent"
      >
        <ChannelIcon className="size-6" visibility={visibility ?? "public"} />
      </div>
      <h2 className="font-semibold text-foreground text-xl">
        This is the very beginning of <span className="whitespace-nowrap"># {channel}</span>
      </h2>
      <p className="mt-1 text-muted-foreground text-sm" suppressHydrationWarning>
        {createdBy ? (
          <>
            <ActorName actor={createdBy} className="font-medium text-foreground" /> made this
            channel{" "}
          </>
        ) : (
          "This channel was made "
        )}
        {formatDay(createdAt, zone).replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}.{" "}
        {empty
          ? "Start the first thread below."
          : "Each message starts a thread; replies stay in their thread."}
      </p>
    </div>
  );
}
