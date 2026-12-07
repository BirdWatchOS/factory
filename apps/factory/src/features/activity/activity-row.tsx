// One story in the Activity feed: who did the newest thing and what, the thread it is about,
// what they wrote (rendered, never raw Markdown), and the story's earlier events in one line.
// The whole row opens the thread in the side panel; links inside the text still work.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowRunFeed.tsx (feed rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Link } from "@tanstack/react-router";
import { CircleDotIcon, HashIcon, MessageSquareIcon, TimerOffIcon } from "lucide-react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { MessageText } from "~/components/message-text";
import { TaskStateGlyph } from "~/components/task-state";
import { RelativeTime } from "~/components/time";
import { actorName } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import { type ActivityStory, storyTrail, type TrailStep } from "./group-events";
import { eventWords } from "./verbs";

function trailText(step: TrailStep): string {
  if (step.short === "replied") return `${step.count} ${step.count === 1 ? "reply" : "replies"}`;
  const times = step.count > 1 ? ` ${step.count} times` : "";
  if (step.actors.length === 0) return `${step.short}${times}`;
  const names = step.actors.slice(0, 2).map(actorName).join(", ");
  const more = step.actors.length > 2 ? ` and ${step.actors.length - 2} more` : "";
  return `${step.short}${times} by ${names}${more}`;
}

/** The thread's own title, from any event in the story that is about the root. */
function threadTitle(story: ActivityStory): string | null {
  for (const row of story.rows) {
    if (row.message && row.message.id === story.thread && !row.message.deleted) {
      return row.message.title;
    }
  }
  return null;
}

const STRETCH =
  "outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset";

export function ActivityStoryRow({
  board,
  story,
  me,
  selected,
  glyph,
}: {
  board: string;
  story: ActivityStory;
  /** The reader's actor ID, so mentions of them stand out. */
  me: string;
  selected: boolean;
  glyph: (name: string) => string | null;
}) {
  const { headline } = story;
  const words = eventWords(headline, glyph);
  const actor = words.system ? null : (headline.event.by?.actor ?? null);
  const message = headline.message;
  const task = story.rows.find((row) => row.message?.task && !row.message.re)?.message?.task;
  const title = threadTitle(story);
  const trail = storyTrail(story, glyph);
  const isPost =
    headline.event.type === "message.posted" || headline.event.type === "message.edited";
  const body = message?.deleted
    ? null
    : isPost && !(message?.task && !message.re)
      ? message?.excerpt || null
      : words.detail;
  const SystemIcon = headline.event.type === "task.expired" ? TimerOffIcon : CircleDotIcon;
  const subject = story.thread ? (
    <Link
      className={cn("min-w-0 truncate font-medium text-foreground", STRETCH)}
      data-activity-row=""
      search={threadSearch(story.thread, story.message ?? undefined)}
      to="."
    >
      <span className="me-1 font-mono font-normal text-muted-foreground tabular-nums">
        #{story.thread}
      </span>
      {title ?? (message?.re ? "Thread" : (message?.title ?? "Message"))}
    </Link>
  ) : story.channel ? (
    <Link
      className={cn("min-w-0 truncate font-medium text-foreground", STRETCH)}
      data-activity-row=""
      params={{ board, _splat: story.channel }}
      to="/board/$board/c/$"
    >
      #{story.channel}
    </Link>
  ) : null;

  return (
    <article
      aria-current={selected ? "true" : undefined}
      className={cn(
        "relative flex gap-3 rounded-md px-3 py-2.5 [contain-intrinsic-block-size:84px] [content-visibility:auto]",
        selected ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      {actor ? (
        <Avatar actor={actor} className="mt-0.5" size="sm" />
      ) : (
        <span
          aria-hidden="true"
          className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-border/70 text-muted-foreground"
        >
          <SystemIcon className="size-3.5" />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex min-w-0 items-baseline gap-1.5 text-sm">
          <span className="min-w-0 truncate">
            {actor ? (
              <>
                <ActorName actor={actor} />{" "}
                <span className="text-muted-foreground">{words.sentence}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{words.sentence}</span>
            )}
          </span>
          <RelativeTime className="ms-auto shrink-0 text-muted-foreground text-xs" at={story.at} />
        </p>
        {subject ? (
          <p className="flex min-w-0 items-center gap-1.5 text-sm">
            {task ? (
              <TaskStateGlyph className="size-3.5" state={task.state} />
            ) : story.thread ? (
              <MessageSquareIcon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            ) : (
              <HashIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            {subject}
            {story.thread && story.channel ? (
              <span className="shrink-0 text-muted-foreground text-xs">in #{story.channel}</span>
            ) : null}
          </p>
        ) : null}
        {message?.deleted && isPost ? (
          <p className="text-muted-foreground text-xs italic">This message was deleted.</p>
        ) : body ? (
          <div className="line-clamp-2 max-h-[2.6lh] max-w-full overflow-hidden text-muted-foreground [&_a]:relative [&_a]:z-10">
            <MessageText
              className="text-[13px] text-muted-foreground"
              me={me}
              preview
              text={body}
            />
          </div>
        ) : null}
        {trail.length > 0 ? (
          <p className="truncate text-2xs text-muted-foreground/80">
            Earlier: {trail.map(trailText).join(" · ")}
          </p>
        ) : null}
      </div>
    </article>
  );
}
