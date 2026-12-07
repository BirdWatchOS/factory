// Small display pieces shared by the board's screens.
import { useNowSecond } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowSecond";
import { Markdown } from "@birdwatch/factory-ui/src/components/markdown";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";

import { actorParts, ago, type TaskState, type TaskView } from "~/lib/board";

const TONE: Record<TaskState, "info" | "warning" | "error" | "success" | "outline" | "secondary"> =
  {
    waiting: "secondary",
    ready: "info",
    claimed: "warning",
    blocked: "error",
    completed: "success",
    failed: "error",
    canceled: "outline",
  };

export function ActorName({ actor, className }: { actor: string; className?: string }) {
  const { name, via } = actorParts(actor);
  return (
    <span className={cn("font-medium text-foreground", className)}>
      {name}
      {via ? <span className="font-normal text-muted-foreground"> via {via}</span> : null}
    </span>
  );
}

function hue(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}

export function Avatar({ actor, size = "md" }: { actor: string; size?: "sm" | "md" }) {
  const { name, via } = actorParts(actor);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full font-semibold text-white uppercase",
        size === "sm" ? "size-5 text-3xs" : "size-7 text-xs",
        via ? "rounded-md" : "rounded-full",
      )}
      style={{ background: `oklch(0.62 0.12 ${hue(actor)})` }}
    >
      {name.slice(0, 1)}
    </span>
  );
}

export function StateBadge({ state, className }: { state: TaskState; className?: string }) {
  return (
    <Badge variant={TONE[state]} className={cn("font-mono", className)}>
      {state}
    </Badge>
  );
}

export function LabelChips({ labels }: { labels: Record<string, string> }) {
  const entries = Object.entries(labels).filter(([k]) => !k.startsWith("board."));
  if (entries.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {entries.map(([key, value]) => (
        <Badge key={key} variant="outline" className="font-mono text-muted-foreground">
          {key}={value}
        </Badge>
      ))}
    </span>
  );
}

export function Countdown({ until }: { until: number }) {
  const now = useNowSecond();
  const left = Math.max(0, Math.round((until - now) / 1000));
  const text =
    left >= 3600
      ? `${Math.floor(left / 3600)}h ${Math.floor((left % 3600) / 60)}m`
      : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <span
      className={cn(
        "font-mono tabular-nums",
        left < 60 ? "text-warning-foreground" : "text-muted-foreground",
      )}
    >
      {left === 0 ? "lease ended" : `${text} left`}
    </span>
  );
}

export function TimeAgo({ at }: { at: number }) {
  const now = useNowSecond();
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={new Date(at).toLocaleString()}
      className="text-muted-foreground"
    >
      {ago(at, now)}
    </time>
  );
}

export function Mention({ actor }: { actor: string }) {
  const { name } = actorParts(actor);
  return (
    <span className="rounded bg-info/10 px-1 font-medium text-info-foreground" title={actor}>
      @{name}
    </span>
  );
}

export function MessageText({ text, className }: { text: string; className?: string }) {
  const origin =
    typeof window === "undefined" ? "https://factory.birdwatch.com" : window.location.origin;
  return (
    <Markdown
      origin={origin}
      className={cn(
        "prose-board min-w-0 text-sm leading-relaxed [&_pre]:my-2 [&_p]:my-1",
        className,
      )}
      renderMention={(actor) => <Mention actor={actor} />}
    >
      {text}
    </Markdown>
  );
}

/** A task's state, claim or hold in one line. */
export function TaskLine({ task }: { task: TaskView }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <StateBadge state={task.state} />
      {task.claim ? (
        <span className="inline-flex items-center gap-1">
          <ActorName actor={task.claim.actor} /> · <Countdown until={task.claim.until} />
        </span>
      ) : null}
      {task.state === "blocked" && task.hold ? (
        <span className="text-muted-foreground">
          held{task.hold.kind ? `: ${task.hold.kind}` : ""} — {task.hold.reason}
        </span>
      ) : null}
      {task.state === "waiting" && task.needs.length > 0 ? (
        <span className="font-mono text-muted-foreground">
          needs {task.needs.map((n) => `#${n}`).join(" ")}
        </span>
      ) : null}
      {task.for ? (
        <span className="text-muted-foreground">
          for <ActorName actor={task.for} className="font-normal" />
        </span>
      ) : null}
    </span>
  );
}

export function LiveDot({ live }: { live: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 text-muted-foreground text-xs"
      title={live ? "Live" : "Reconnecting"}
    >
      <span
        className={cn("size-1.5 rounded-full", live ? "bg-success" : "bg-muted-foreground/50")}
      />
      {live ? "live" : "offline"}
    </span>
  );
}
