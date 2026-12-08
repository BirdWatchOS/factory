import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Popover,
  PopoverTrigger,
  PopoverPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import type { ReactNode } from "react";

import { ActorName } from "~/components/actor-name";
import { MessageTitle } from "~/components/message-text";
import { previewSummary } from "~/lib/preview-text";
import { Chip } from "~/components/chip";

import { previewRepeatsSubject } from "./story-text";
import { ActivityTime } from "./activity-time";

export const STORY_LINK =
  "min-w-0 outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-offset-2 focus-visible:after:ring-offset-background";

export function StoryActor({
  actor,
  weight = "medium",
}: {
  actor: string;
  weight?: "medium" | "normal" | "semibold";
}) {
  return (
    <ActorName
      actor={actor}
      weight={weight === "semibold" ? "semibold" : "medium"}
      viaSize="inherit"
      className={cn(
        "text-foreground",
        weight === "semibold"
          ? "font-semibold"
          : weight === "medium"
            ? "font-medium"
            : "font-normal",
      )}
    />
  );
}

/** A preview or chip line under the title: 20px tall, so text and chip lines match. */
const META_LINE =
  "flex min-h-5 min-w-0 items-center gap-2 text-xs leading-4.5 text-muted-foreground";

/** One layout for Activity and Inbox, with a shared timestamp edge and inline disclosure. */
export function StoryRow({
  avatar,
  headline,
  subject,
  title,
  preview,
  me,
  at,
  unread = false,
  selected,
  inboxRoot,
  actions,
  chips = [],
  chipLabels,
  disclosure,
  children,
  className,
}: {
  avatar: ReactNode;
  headline: ReactNode;
  subject: ReactNode;
  title: string;
  preview?: string | null;
  me: string;
  at: number;
  unread?: boolean;
  selected: boolean;
  inboxRoot?: string;
  actions?: ReactNode;
  chips?: readonly ReactNode[];
  /** Plain-text names of the chips, in the same order, for the overflow button's label. */
  chipLabels?: readonly string[];
  disclosure?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const summary =
    preview && !previewRepeatsSubject(preview, title) ? previewSummary(preview) : null;
  const overflowLabels = chipLabels?.slice(2);
  const chipLine =
    chips.length > 0 ? (
      <div className="relative z-10 flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden [&>*]:min-w-0 [&>*:not([data-slot=popover-trigger])]:shrink [&_[data-slot=badge]]:max-w-full">
        {chips.slice(0, 2)}
        {chips.length > 2 ? (
          <Popover>
            <PopoverTrigger
              render={
                <Chip size="sm" className="relative z-10" render={<button type="button" />} />
              }
              aria-label={`${chips.length - 2} more${overflowLabels?.length ? `: ${overflowLabels.join(", ")}` : ""}`}
            >
              +{chips.length - 2}
            </PopoverTrigger>
            <PopoverPopup align="start">
              <div className="flex max-w-72 flex-wrap gap-1.5">{chips.slice(2)}</div>
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>
    ) : null;
  return (
    <article
      aria-current={selected ? "true" : undefined}
      className={cn(
        "group/story relative -mx-3 flex items-baseline gap-3 rounded-lg px-3 hover:bg-accent has-[:focus-visible]:bg-accent",
        inboxRoot ? "py-3" : "py-2",
        selected &&
          "bg-(--selection-surface) hover:bg-(--selection-surface) has-[:focus-visible]:bg-(--selection-surface)",
        className,
      )}
      data-inbox-root={inboxRoot}
    >
      <div className={cn("relative flex shrink-0 self-start", inboxRoot ? "w-9 ps-3" : "w-6")}>
        {inboxRoot && unread ? (
          // The fixed 12px gutter centers the unread dot beside the 24px avatar.
          <span
            aria-hidden="true"
            className="absolute start-0.5 top-1/2 -translate-y-1/2 size-2 rounded-full bg-primary"
          />
        ) : null}
        {avatar}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="min-w-0 truncate text-xs leading-4.5 font-normal text-muted-foreground">
          {headline}
          {unread ? <span className="sr-only"> Unread.</span> : null}
        </p>
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 text-sm leading-5 font-medium text-foreground",
            unread && "font-semibold",
          )}
        >
          {subject}
        </div>
        {/* The preview, then the chips; the disclosure always ends the last of these lines. */}
        {summary ? (
          <div
            className={cn(
              META_LINE, // A stronger base keeps the faded read preview above 4.5:1 in both themes.
              inboxRoot && !unread && "text-foreground/80 opacity-80",
            )}
          >
            <div className="flex min-w-0 items-center gap-2 [&_a]:relative [&_a]:z-10">
              <span className="min-w-0 line-clamp-1">
                <MessageTitle me={me} text={summary.text} />
              </span>
              {summary.tasks ? (
                <span
                  aria-hidden="true"
                  className="inline-block h-1 w-12 shrink-0 overflow-hidden rounded-[2px] bg-border"
                >
                  <span
                    className="block h-full rounded-[2px] bg-primary"
                    style={{ width: `${(summary.tasks.done / summary.tasks.total) * 100}%` }}
                  />
                </span>
              ) : null}
            </div>
            {chipLine ? null : disclosure}
          </div>
        ) : null}
        {chipLine || (!summary && disclosure) ? (
          <div className={META_LINE}>
            {chipLine}
            {disclosure}
          </div>
        ) : null}
        {children}
      </div>
      <div className="relative w-12 shrink-0 text-right text-xs leading-4.5 tabular-nums text-muted-foreground">
        <ActivityTime
          at={at}
          className={cn(
            "transition-opacity",
            actions &&
              "group-hover/story:opacity-0 group-has-[:focus-visible]/story:opacity-0 pointer-coarse:opacity-0",
          )}
        />
        {actions ? (
          // No fill of its own: the time fades out whenever the actions show, and an alpha fill
          // would stack on the row's hover fill as a box.
          <div className="pointer-events-none absolute end-0 -top-1 z-10 flex ps-2 opacity-0 transition-opacity group-hover/story:pointer-events-auto group-hover/story:opacity-100 group-has-[:focus-visible]/story:pointer-events-auto group-has-[:focus-visible]/story:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100">
            {actions}
          </div>
        ) : null}
      </div>
    </article>
  );
}
