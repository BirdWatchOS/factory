// The title and one-line summary at the top of a board page's body, so Tasks, Inbox and Activity
// open the way a channel does (features/chat/timeline/channel-bar.tsx). The type is T3's settings
// heading: after t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (text-base
// semibold title). The breadcrumb in the top bar stays the page's h1; this is its h2.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { ReactNode } from "react";

export function PageHeading({
  title,
  description,
  className,
}: {
  title: ReactNode;
  /** One muted line under the title, such as counts. Leave it out when there is nothing to say. */
  description?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <h2 className="flex h-6 min-w-0 items-center text-base font-semibold">
        <span className="min-w-0 truncate">{title}</span>
      </h2>
      {description ? (
        <p className="mt-0.5 line-clamp-1 text-xs leading-normal text-muted-foreground tabular-nums">
          {description}
        </p>
      ) : null}
    </div>
  );
}
