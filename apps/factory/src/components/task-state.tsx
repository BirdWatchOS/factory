// A shared icon and tone for each task status, and the assignee chip.
// After t3code@cba2f06 apps/web/src/components/issue/issuePresentation.tsx and
// apps/web/src/components/pullRequest/pullRequestIcons.tsx (shared state glyphs and tones).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  createLucideIcon,
  CircleIcon,
  CircleSlashIcon,
  type LucideIcon,
} from "lucide-react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { Chip } from "~/components/chip";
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
  backlog: {
    label: "Backlog",
    icon: CircleDashedIcon,
    tone: "text-muted-foreground",
  },
  todo: {
    label: "Todo",
    icon: CircleIcon,
    tone: "text-primary",
  },
  in_progress: {
    label: "In Progress",
    icon: InProgressIcon,
    tone: "text-warning-foreground",
  },
  in_review: {
    label: "In Review",
    icon: InProgressIcon,
    tone: "text-success-foreground",
  },
  done: {
    label: "Done",
    icon: CircleCheckIcon,
    tone: "text-success-foreground fill-current [&_path]:stroke-background",
  },
  canceled: {
    label: "Canceled",
    icon: CircleSlashIcon,
    tone: "text-muted-foreground",
  },
};

/** The task status as people read it. */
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
