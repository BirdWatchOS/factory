// Reaction chips under a message: one per emoji with its count, yours highlighted. Clicking a
// chip adds or takes back your reaction at once (optimistic). The tooltip says who reacted. When
// you may not react, the chips stay focusable (aria-disabled) so you can still see who reacted.
// After t3code@cba2f06 apps/web/src/components/ui/shared-tooltip.tsx usage (cheap tooltips on
// many rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { SmilePlusIcon } from "lucide-react";
import { useState } from "react";

import { EmojiPicker } from "~/components/emoji-picker";
import { actorName, type MessageView } from "~/lib/board";

import { useTimelineActions } from "./timeline-actions";

/** One chip: every stored key that shows the same emoji, merged. */
export interface ReactionGroup {
  /** What to send to react with it: the stored name, or the glyph for an unconfirmed one. */
  emoji: string;
  glyph: string | null;
  /** The stored name ("thumbs_up"), when known. */
  name: string | null;
  actors: string[];
}

const NAME = /^[\w+-]+$/;

/** The message's reactions as chips, in the order they were first added. */
export function reactionGroups(
  message: Pick<MessageView, "reactions" | "reactionGlyphs">,
): ReactionGroup[] {
  const groups = new Map<string, ReactionGroup>();
  for (const [key, actors] of Object.entries(message.reactions)) {
    if (actors.length === 0) continue;
    const isName = NAME.test(key);
    const glyph = message.reactionGlyphs?.[key] ?? (isName ? null : key);
    const id = glyph ?? key;
    const group = groups.get(id);
    if (group) {
      for (const actor of actors) if (!group.actors.includes(actor)) group.actors.push(actor);
      if (isName) {
        group.name = key;
        group.emoji = key;
      }
    } else {
      groups.set(id, { emoji: key, glyph, name: isName ? key : null, actors: [...actors] });
    }
  }
  return [...groups.values()];
}

/** "toan, ana and claude via toan", with "You" for the reader and the rest counted past 8. */
export function reactorsText(
  actors: readonly string[],
  me: string,
  names: ReadonlyMap<string, string>,
): string {
  const ordered = actors.includes(me) ? [me, ...actors.filter((a) => a !== me)] : [...actors];
  const shown = ordered
    .slice(0, 8)
    .map((actor) => (actor === me ? "You" : (names.get(actor) ?? actorName(actor))));
  const rest = ordered.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} and ${rest} ${rest === 1 ? "other" : "others"}`;
  if (shown.length <= 1) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

function spokenName(group: ReactionGroup): string {
  return group.name ? group.name.replaceAll("_", " ") : (group.glyph ?? group.emoji);
}

export function Reactions({ message, className }: { message: MessageView; className?: string }) {
  const actions = useTimelineActions();
  const [pickerOpen, setPickerOpen] = useState(false);
  const groups = reactionGroups(message);
  if (groups.length === 0) return null;
  const canReact = actions.canReact(message);
  const me = actions.me.actor;

  return (
    <div className={cn("mt-1.5 flex flex-wrap items-center gap-1", className)}>
      {groups.map((group) => {
        const mine = group.actors.includes(me);
        const count = group.actors.length;
        const who = reactorsText(group.actors, me, actions.names);
        const shownName = group.name ? `:${group.name}:` : (group.glyph ?? group.emoji);
        return (
          <SharedTooltipTrigger
            key={group.glyph ?? group.emoji}
            label={
              <span className="flex max-w-60 flex-col items-center gap-1 py-1 text-center">
                {group.glyph ? (
                  <span aria-hidden="true" className="font-emoji text-3xl leading-none">
                    {group.glyph}
                  </span>
                ) : null}
                <span>
                  {who} reacted with {shownName}
                </span>
              </span>
            }
            render={
              <button
                aria-label={`${spokenName(group)}, ${count} ${count === 1 ? "reaction" : "reactions"}${mine ? ", including you" : ""}`}
                aria-pressed={mine}
                aria-disabled={canReact ? undefined : true}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default pointer-coarse:h-8",
                  mine
                    ? "border-primary/40 bg-primary/10 text-foreground"
                    : "border-border/70 text-muted-foreground",
                  canReact &&
                    (mine ? "hover:bg-primary/15" : "hover:bg-accent hover:text-foreground"),
                )}
                onClick={() => {
                  if (canReact) actions.react(message, group.emoji);
                }}
                type="button"
              />
            }
          >
            <span aria-hidden="true" className="font-emoji text-[15px] leading-none">
              {group.glyph ?? `:${group.name ?? group.emoji}:`}
            </span>
            <span aria-hidden="true">{count}</span>
          </SharedTooltipTrigger>
        );
      })}
      {canReact ? (
        <EmojiPicker
          onOpenChange={setPickerOpen}
          onPick={(emoji) => actions.react(message, emoji)}
          open={pickerOpen}
          trigger={
            <button
              aria-label="Add reaction"
              className={cn(
                "inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border/70 text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:opacity-100 pointer-coarse:size-8 pointer-coarse:opacity-100",
                pickerOpen && "opacity-100",
              )}
              type="button"
            >
              <SmilePlusIcon aria-hidden="true" className="size-3.5" />
            </button>
          }
        />
      ) : null}
    </div>
  );
}
