// After t3code@cba2f06 apps/web/src/components/chat/MessagesTimeline.tsx
// (quiet bordered surfaces, compact typography and the shared content lane).
// After t3code@cba2f06 apps/web/src/components/settings/EnvironmentsMapDetails.tsx (row hover).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { useNowMinute } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useNowMinute";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "~/lib/router";
import {
  ArrowUpRightIcon,
  ImageIcon,
  LinkIcon,
  MessagesSquareIcon,
  PaperclipIcon,
  ReplyIcon,
  TableIcon,
} from "lucide-react";
import { memo, useMemo } from "react";
import { ListTooltipTrigger } from "~/components/list-tooltip";

import { ActorName } from "~/components/actor-name";
import { Avatar, AvatarStack } from "~/components/avatar";
import { MessageText } from "~/components/message-text";
import { TaskStatusGlyph } from "~/components/task-status";
import { ClockTime } from "~/components/time";
import { isPendingId } from "~/data/optimistic";
import { viewerItems } from "~/features/files/attachments";
import { imageLabel } from "~/features/files/image-attachment";
import { openViewer } from "~/features/files/media-viewer-store";
import { TopicThumbnail } from "~/features/files/topic-thumbnail";
import { authorDisplay } from "~/components/actor-name";
import { useActorNames } from "~/features/chat/queries";
import { type TopicThread, q } from "~/data/queries";
import { taskSearch, threadSearch } from "~/lib/navigation";
import { useTimeZone } from "~/lib/time";

import {
  EMPTY_LINKED,
  linkChips,
  hiddenLinks,
  moreLinksLabel,
  lastReplyText,
  recentRepliers,
  newRepliesText,
  repliesText,
  previewMarkdown,
  topicFiles,
  topicTitle,
} from "./topic-card-model";
import { useOverflowing } from "./use-overflowing";

export const TopicCard = memo(function TopicCard({
  thread,
  me,
  selected,
}: {
  thread: TopicThread;
  me: string;
  /** Its thread is open in the panel. Passed in, so opening one re-renders two cards, not all. */
  selected: boolean;
}) {
  const { root } = thread;
  const client = useQueryClient();
  const pending = isPendingId(root.id);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const title = topicTitle(thread);
  const preview = useMemo(
    () => previewMarkdown(root.deleted ? "" : root.text, title),
    [root.deleted, root.text, title],
  );
  const { ref: previewRef, overflowing } = useOverflowing(preview.markdown);
  const zone = useTimeZone();
  const linked = thread.linked ?? EMPTY_LINKED;
  const { chips, more } = linkChips(linked);
  const hidden = hiddenLinks(linked, chips);
  const moreLabel = moreLinksLabel(more, hidden);
  const hasLinks = chips.length > 0 || more > 0;
  const hasReplies = thread.replies > 0;
  const fresh = newRepliesText(thread.newReplies);
  const names = useActorNames();
  const files = useMemo(
    () => topicFiles(root.deleted ? [] : root.attachments),
    [root.deleted, root.attachments],
  );
  const by = authorDisplay(root.author.actor, names).name;
  // The preview hid lines (the clamp) or dropped content (the model): offer the whole post.
  const showReadLink = (preview.cut || overflowing) && !pending && !root.deleted;
  const preloadThread = () => {
    void client.prefetchQuery({ ...q.thread(root.board, root.id), gcTime: 15_000 });
  };
  const titleClass = cn(
    "text-sm font-semibold text-foreground",
    root.deleted && "text-muted-foreground italic",
  );
  return (
    // --row-bg is the opaque color under the avatars, so their rings match the card in every state.
    // Hover is T3's row hover, bg-accent. In dark the accent is 4% white, and a background color
    // replaces the card's, so it would land on the black canvas and read darker than the card at
    // rest. Dark paints the same 4% white over the card instead: opaque, and a visible lift.
    <article
      aria-busy={pending || undefined}
      className={cn(
        "group/topic relative flex min-w-0 flex-col rounded-[10px] border border-border bg-card px-4 py-3 [--row-bg:var(--card)] has-[[data-card-link]:focus-visible]:ring-2 has-[[data-card-link]:focus-visible]:ring-ring has-[[data-card-link]:focus-visible]:ring-offset-2 has-[[data-card-link]:focus-visible]:ring-offset-background",
        pending && "opacity-60",
        selected
          ? "border-primary/30 bg-selection-surface dark:border-primary/40 [--row-bg:var(--selection-surface)]"
          : "hover:bg-accent hover:[--row-bg:var(--accent)] dark:hover:bg-(--row-bg) dark:hover:[--row-bg:color-mix(in_srgb,var(--card)_96%,var(--color-white))]",
      )}
    >
      <h3 className="min-w-0">
        {pending ? (
          <span className={cn(titleClass, "line-clamp-2")}>
            {root.deleted ? "Deleted thread" : title}
          </span>
        ) : (
          <Link
            to="."
            search={threadSearch(root.id)}
            onPointerEnter={preloadThread}
            onFocus={preloadThread}
            data-card-link
            data-topic-card
            aria-current={selected ? "true" : undefined}
            className={cn(
              titleClass,
              "flex items-start gap-2 outline-none after:absolute after:inset-0 after:rounded-[10px] after:content-['']",
            )}
          >
            <span className="line-clamp-2 min-w-0 flex-1">
              {root.deleted ? "Deleted thread" : title}
            </span>
            <ListTooltipTrigger
              label="Open thread"
              render={
                <span className="relative z-10 mt-0.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/topic:opacity-100 group-has-[[data-card-link]:focus-visible]/topic:opacity-100" />
              }
            >
              <ArrowUpRightIcon aria-hidden="true" className="size-4" />
            </ListTooltipTrigger>
          </Link>
        )}
      </h3>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
        <Avatar actor={root.author.actor} size="2xs" />
        <ActorName
          actor={root.author.actor}
          showVia={false}
          weight="medium"
          className="text-xs text-foreground"
        />
        <span aria-hidden className="text-xs text-muted-foreground">
          ·
        </span>
        {/* Above the card's stretched link, so its full-date tooltip can open on hover. */}
        <ClockTime
          at={root.createdAt}
          className="relative z-10 text-xs text-muted-foreground tabular-nums"
        />
        {pending ? <Spinner size="xs" tone="muted" /> : null}
      </div>
      {preview.markdown ? (
        <div
          inert
          ref={previewRef}
          data-topic-preview
          data-overflowing={overflowing}
          className="mt-2 line-clamp-4 data-[overflowing=true]:mask-b-from-[calc(100%-1.25rem)] break-words text-sm leading-5 text-foreground/90 [&_.chat-markdown]:text-inherit [&_.chat-markdown>*]:my-0! [&_.chat-markdown_:is(ul,ol)]:ps-4! [&_.chat-markdown_li+li]:mt-0! [&_.chat-markdown_p]:my-0!"
        >
          <MessageText text={preview.markdown} me={me} className="leading-5" />
        </div>
      ) : null}
      {/* After t3code@cba2f06 apps/web/src/components/settings/ExpandableText.tsx. The copied
          InlineButton takes its size from its parent: this line sets the card's 12px meta type. */}
      {showReadLink ? (
        <div className="mt-1 self-start text-xs leading-4">
          <InlineButton
            className="relative z-10"
            render={<Link to="." search={threadSearch(root.id, root.id)} />}
            tone="muted"
          >
            Read opening post
          </InlineButton>
        </div>
      ) : null}
      {preview.table ? (
        <div className="mt-2 flex min-w-0 items-center">
          <Badge size="control" variant="outline">
            <TableIcon aria-hidden className="text-muted-foreground" />
            <span className="text-muted-foreground tabular-nums">
              Table · {preview.table.rows} {preview.table.rows === 1 ? "row" : "rows"}
            </span>
          </Badge>
        </div>
      ) : null}
      {files.thumbnails.length > 0 || files.badge ? (
        <div className="mt-2 flex min-w-0 items-center gap-1.5" data-topic-files>
          {files.thumbnails.map((file, index) => (
            <TopicThumbnail
              file={file}
              key={file.id}
              label={imageLabel(file.name, index, files.images.length, by)}
              onOpen={(opener) =>
                openViewer(
                  viewerItems(files.images, root.author.actor, root.createdAt),
                  index,
                  opener,
                )
              }
            />
          ))}
          {files.badge ? (
            <Badge
              className={cn(
                "min-w-0 max-w-60 shrink",
                // Past the thumbnails, it opens the viewer at the first image they do not show.
                files.firstHidden !== null && "relative z-10 cursor-zoom-in",
              )}
              size="control"
              variant="outline"
              {...(files.firstHidden === null
                ? {}
                : {
                    render: (
                      <button
                        aria-label={`${files.badge.text}: ${imageLabel(
                          files.images[files.firstHidden]!.name,
                          files.firstHidden,
                          files.images.length,
                          by,
                        )}`}
                        onClick={(event) =>
                          openViewer(
                            viewerItems(files.images, root.author.actor, root.createdAt),
                            files.firstHidden!,
                            event.currentTarget,
                          )
                        }
                        type="button"
                      />
                    ),
                  })}
            >
              {files.badge.icon === "image" ? (
                <ImageIcon aria-hidden className="text-muted-foreground" />
              ) : (
                <PaperclipIcon aria-hidden className="text-muted-foreground" />
              )}
              <span className="min-w-0 truncate text-muted-foreground">{files.badge.text}</span>
            </Badge>
          ) : null}
        </div>
      ) : null}
      {hasLinks ? (
        <div className="mt-2 flex min-w-0 items-center gap-1.5" data-topic-links>
          {chips.map((chip) => (
            <ListTooltipTrigger
              key={`${chip.kind}:${chip.id}`}
              label={chip.title}
              render={
                <Badge
                  className="relative z-10 min-w-0 max-w-60 shrink"
                  render={
                    <Link
                      to="."
                      search={chip.kind === "task" ? taskSearch(chip.id) : threadSearch(chip.id)}
                      aria-label={
                        chip.kind === "task"
                          ? `Task #${chip.id}: ${chip.title}`
                          : `Thread: ${chip.title}`
                      }
                    />
                  }
                  size="control"
                  variant="outline"
                />
              }
            >
              {chip.kind === "task" ? (
                <TaskStatusGlyph
                  status={chip.status}
                  className="size-3.5 sm:size-3"
                  tooltip={false}
                />
              ) : (
                <MessagesSquareIcon aria-hidden className="text-muted-foreground" />
              )}
              {chip.kind === "task" ? (
                <span className="shrink-0 text-muted-foreground tabular-nums">#{chip.id}</span>
              ) : null}
              <span className="min-w-0 truncate">{chip.title}</span>
            </ListTooltipTrigger>
          ))}
          {more > 0 ? (
            pending ? (
              <Badge className="shrink-0" aria-label={moreLabel} size="control" variant="outline">
                <LinkIcon aria-hidden className="text-muted-foreground" />
                <span className="text-muted-foreground tabular-nums">+{more} more</span>
              </Badge>
            ) : (
              <ListTooltipTrigger
                label={
                  <div className="flex flex-col gap-1">
                    {hidden.items.map((item) => (
                      <div key={`${item.kind}:${item.id}`}>
                        {item.kind === "task" ? (
                          <span className="text-muted-foreground tabular-nums">#{item.id}</span>
                        ) : (
                          <MessagesSquareIcon
                            aria-hidden
                            className="inline size-3.5 text-muted-foreground"
                          />
                        )}{" "}
                        {item.title}
                      </div>
                    ))}
                    {hidden.unlisted > 0 ? <div>{hidden.unlisted} more</div> : null}
                    {hidden.privateCount > 0 ? <div>{hidden.privateCount} private</div> : null}
                  </div>
                }
                render={
                  <Badge
                    className="relative z-10 shrink-0"
                    render={<Link to="." search={threadSearch(root.id)} aria-label={moreLabel} />}
                    size="control"
                    variant="outline"
                  />
                }
              >
                <LinkIcon aria-hidden className="text-muted-foreground" />
                <span className="text-muted-foreground tabular-nums">+{more} more</span>
              </ListTooltipTrigger>
            )
          ) : null}
        </div>
      ) : null}
      {!pending && (!root.deleted || hasReplies) ? (
        <div className="mt-3 flex min-h-6 items-center gap-2" data-topic-meta>
          {hasReplies ? (
            <div className="flex min-w-0 items-center gap-2" data-topic-replies>
              {/* 16px faces overlap 2px, not the stack's 4px, so each letter stays whole. */}
              <AvatarStack
                actors={recentRepliers(thread)}
                className="-space-x-0.5"
                showOverflow={false}
                size="2xs"
              />
              <span className="inline-flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 whitespace-nowrap text-xs font-medium text-foreground underline-offset-2 group-hover/topic:underline">
                  {repliesText(thread.replies)}
                </span>
                {fresh ? (
                  <>
                    <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
                      ·
                    </span>
                    {/* Red, as the thread's own "New" line. */}
                    <span
                      className="shrink-0 whitespace-nowrap text-xs font-medium text-destructive-foreground tabular-nums"
                      data-topic-new-replies
                    >
                      {fresh}
                    </span>
                  </>
                ) : null}
                <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
                  ·
                </span>
                <span
                  className="min-w-0 truncate text-xs text-muted-foreground tabular-nums"
                  suppressHydrationWarning
                >
                  {lastReplyText(thread.last?.createdAt ?? thread.lastActivityAt, now, zone)}
                </span>
              </span>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="xs"
              render={<Link to="." search={threadSearch(root.id)} />}
              className="relative z-10 -ms-2"
            >
              <ReplyIcon aria-hidden="true" />
              Reply
            </Button>
          )}
        </div>
      ) : null}
    </article>
  );
});
