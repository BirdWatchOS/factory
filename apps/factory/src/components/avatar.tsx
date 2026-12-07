// An actor's avatar: the first letter of their name on a tone picked from their actor ID.
// People are round; agents and services are rounded squares, and agents carry a small bot badge.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { BotIcon } from "lucide-react";

import { actorParts } from "~/lib/board";

export type ActorKind = "person" | "agent" | "service";

// Written out in full so Tailwind sees every class. Twelve hues, each light on its own tint.
const TONES = [
  "bg-red-500/12 text-red-700 dark:bg-red-400/16 dark:text-red-300",
  "bg-orange-500/12 text-orange-700 dark:bg-orange-400/16 dark:text-orange-300",
  "bg-amber-500/12 text-amber-700 dark:bg-amber-400/16 dark:text-amber-300",
  "bg-lime-500/12 text-lime-700 dark:bg-lime-400/16 dark:text-lime-300",
  "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/16 dark:text-emerald-300",
  "bg-teal-500/12 text-teal-700 dark:bg-teal-400/16 dark:text-teal-300",
  "bg-cyan-500/12 text-cyan-700 dark:bg-cyan-400/16 dark:text-cyan-300",
  "bg-sky-500/12 text-sky-700 dark:bg-sky-400/16 dark:text-sky-300",
  "bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/16 dark:text-indigo-300",
  "bg-violet-500/12 text-violet-700 dark:bg-violet-400/16 dark:text-violet-300",
  "bg-fuchsia-500/12 text-fuchsia-700 dark:bg-fuchsia-400/16 dark:text-fuchsia-300",
  "bg-rose-500/12 text-rose-700 dark:bg-rose-400/16 dark:text-rose-300",
] as const;

const SIZES = {
  xs: "size-5 text-3xs",
  sm: "size-6 text-2xs",
  md: "size-8 text-xs",
  lg: "size-10 text-sm",
} as const;

export type AvatarSize = keyof typeof SIZES;

/** The same actor ID always gets the same tone (FNV-1a over the ID). */
export function avatarTone(actor: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < actor.length; i++) {
    hash ^= actor.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return TONES[(hash >>> 0) % TONES.length]!;
}

/** "user:toan+claude" is an agent, "service:deploy" a service, anything else a person. */
export function actorKind(actor: string): ActorKind {
  if (actorParts(actor).via) return "agent";
  return actor.startsWith("service:") ? "service" : "person";
}

export function Avatar({
  actor,
  kind = actorKind(actor),
  size = "md",
  label,
  className,
}: {
  actor: string;
  kind?: ActorKind;
  size?: AvatarSize;
  /** Set when the avatar stands alone; without it the avatar is hidden from screen readers. */
  label?: string;
  className?: string;
}) {
  const { name } = actorParts(actor);
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  const square = kind !== "person";
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(
        "relative inline-grid shrink-0 select-none place-items-center font-semibold leading-none",
        SIZES[size],
        square ? "rounded-lg" : "rounded-full",
        avatarTone(actor),
        className,
      )}
      data-slot="avatar"
    >
      {initial}
      {kind === "agent" && (size === "md" || size === "lg") ? (
        <span className="absolute -end-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-background text-muted-foreground ring-2 ring-background">
          <BotIcon className="size-2.5" />
        </span>
      ) : null}
    </span>
  );
}
