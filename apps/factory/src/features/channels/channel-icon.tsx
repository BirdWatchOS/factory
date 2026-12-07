// A channel's icon: a lock for a private channel (or one under a private channel), a hash
// otherwise. The lock carries a hidden "private" for screen readers, so lists read
// "eng, private".
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { HashIcon, LockIcon } from "lucide-react";

export function ChannelIcon({
  visibility,
  openTo,
  className,
}: {
  visibility?: "public" | "private" | undefined;
  /** The private channel above this one, when only its members can see this one. */
  openTo?: string | null | undefined;
  className?: string | undefined;
}) {
  if (visibility === "private" || openTo) {
    return (
      <>
        <LockIcon aria-hidden className={cn("size-4 shrink-0", className)} />
        <span className="sr-only">
          {visibility === "private" ? "private" : `private to #${openTo}`}
        </span>
      </>
    );
  }
  return <HashIcon aria-hidden className={cn("size-4 shrink-0", className)} />;
}
