// One story in the Activity feed: its substantive update, the thread it is about,
// what they wrote (rendered, never raw Markdown), and expandable earlier events.
// The whole row opens the thread in the side panel; links inside the text still work.
// After t3code@cba2f06 apps/web/src/components/workflows/WorkflowRunFeed.tsx (feed rows).
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  CircleDotIcon,
  CornerUpRightIcon,
  HashIcon,
  MessagesSquareIcon,
  Link2Icon,
  ListTodoIcon,
  TimerOffIcon,
} from "lucide-react";

import { Chip } from "~/components/chip";
import { MessageTitle, ThreadLink } from "~/components/message-text";
import { ActivityTime } from "./activity-time";
import { Avatar } from "~/components/avatar";
import { AssigneeChip, LeaseChip, TaskStateGlyph } from "~/components/task-state";
import { previewText } from "~/lib/preview-text";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { RootLink, rootOpenLabel, rootTitle } from "../search/root-link";
import { storyLinks, type ActivityRoot } from "./story-links";
import { StoryLinkChip } from "./story-link-chip";
import { activityTitleQuery } from "./queries";

import { type ActivityStory } from "./group-events";
import { eventWords } from "./verbs";
import { STORY_LINK, StoryActor, StoryRow } from "./story-row";
import {
  earlierUpdatesLabel,
  restorePreviewMentions,
  storySentence,
  storyTitle,
} from "./story-text";

export function ActivityStoryRow({
  board,
  story,
  knownRoots,
  me,
  selected,
  glyph,
  mentionActors,
}: {
  board: string;
  story: ActivityStory;
  knownRoots: ReadonlyMap<string, ActivityRoot>;
  /** The reader's actor ID, so mentions of them stand out. */
  me: string;
  selected: boolean;
  glyph: (name: string) => string | null;
  mentionActors: readonly string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const { headline } = story;
  const words = eventWords(headline, glyph);
  const message = headline.message;
  const task = story.rows.find((row) => row.message?.task && !row.message.re)?.message?.task;
  const assignee = task?.claim?.actor ?? task?.for;
  const expired = headline.event.type === "task.expired";
  const actor = expired
    ? (assignee ?? headline.event.by?.actor ?? null)
    : words.system
      ? null
      : (headline.event.by?.actor ?? null);
  const rowTitle = storyTitle(story);
  const { data: thread, isError: threadFailed } = useQuery(
    activityTitleQuery(board, story.thread, rowTitle),
  );
  const isTask =
    Boolean(task) ||
    thread?.root.channel === null ||
    story.rows.some((row) => row.message?.kind === "task") ||
    (story.thread !== null && story.channel === null);
  const title =
    rowTitle ??
    (thread && !thread.root.deleted
      ? rootTitle(thread.root)
      : // While the thread loads, its number stands in for the title.
        thread === undefined && !threadFailed && story.thread !== null
        ? `#${story.thread}`
        : isTask
          ? "Untitled task"
          : "Untitled thread");
  const root = story.thread ? { id: story.thread, channel: isTask ? null : story.channel } : null;
  const links = storyLinks(story.thread, story.rows);
  const earlier = story.rows.filter((row) => row !== headline && !eventWords(row, glyph).quiet);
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
      className={`${STORY_LINK} flex items-center gap-2 font-medium`}
      data-activity-row=""
      search={(isTask ? taskSearch : threadSearch)(story.thread, story.message ?? undefined)}
      to="."
    >
      {isTask ? (
        task ? (
          <TaskStateGlyph state={task.state} className="size-3.5" />
        ) : (
          <ListTodoIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        )
      ) : (
        <MessagesSquareIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 truncate">
        <MessageTitle text={restorePreviewMentions(title, mentionActors)} me={me} />
      </span>
      {isTask ? (
        <span className="shrink-0 font-normal text-xs leading-4 text-muted-foreground tabular-nums">
          #{story.thread}
        </span>
      ) : null}
    </Link>
  ) : story.channel ? (
    <Link
      className={STORY_LINK}
      data-activity-row=""
      params={{ board, _splat: story.channel }}
      to="/board/$board/c/$"
    >
      #{story.channel}
    </Link>
  ) : null;

  const chips = [
    ...links.map((link) => (
      <StoryLinkChip key={link.id} board={board} link={link} known={knownRoots.get(link.id)} />
    )),
    ...(assignee && !expired ? [<AssigneeChip key="assignee" actor={assignee} />] : []),
    ...(task?.claim && !expired
      ? [<LeaseChip key="lease" actor={task.claim.actor} until={task.claim.until} variant="text" />]
      : []),
    ...(task?.needs.map((need) => (
      <Chip size="sm" key={`needs-${need}`}>
        <Link2Icon aria-hidden="true" className="size-3" />
        <span className="truncate">
          Needs{" "}
          <span className="[&_a]:hover:text-foreground [&_a]:hover:underline">
            <ThreadLink number={Number(need)} />
          </span>
        </span>
      </Chip>
    )) ?? []),
  ];
  const chipLabels = [
    ...links.map((link) => `${link.removed ? "Unlinked from" : "Linked to"} #${link.id}`),
    ...(assignee && !expired ? ["Assignee"] : []),
    ...(task?.claim && !expired ? ["Claimed"] : []),
    ...(task?.needs.map((need) => `Needs #${need}`) ?? []),
  ];
  const disclosure =
    earlier.length > 0 ? (
      <InlineButton
        tone="muted"
        aria-expanded={expanded}
        className="relative z-10"
        onClick={() => setExpanded((value) => !value)}
        type="button"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn("size-3 transition-transform", expanded && "rotate-90")}
        />
        {earlierUpdatesLabel(earlier.length, expanded)}
      </InlineButton>
    ) : null;

  return (
    <StoryRow
      chips={chips}
      chipLabels={chipLabels}
      disclosure={disclosure}
      actions={
        root ? (
          <SharedTooltipTrigger
            label={rootOpenLabel(root)}
            render={
              <Button
                aria-label={rootOpenLabel(root)}
                className="relative z-10"
                size="icon-xs"
                variant="ghost-muted"
                render={<RootLink board={board} root={root} message={story.message ?? undefined} />}
              />
            }
          >
            <CornerUpRightIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>
        ) : undefined
      }
      at={story.at}
      avatar={
        actor ? (
          <Avatar actor={actor} className="size-6" size="sm" />
        ) : (
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground"
          >
            <SystemIcon className="size-3.5" />
          </span>
        )
      }
      className="[contain-intrinsic-block-size:54px] [content-visibility:auto]"
      headline={
        <>
          {actor ? (
            <>
              <StoryActor actor={actor} />
              {" · "}
            </>
          ) : null}
          {expired && actor ? "claim expired" : storySentence(headline, glyph)}
        </>
      }
      me={me}
      preview={body ? restorePreviewMentions(body, mentionActors) : null}
      selected={selected}
      subject={
        subject ? (
          <>
            {!task && !story.thread ? (
              <HashIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            ) : null}
            {subject}
          </>
        ) : null
      }
      title={title}
    >
      {message?.deleted && isPost ? (
        <p className="text-muted-foreground text-xs italic">This message was deleted.</p>
      ) : null}
      {earlier.length > 0 && expanded ? (
        // Reaches into the time column (48px + the 12px gap), so earlier times share the row's edge.
        <div className="relative z-10 -me-15">
          <ol className="mt-2 flex flex-col gap-1 border-s border-border/60 ps-3">
            {earlier.map((row) => {
              const previous = eventWords(row, glyph);
              return (
                <li
                  className="group/story text-xs leading-4 text-muted-foreground"
                  key={row.event.seq}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1">
                      {!previous.system && row.event.by ? (
                        <>
                          <StoryActor actor={row.event.by.actor} weight="normal" />{" "}
                        </>
                      ) : null}
                      {storySentence(row, glyph)}
                    </span>
                    <ActivityTime at={row.event.at} className="w-12" />
                  </div>
                  {previous.detail ? (
                    <p className="mt-0.5 line-clamp-2">{previewText(previous.detail)}</p>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </StoryRow>
  );
}
