// An actor's name as people read it: "toan", or "claude via toan" for an agent.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { actorParts } from "~/lib/board";

export function ActorName({
  actor,
  name,
  showVia = true,
  className,
}: {
  actor: string;
  /** A display name to show instead of the handle in the actor ID, e.g. a person's full name. */
  name?: string | null;
  /** Off where space is tight; the agent's own name stays. */
  showVia?: boolean;
  className?: string;
}) {
  const parts = actorParts(actor);
  return (
    <span className={cn("min-w-0 truncate font-medium text-foreground", className)}>
      {name?.trim() || parts.name}
      {showVia && parts.via && !name ? (
        <span className="font-normal text-muted-foreground"> via {parts.via}</span>
      ) : null}
    </span>
  );
}
