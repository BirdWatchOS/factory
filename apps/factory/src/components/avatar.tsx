// An actor's avatar: round initials for people and tinted bot tiles for non-person actors.
// People are round initials, under their profile photo when they have one; agents and services
// share a tinted, rounded-square bot tile and never show a photo.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { BotIcon } from "lucide-react";
import { createContext, type SyntheticEvent, use } from "react";

import { NAMES_LOADING } from "~/features/chat/names-loading";
import { previewUrl } from "~/features/files/file-urls";
import { actorParts } from "~/lib/board";

export type ActorKind = "person" | "agent" | "service";

// Written out in full so Tailwind sees every class. Eight opaque pastels (the 100 shade light, 22%
// of the 400 shade over the page dark), so overlapping avatars in a facepile never blend. The hues
// sit at least 30 degrees apart (red, amber, lime, emerald, cyan, blue, violet, pink), so two
// neighbors in a facepile never read as one color.
const TONES = [
  "bg-red-100 text-red-700 dark:bg-[color-mix(in_oklab,var(--color-red-400)_22%,var(--background))] dark:text-red-300",
  "bg-amber-100 text-amber-700 dark:bg-[color-mix(in_oklab,var(--color-amber-400)_22%,var(--background))] dark:text-amber-300",
  "bg-lime-100 text-lime-700 dark:bg-[color-mix(in_oklab,var(--color-lime-400)_22%,var(--background))] dark:text-lime-300",
  "bg-emerald-100 text-emerald-700 dark:bg-[color-mix(in_oklab,var(--color-emerald-400)_22%,var(--background))] dark:text-emerald-300",
  "bg-cyan-100 text-cyan-700 dark:bg-[color-mix(in_oklab,var(--color-cyan-400)_22%,var(--background))] dark:text-cyan-300",
  "bg-blue-100 text-blue-700 dark:bg-[color-mix(in_oklab,var(--color-blue-400)_22%,var(--background))] dark:text-blue-300",
  "bg-violet-100 text-violet-700 dark:bg-[color-mix(in_oklab,var(--color-violet-400)_22%,var(--background))] dark:text-violet-300",
  "bg-pink-100 text-pink-700 dark:bg-[color-mix(in_oklab,var(--color-pink-400)_22%,var(--background))] dark:text-pink-300",
] as const;

const SIZES = {
  "2xs": "size-4 text-3xs/none",
  xs: "size-5 text-3xs/none",
  sm: "size-6 text-2xs/none",
  md: "size-8 text-xs/none",
  lg: "size-10 text-sm/none",
  xl: "size-16 text-xl/none",
} as const;

export type AvatarSize = keyof typeof SIZES;

function hash(key: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    value ^= key.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/**
 * The same actor ID always gets the same tone (FNV-1a over the ID). The lowest bits of FNV-1a
 * barely change between short IDs such as "user:avery" and "user:kenji", so the tone comes from
 * the middle bits.
 */
export function avatarTone(actor: string): string {
  return TONES[(hash(actor) >>> 10) % TONES.length]!;
}

// Non-person actors use emerald, cyan, blue, violet and pink; warm alerts stay reserved.
const AGENT_TONES = TONES.slice(3);

function agentTone(name: string): string {
  return AGENT_TONES[hash(name) % AGENT_TONES.length]!;
}

/** "user:toan+claude" is an agent, "service:deploy" a service, anything else a person. */
export function actorKind(actor: string): ActorKind {
  if (actorParts(actor).via) return "agent";
  return actor.startsWith("service:") ? "service" : "person";
}

export function avatarShape(kind: ActorKind, _size: AvatarSize): string {
  if (kind === "person") return "rounded-full";
  return "rounded-[25%]";
}

/**
 * Profile photos: the photo's file ID by principal (user:<handle>), from people.photos. The
 * signed-in shell fills it (features/files/photos.tsx); without that provider it is empty, so an
 * avatar shows initials.
 */
export const PhotosContext = createContext<Readonly<Record<string, string>>>({});

/**
 * Display names by actor (useActorNames), so a person's initial is their name's first letter
 * ("Q" for QA Tester), not their handle's ("E" for e2e-qa). The board layout fills it with the
 * board's people (app/(signed-in)/board/[board]/board-layout.tsx). Elsewhere it is empty: an
 * avatar shows the first letter of the `name` its caller passes, or else of the handle.
 */
export const AvatarNamesContext = createContext<ReadonlyMap<string, string> | null>(null);

/**
 * The letter a person's avatar shows: the first of the name its caller passes, else of their
 * display name, else of their handle.
 */
export function avatarInitial(
  actor: string,
  names: ReadonlyMap<string, string> | null,
  displayName?: string,
): string {
  const given = displayName?.trim();
  // While the board's people load, no letter: a handle's first letter would change into the
  // name's.
  if (!given && names === NAMES_LOADING) return "";
  const name = given || names?.get(actor)?.trim() || actorParts(actor).name.trim();
  return Array.from(name)[0]?.toUpperCase() ?? "?";
}

/** The photo a person's avatar shows, or null: agents and services never show one. */
export function photoOf(
  photos: Readonly<Record<string, string>>,
  actor: string,
  kind: ActorKind,
): string | null {
  if (kind !== "person") return null;
  return Object.hasOwn(photos, actor) ? (photos[actor] ?? null) : null;
}

/**
 * A photo's 256 × 256 preview on the session file route: features/files/file-urls.ts previewUrl,
 * with the session's file tag. Cached for a year: a new photo is a new file.
 */
export function photoUrl(id: string): string {
  return previewUrl(id);
}

/** A photo that loaded gets the page's backing, so a transparent photo hides the initials. */
export function photoLoaded(event: Pick<SyntheticEvent<HTMLImageElement>, "currentTarget">): void {
  event.currentTarget.dataset.loaded = "true";
}

/** A photo that failed is hidden, so the initials under it show. */
export function photoFailed(event: Pick<SyntheticEvent<HTMLImageElement>, "currentTarget">): void {
  event.currentTarget.hidden = true;
}

export function Avatar({
  actor,
  kind = actorKind(actor),
  size = "md",
  label,
  displayName,
  className,
}: {
  actor: string;
  kind?: ActorKind;
  size?: AvatarSize;
  /** Set when the avatar stands alone; without it the avatar is hidden from screen readers. */
  label?: string;
  /** The person's display name, when the caller has it: their initial comes from it. */
  displayName?: string;
  className?: string;
}) {
  const { name } = actorParts(actor);
  const bot = kind !== "person";
  const initial = avatarInitial(actor, use(AvatarNamesContext), displayName);
  const photo = photoOf(use(PhotosContext), actor, kind);
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(
        "relative inline-grid shrink-0 select-none place-items-center font-semibold",
        SIZES[size],
        avatarShape(kind, size),
        bot ? agentTone(name) : avatarTone(actor),
        className,
        "leading-none",
      )}
      data-slot="avatar"
    >
      {bot ? (
        <BotIcon aria-hidden="true" className="size-[60%]" strokeWidth={1.75} />
      ) : (
        <span className="[text-box:trim-both_cap_alphabetic]">{initial}</span>
      )}
      {photo ? (
        // Over the initials, which show while it loads and if it fails. The person's name is on
        // the span (or beside it), so the image itself says nothing. No fade: a photo from the
        // cache draws at once.
        <img
          alt=""
          className="absolute inset-0 size-full rounded-[inherit] object-cover ring-1 ring-border/40 data-[loaded=true]:bg-background"
          decoding="async"
          draggable={false}
          key={photo}
          onError={photoFailed}
          onLoad={photoLoaded}
          src={photoUrl(photo)}
        />
      ) : null}
    </span>
  );
}

/**
 * Ringed facepile; earlier faces stay on top within each kind, with bot tiles above people.
 * Faces overlap by 4px (adjacent bots by 2px, or 0px at 16px), with a 2px surface ring, so the
 * covered strip (overlap plus ring) stops short of a wide initial such as "M" and of a bot
 * glyph. Past `max` faces, a "+N" disc follows, touching the last face without overlapping it.
 */
export function AvatarStack({
  actors,
  max = 3,
  showOverflow = true,
  size = "xs",
  className,
}: {
  actors: readonly string[];
  max?: number;
  /** Hide when the caller already shows a participant count. */
  showOverflow?: boolean;
  size?: AvatarSize;
  className?: string;
}) {
  const visible = actors.slice(0, Math.max(0, max));
  const overflow = actors.length - visible.length;
  return (
    <span aria-hidden="true" className={cn("isolate flex shrink-0 -space-x-1", className)}>
      {visible.map((actor, index) => (
        <span
          className={cn(
            "relative inline-flex shrink-0 bg-(--row-bg,var(--background)) ring-2 ring-(--row-bg,var(--background))",
            avatarShape(actorKind(actor), size),
          )}
          key={actor}
          style={{
            zIndex: visible.length - index + (actorKind(actor) === "person" ? 0 : visible.length),
            // Tailwind 4 space-x uses the preceding face's end margin. Give adjacent bots
            // enough clearance for the full 60% glyph and the preceding face's 2px ring.
            ...(actorKind(actor) !== "person" &&
            visible[index + 1] !== undefined &&
            actorKind(visible[index + 1]!) !== "person"
              ? { marginInlineEnd: size === "2xs" ? 0 : -2 }
              : {}),
          }}
        >
          <Avatar actor={actor} size={size} />
        </span>
      ))}
      {showOverflow && overflow > 0 ? (
        // Below the last face, so ms-1 cancels the 4px overlap: the face's ring would hide the "+".
        // Two digits widen the disc into a pill.
        <span
          className={cn(
            "relative ms-1 inline-grid shrink-0 place-items-center rounded-full bg-secondary font-semibold text-muted-foreground tabular-nums ring-2 ring-(--row-bg,var(--background))",
            SIZES[size],
            overflow > 9 && "w-auto px-1",
            "leading-none",
          )}
        >
          <span className="[text-box:trim-both_cap_alphabetic]">+{overflow}</span>
        </span>
      ) : null}
    </span>
  );
}
