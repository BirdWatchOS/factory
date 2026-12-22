// An actor's name as people read it: "Avery Chen", or "codex via Jonas Weber" for an agent.
// It looks up display names itself, so every caller shows the same name and never a raw ID.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import type { ReactNode } from "react";

import { NAMES_LOADING } from "~/features/chat/names-loading";
import { useActorNames } from "~/features/chat/queries";
import { actorParts } from "~/lib/board";

/** A person's display name, or an agent's name and the display name of the person it acts for. */
export function authorDisplay(
  actor: string,
  names: ReadonlyMap<string, string>,
  name?: string | null,
): { name: string; via: string | null } {
  const parts = actorParts(actor);
  const explicit = name?.trim();
  const display = explicit && explicit !== actor ? explicit : null;
  if (parts.via) {
    const principal = actor.slice(0, actor.indexOf("+"));
    return {
      name: display?.split(" via ")[0] || parts.name,
      via: names.get(principal)?.trim() || parts.via,
    };
  }
  return { name: display || names.get(actor)?.trim() || parts.name, via: null };
}

/**
 * The short form of a display name for tight attribution, such as "via Jonas": its first word.
 * People rows carry only a full name and a handle, so this is a display rule, not a given-name
 * field. Show the full name next to it in a tooltip or an accessible label.
 */
export function shortName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? "";
}

/** Whether `names` (useActorNames) is still loading: a name shown now would be the handle. */
export function namesLoading(names: ReadonlyMap<string, string>): boolean {
  return names === NAMES_LOADING;
}

/**
 * An actor's name as plain text, for spots that do not use ActorName: the name, or with
 * `part: "via"` the person an agent acts for, and with `short` only its first word ("via
 * Jonas"). While the board's people load, it waits as ActorName's grey bar, so a handle never
 * shows first and then changes into the name.
 */
export function nameText(
  names: ReadonlyMap<string, string>,
  actor: string,
  { part = "name", short = false }: { part?: "name" | "via"; short?: boolean } = {},
): ReactNode {
  const author = authorDisplay(actor, names);
  const full = part === "via" ? (author.via ?? "") : author.name;
  const text = short ? shortName(full) : full;
  // An agent's own name comes from its handle, so only a person's name, or "via", waits.
  const waits = namesLoading(names) && (part === "via" ? author.via !== null : !author.via);
  if (!waits) return text;
  return (
    <>
      <NamePlaceholder
        className={cn("align-middle", part === "via" || short ? "h-2.5 w-14" : "h-3 w-20")}
      />
      <span className="sr-only">{text}</span>
    </>
  );
}

export const IDENTITY_BADGE_CLASS = "self-center";

export function IdentityBadge({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <Badge variant="secondary" size="sm" className={cn(IDENTITY_BADGE_CLASS, className)}>
      {children}
    </Badge>
  );
}

export function AgentTag({ className }: { className?: string }) {
  return (
    <Badge
      variant="secondary"
      size="sm"
      data-slot="agent-tag"
      className={cn(IDENTITY_BADGE_CLASS, className)}
    >
      Agent
    </Badge>
  );
}

export function ActorName({
  actor,
  name,
  showVia = true,
  compact = false,
  weight = "semibold",
  layout = "inline",
  meta,
  viaSize = "meta",
  className,
}: {
  actor: string;
  /** A display name to show instead of the handle in the actor ID, e.g. a person's full name. */
  name?: string | null;
  /** Off where space is tight; the agent's own name stays. */
  showVia?: boolean;
  /** "inherit" keeps "via …" at the surrounding size, for sentences such as Activity's first line. */
  viaSize?: "meta" | "inherit";
  /** Hide the visible Agent tag while keeping its identity accessible. */
  compact?: boolean;
  weight?: "medium" | "semibold";
  /** Panel agents put their principal and optional clock on a second line. */
  layout?: "inline" | "stacked";
  meta?: ReactNode;
  className?: string;
}) {
  const names = useActorNames();
  const author = authorDisplay(actor, names, name);
  // While the board's people load, the name (or an agent's "via" name) waits as a grey bar, so a
  // handle never shows first and then changes into the name.
  const loading = namesLoading(names);
  const nameLoading = loading && !author.via && !name?.trim();
  const viaLoading = loading && author.via !== null;
  if (nameLoading) {
    return (
      <span className={cn("inline-flex min-w-0 max-w-full align-baseline", className)}>
        <NamePlaceholder className="h-3 w-20 self-center" />
        <span className="sr-only">{author.name}</span>
      </span>
    );
  }
  if (layout === "stacked" && showVia && author.via) {
    return (
      <span className="flex min-w-0 flex-col">
        <ActorName
          actor={actor}
          name={name}
          showVia={false}
          compact={compact}
          weight={weight}
          className={className}
        />
        <span className="flex min-w-0 items-baseline gap-1 text-xs leading-4 font-normal text-muted-foreground">
          <span className="min-w-0 truncate">
            via {viaLoading ? <ViaPlaceholder /> : author.via}
          </span>
          {meta ? (
            <>
              <span aria-hidden="true">·</span>
              {meta}
            </>
          ) : null}
        </span>
      </span>
    );
  }
  const identity = (
    <span
      className={cn(
        "inline-flex min-w-0 max-w-full items-baseline gap-1 whitespace-nowrap align-baseline text-foreground",
        weight === "medium" ? "font-medium" : "font-semibold",
        className,
      )}
    >
      <span className={showVia && author.via ? "shrink-0" : "min-w-0 truncate"}>{author.name}</span>
      {author.via && !compact ? (
        <AgentTag className="shrink-0" />
      ) : author.via ? (
        <span className="sr-only"> (agent)</span>
      ) : null}
      {showVia && author.via ? (
        <span
          className={
            viaSize === "meta"
              ? "min-w-0 truncate text-xs leading-4 font-normal text-muted-foreground"
              : "min-w-0 truncate font-normal text-muted-foreground"
          }
        >
          {" "}
          via {viaLoading ? <ViaPlaceholder /> : author.via}
        </span>
      ) : null}
    </span>
  );
  return author.via ? (
    <SharedTooltipTrigger label={`${author.name} (agent) via ${author.via}`} render={identity} />
  ) : (
    identity
  );
}

/** The person an agent acts for, while the board's people load. */
function ViaPlaceholder() {
  return <NamePlaceholder className="h-2.5 w-14 align-middle" />;
}

/**
 * A name's grey bar, with the Skeleton primitive's look, as a span: names sit inside buttons,
 * links and sentences, where the primitive's div may not go.
 */
function NamePlaceholder({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block rounded-sm bg-muted-foreground/15 motion-safe:animate-skeleton",
        className,
      )}
      data-name-placeholder=""
    />
  );
}
