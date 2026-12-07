// How a task's state looks everywhere: one icon and tone per state, a chip, and the lease timer.
// After t3code@cba2f06 apps/web/src/components/issuePresentation.ts and
// apps/web/src/components/pullRequestIcons.tsx (one glyph and tone per state, shared by every view).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  CircleXIcon,
  type LucideIcon,
  TimerIcon,
  TimerOffIcon,
} from "lucide-react";

import type { TaskState } from "~/lib/board";
import { formatClock, useTimeZone } from "~/lib/time";

export interface TaskStateStyle {
  label: string;
  icon: LucideIcon;
  /** Text colour for the glyph. */
  tone: string;
  /** Start-border colour for a task card in this state. */
  border: string;
}

// Written out in full so Tailwind sees every class.
export const TASK_STATE_STYLES: Record<TaskState, TaskStateStyle> = {
  waiting: {
    label: "Waiting",
    icon: CircleDashedIcon,
    tone: "text-muted-foreground",
    border: "border-s-muted-foreground/40",
  },
  ready: {
    label: "Ready",
    icon: CircleIcon,
    tone: "text-emerald-600 dark:text-emerald-300/90",
    border: "border-s-emerald-500/70 dark:border-s-emerald-300/60",
  },
  claimed: {
    label: "Claimed",
    icon: CircleDotIcon,
    tone: "text-amber-600 dark:text-amber-300/90",
    border: "border-s-amber-500/70 dark:border-s-amber-300/60",
  },
  blocked: {
    label: "Blocked",
    icon: CirclePauseIcon,
    tone: "text-orange-600 dark:text-orange-300/90",
    border: "border-s-orange-500/70 dark:border-s-orange-300/60",
  },
  completed: {
    label: "Completed",
    icon: CircleCheckIcon,
    tone: "text-violet-600 dark:text-violet-300/90",
    border: "border-s-violet-500/70 dark:border-s-violet-300/60",
  },
  failed: {
    label: "Failed",
    icon: CircleXIcon,
    tone: "text-red-600 dark:text-red-300/90",
    border: "border-s-red-500/70 dark:border-s-red-300/60",
  },
  canceled: {
    label: "Canceled",
    icon: CircleSlashIcon,
    tone: "text-zinc-500 dark:text-zinc-400/80",
    border: "border-s-zinc-400/60 dark:border-s-zinc-500/60",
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

/** A small outlined chip: the glyph and the state's name. */
export function TaskStateChip({ state, className }: { state: TaskState; className?: string }) {
  const { icon: Icon, label, tone } = TASK_STATE_STYLES[state];
  return (
    <Badge className={cn("gap-1", className)} size="sm" variant="outline">
      <Icon aria-hidden="true" className={cn("size-3 opacity-100!", tone)} />
      {label}
    </Badge>
  );
}

function leftText(seconds: number): string {
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function leftSpoken(seconds: number): string {
  if (seconds >= 120) return `${Math.round(seconds / 60)} minutes left`;
  if (seconds >= 60) return "1 minute left";
  return `${seconds} seconds left`;
}

/**
 * The time left on a claim's lease, counting down each second. It turns amber at 5 minutes,
 * red at 1 minute, and reads "Lease ended" once it runs out.
 */
export function LeasePill({ until, className }: { until: number; className?: string }) {
  const now = useNowSecond();
  const zone = useTimeZone();
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const ended = left === 0;
  const pill = (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-sm px-1.5 font-medium text-2xs tabular-nums",
        ended || left <= 60
          ? "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16"
          : left <= 300
            ? "bg-warning/8 text-warning-foreground dark:bg-warning/16"
            : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {ended ? (
        <TimerOffIcon aria-hidden="true" className="size-3" />
      ) : (
        <TimerIcon aria-hidden="true" className="size-3" />
      )}
      <span aria-hidden="true" suppressHydrationWarning>
        {ended ? "Lease ended" : leftText(left)}
      </span>
      <span className="sr-only" suppressHydrationWarning>
        {ended ? "Lease ended" : `Lease: ${leftSpoken(left)}`}
      </span>
    </span>
  );
  return (
    <SharedTooltipTrigger
      label={ended ? "The claim's lease has ended" : `Lease ends at ${formatClock(until, zone)}`}
      render={pill}
    />
  );
}
