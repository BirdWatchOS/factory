// A lock marks private channels and channels visible only to a private parent’s members.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { HashIcon, LockIcon } from "lucide-react";

export function ChannelIcon({
  visibility,
  openTo,
  className,
}: {
  visibility?: "public" | "private" | undefined;
  kind?: "everyone" | "members" | undefined;
  /** The private channel above this one, when only its members can see this one. */
  openTo?: string | null | undefined;
  className?: string | undefined;
}) {
  if (visibility === "private" || openTo) {
    return (
      <>
        <LockIcon aria-hidden className={cn("size-3.5 shrink-0", className)} />
        <span className="sr-only">
          {visibility === "private" ? "private" : `private to #${openTo}`}
        </span>
      </>
    );
  }
  return <HashIcon aria-hidden className={cn("size-3.5 shrink-0", className)} />;
}
