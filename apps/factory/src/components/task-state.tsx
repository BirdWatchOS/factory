// How a task's state looks everywhere: one icon and tone per state, a chip, and the lease timer.
// After t3code@cba2f06 apps/web/src/components/issue/issuePresentation.tsx and
// apps/web/src/components/pullRequest/pullRequestIcons.tsx (shared state glyphs and tones).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  createLucideIcon,
  CircleIcon,
  CircleAlertIcon,
  CircleSlashIcon,
  CircleXIcon,
  type LucideIcon,
  TimerIcon,
} from "lucide-react";

import { authorDisplay } from "~/components/actor-name";
import { actorKind, Avatar } from "~/components/avatar";
import { Chip, type ChipTone } from "~/components/chip";
import { useActorNames } from "~/features/chat/queries";
import type { TaskState } from "~/lib/board";

export interface TaskStateStyle {
  label: string;
  icon: LucideIcon;
  /** Glyph colour and fill, applied together on every surface. */
  tone: string;
}

const InProgressIcon = createLucideIcon("InProgress", [
  ["circle", { cx: "12", cy: "12", r: "10", key: "ring" }],
  ["path", { d: "M12 6a6 6 0 0 1 0 12Z", fill: "currentColor", stroke: "none", key: "half" }],
]);

// Written out in full so Tailwind sees every class.
export const TASK_STATE_STYLES: Record<TaskState, TaskStateStyle> = {
  waiting: {
    label: "Waiting",
    icon: CircleDashedIcon,
    tone: "text-muted-foreground",
  },
  ready: {
    label: "Ready",
    icon: CircleIcon,
    tone: "text-primary",
  },
  claimed: {
    label: "In progress",
    icon: InProgressIcon,
    tone: "text-warning-foreground",
  },
  blocked: {
    label: "Needs attention",
    icon: CircleAlertIcon,
    tone: "text-destructive-foreground",
  },
  completed: {
    label: "Completed",
    icon: CircleCheckIcon,
    tone: "text-success-foreground fill-current [&_path]:stroke-background",
  },
  failed: {
    label: "Failed",
    icon: CircleXIcon,
    tone: "text-destructive-foreground",
  },
  canceled: {
    label: "Canceled",
    icon: CircleSlashIcon,
    tone: "text-muted-foreground",
  },
};

/** "Waiting", "Ready", …: the state as people read it. */
export function taskStateLabel(state: TaskState): string {
  return TASK_STATE_STYLES[state].label;
}

/** The state's icon (size-4), named for screen readers, with the name in a tooltip. */
export function TaskStateGlyph({
  state,
  tooltip = true,
  className,
}: {
  state: TaskState;
  tooltip?: boolean;
  className?: string;
}) {
  const { icon: Icon, label, tone } = TASK_STATE_STYLES[state];
  const glyph = (
    <Icon aria-label={label} className={cn("size-4 shrink-0", tone, className)} role="img" />
  );
  if (!tooltip) return glyph;
  return <SharedTooltipTrigger label={label} render={glyph} />;
}

export const TASK_STATE_CHIP_TONE: Record<TaskState, ChipTone> = {
  waiting: "neutral",
  ready: "neutral",
  claimed: "neutral",
  blocked: "error",
  completed: "neutral",
  failed: "error",
  canceled: "neutral",
};

export function TaskStateChip({ state, className }: { state: TaskState; className?: string }) {
  const { icon: Icon, label, tone } = TASK_STATE_STYLES[state];
  return (
    <Chip className={className} size="sm" tone={TASK_STATE_CHIP_TONE[state]}>
      <Icon aria-hidden="true" className={cn("size-3 opacity-100", tone)} />
      {label}
    </Chip>
  );
}

export function AssigneeChip({
  actor,
  name,
  className,
}: {
  actor: string;
  name?: string | null;
  className?: string;
}) {
  const names = useActorNames();
  const author = authorDisplay(actor, names, name);
  return (
    <SharedTooltipTrigger
      label={`${author.name}${author.via ? ` via ${author.via}` : ""}`}
      render={<Chip className={cn("max-w-full", className)} size="sm" />}
    >
      <Avatar actor={actor} size="xs" className="size-3.5 text-3xs [&_svg]:size-2.5" />
      <span className="min-w-0 truncate">{author.name}</span>
    </SharedTooltipTrigger>
  );
}

function useLease(until: number) {
  const now = useNowSecond();
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return { left, ended: left === 0 };
}

type LeaseLength = "default" | "short" | "long";

function leaseWording(left: number, length: LeaseLength, expired: string): string {
  if (left === 0) return expired;
  const duration = leaseLeft(left);
  return length === "long"
    ? `Claim expires in ${duration}`
    : length === "short"
      ? duration
      : `${duration} left`;
}

export function LeaseText({ until, length = "default" }: { until: number; length?: LeaseLength }) {
  const { left, ended } = useLease(until);
  return (
    <span
      className={cn(
        "inline-flex items-center text-xs leading-4 text-muted-foreground tabular-nums",
        ended ? "text-destructive-foreground" : left < 600 && "text-warning-foreground",
      )}
    >
      <span aria-hidden="true" suppressHydrationWarning>
        {leaseWording(left, length, "Claim expired")}
      </span>
      <span className="sr-only" suppressHydrationWarning>
        {ended ? "Claim expired" : `Claim expires in ${leftSpoken(left)}`}
      </span>
    </span>
  );
}

export function LeaseChip({
  until,
  actor,
  className,
  variant = "chip",
  length = "default",
}: {
  until: number;
  actor?: string;
  className?: string;
  variant?: "chip" | "text";
  length?: LeaseLength;
}) {
  const { left } = useLease(until);
  const ended = left === 0;
  return (
    <SharedTooltipTrigger
      label={
        ended
          ? "Claim expired. The task returns to Ready."
          : `Claim expires in ${leftSpoken(left)}. ${renewal(actor)}`
      }
      render={
        variant === "text" ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 text-xs leading-4 text-muted-foreground tabular-nums",
              ended ? "text-destructive-foreground" : left < 600 && "text-warning-foreground",
              className,
            )}
          />
        ) : (
          <Chip
            className={className}
            size="sm"
            tone={ended ? "error" : left < 600 ? "warning" : "neutral"}
          />
        )
      }
    >
      <TimerIcon aria-hidden="true" className="size-3" />
      <span aria-hidden="true" suppressHydrationWarning>
        {leaseWording(left, length, "Expired")}
      </span>
      <span className="sr-only" suppressHydrationWarning>
        {ended ? "Claim expired" : `Claim expires in ${leftSpoken(left)}`}
      </span>
    </SharedTooltipTrigger>
  );
}

/** Who must renew the claim, when the caller knows the holder. */
function renewal(actor: string | undefined): string {
  if (actor === undefined) return "It must be renewed or the task returns to Ready.";
  return `${actorKind(actor) === "agent" ? "The agent" : "They"} must renew it or the task returns to Ready.`;
}

/** Compact time remaining: whole minutes except during the final five minutes. */
export function leaseLeft(seconds: number): string {
  const remaining = Math.max(0, Math.floor(seconds));
  if (remaining >= 3600) {
    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (remaining >= 300) return `${Math.floor(remaining / 60)}m`;
  const minutes = Math.floor(remaining / 60);
  const tail = String(remaining % 60).padStart(2, "0");
  return `${minutes}:${tail}`;
}

function leftSpoken(seconds: number): string {
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours} ${hours === 1 ? "hour" : "hours"}${minutes ? ` ${minutes} ${minutes === 1 ? "minute" : "minutes"}` : ""}`;
  }
  if (seconds >= 120) return `${Math.floor(seconds / 60)} minutes`;
  if (seconds >= 60) {
    const tail = seconds % 60;
    return `1 minute${tail ? ` ${tail} ${tail === 1 ? "second" : "seconds"}` : ""}`;
  }
  return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
}
