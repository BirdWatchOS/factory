// Shared by thread and task panels. Links are passed in the server's order; navigation stays here.
// After t3code@cba2f06 apps/web/src/components/chat/threadDetailsPanelStyles.ts (compact rows)
// and apps/web/src/components/issue/IssueThreadLinks.tsx (picker dialog and focus return).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  CommandDialog,
  CommandDialogPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Link } from "~/lib/router";
import {
  MessagesSquareIcon,
  Link2Icon,
  ListTodoIcon,
  LockIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";

import { Avatar } from "~/components/avatar";
import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { isPrivateLink, type LinkView, type ReadableLink } from "~/data/queries";
import { useUnlinkMutation } from "~/features/chat/mutations";
import { NewTaskDialog } from "~/shell/lazy-dialogs";
import { actorParts } from "~/lib/board";

import { linkTarget } from "./link-target";
import { useLinkRoot } from "./mutations";
import { RootPicker } from "./root-picker";

export interface LinkedSectionProps {
  board: string;
  /** The root (thread or task) whose links these are: its message number. */
  root: string;
  /** thread.links from q.thread, in the server's order. */
  links: readonly LinkView[];
  /** May link and unlink from this root (thread.rights.post). */
  canLink: boolean;
  /** Opens New task with this title and the root locked in as a link. Threads only. */
  createTask?: { title: string } | undefined;
  /** Null for a task; otherwise used for suggestions and the locked thread chip. */
  channel: string | null;
  className?: string;
}

export function LinkedSection({
  board,
  root,
  links,
  canLink,
  createTask,
  channel,
  className,
}: LinkedSectionProps) {
  const unlink = useUnlinkMutation();
  const link = useLinkRoot();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskMounted, setTaskMounted] = useState(false);
  const linkButton = useRef<HTMLButtonElement>(null);
  if (!links.length && !canLink) return null;
  return (
    <section aria-label="Linked" className={cn("min-w-0", className)}>
      <div
        className="mb-2 flex min-h-7 scroll-mt-11 items-center gap-1.5 px-2 text-xs leading-4 font-medium text-muted-foreground"
        data-panel-section-label="linked"
      >
        Linked
        {links.length ? <span className="tabular-nums">{links.length}</span> : null}
        {canLink ? (
          <span className="ms-auto flex items-center gap-1">
            <SharedTooltipTrigger
              label="Link thread or task…"
              render={
                <Button
                  aria-label="Link thread or task…"
                  size="icon-xs"
                  type="button"
                  variant="ghost-muted"
                  ref={linkButton}
                  onClick={() => setPickerOpen(true)}
                />
              }
            >
              <Link2Icon aria-hidden />
            </SharedTooltipTrigger>
            {createTask ? (
              <SharedTooltipTrigger
                label="Create task"
                render={
                  <Button
                    aria-label="Create task"
                    size="icon-xs"
                    type="button"
                    variant="ghost-muted"
                    onClick={() => {
                      setTaskMounted(true);
                      setTaskOpen(true);
                    }}
                  />
                }
              >
                <PlusIcon aria-hidden />
              </SharedTooltipTrigger>
            ) : null}
          </span>
        ) : null}
      </div>
      {links.map((item, index) => {
        // oxlint-disable react/no-array-index-key -- private links have no identifiers and these rows hold no status
        if (isPrivateLink(item))
          return (
            <div
              aria-disabled="true"
              className="grid h-8 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground"
              key={`private:${index}`}
            >
              <LockIcon aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 truncate">A private thread</span>
            </div>
          );
        // oxlint-enable react/no-array-index-key
        return (
          <LinkRow
            key={item.id}
            item={item}
            canLink={canLink}
            onUnlink={() => unlink.mutate({ board, from: root, to: item.id })}
            pending={unlink.isPending}
          />
        );
      })}
      {/* Top-anchored like the quick switcher, so the box stays put while results change. */}
      <CommandDialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <CommandDialogPopup
          aria-label="Link a thread or task"
          className="max-w-[480px]"
          finalFocus={linkButton}
        >
          <RootPicker
            board={board}
            kinds={["thread", "task"]}
            exclude={[root]}
            linkedIds={links.flatMap((item) => (isPrivateLink(item) ? [] : [item.id]))}
            pending={link.isPending}
            suggestions={{ channel }}
            onSelect={(picked) => {
              link.mutate({ board, from: root, to: picked.id }, picked);
              setPickerOpen(false);
            }}
          />
        </CommandDialogPopup>
      </CommandDialog>
      {taskMounted && createTask ? (
        <Suspense fallback={null}>
          <NewTaskDialog
            board={board}
            open={taskOpen}
            onOpenChange={setTaskOpen}
            title={createTask.title}
            links={[{ id: root, kind: "thread", title: createTask.title, channel }]}
            onCreated={() => {}}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

function LinkRow({
  item,
  canLink,
  onUnlink,
  pending,
}: {
  item: ReadableLink;
  canLink: boolean;
  onUnlink: () => void;
  pending: boolean;
}) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  useEffect(() => {
    const title = titleRef.current;
    if (!title) return;
    const measure = () => setTruncated(title.scrollWidth > title.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(title);
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- new title text can overflow without changing the span's width
  }, [item.title]);
  const actor = item.assignee;
  const meta = [
    item.channel ? `#${item.channel}` : null,
    item.replyCount ? `${item.replyCount} ${item.replyCount === 1 ? "reply" : "replies"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="group relative h-8 min-w-0 rounded-lg hover:bg-accent focus-within:bg-accent">
      <SharedTooltipTrigger
        disabled={!truncated}
        label={item.title}
        render={
          <Link
            {...linkTarget(item.id, item.kind)}
            className="grid h-8 min-w-0 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg ps-2 pe-2 text-sm leading-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          />
        }
      >
        <span className="flex shrink-0">
          {item.kind === "thread" ? (
            <MessagesSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : item.status ? (
            <TaskStatusGlyph status={item.status} tooltip={false} />
          ) : (
            <ListTodoIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
        </span>
        <span className="min-w-0 truncate text-foreground" ref={titleRef}>
          {item.kind === "task" ? (
            <span className="text-xs text-muted-foreground tabular-nums">#{item.id} </span>
          ) : null}
          {item.title}
        </span>
        {/* Opacity keeps metadata in the link's accessible name; the touch margin clears Unlink. */}
        <span
          className={cn(
            "flex max-w-40 shrink-0 items-center justify-end gap-1 whitespace-nowrap text-right text-xs leading-4 text-muted-foreground tabular-nums",
            canLink && "group-hover:opacity-0 group-focus-within:opacity-0 pointer-coarse:me-7",
          )}
        >
          {item.kind === "task" ? (
            <>
              {item.status ? (
                <span
                  className={cn(
                    item.status === "in_progress" && "text-warning-foreground",
                    item.status === "in_review" && "text-success-foreground",
                  )}
                >
                  {taskStatusLabel(item.status)}
                </span>
              ) : null}
              {actor ? (
                <>
                  {item.status ? <span aria-hidden="true">·</span> : null}
                  <Avatar actor={actor} size="2xs" />
                  <span className="min-w-0 truncate">{actorParts(actor).name}</span>
                </>
              ) : null}
            </>
          ) : (
            <span className="truncate">{meta}</span>
          )}
        </span>
      </SharedTooltipTrigger>
      {canLink ? (
        <span className="absolute end-1 top-1 flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
          <SharedTooltipTrigger
            label={`Unlink #${item.id}`}
            render={
              <Button
                aria-label={`Unlink #${item.id}`}
                onClick={onUnlink}
                disabled={pending}
                size="icon-xs"
                type="button"
                variant="ghost-muted"
              />
            }
          >
            <XIcon aria-hidden />
          </SharedTooltipTrigger>
        </span>
      ) : null}
    </div>
  );
}
