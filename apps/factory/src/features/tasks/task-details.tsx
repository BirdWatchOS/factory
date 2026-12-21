// The task panel's body above its links and chat, in named slots: the description with its
// files (description/task-description.tsx: typed into directly, with history, D153; an old task
// whose title is its text's first line keeps its read-only brief and the message's "Edit
// message"), the files shared in the chat, the run card (the agent working on the task), and the
// collapsible Details (blockers, what it blocks, the creator and when it was made). Status,
// priority, assignee and labels live in the panel header (task-header-controls.tsx). Every
// change shows at once (optimistic).
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (meta rows) and
// apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx (meta rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarIcon,
  ChevronRightIcon,
  CornerDownRightIcon,
  CornerUpLeftIcon,
  type LucideIcon,
  UserRoundIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { type TaskOption, TaskCombobox } from "~/components/pickers/task-combobox";
import { appOrigin, MessageText } from "~/components/message-text";
import { TaskStatusGlyph } from "~/components/task-status";
import { ClockTime } from "~/components/time";
import { boardQuery } from "~/data/board-query";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { useHoldScrollPosition } from "~/features/chat/message/hold-scroll-position";
import { AttachmentList } from "~/features/files/attachment-list";
import { TaskChatFiles } from "~/features/files/task-files";
import { api } from "~/lib/api";
import { type MessageView, type TaskView, type Thread } from "~/lib/board";
import { messageAddress, taskSearch } from "~/lib/navigation";
import { Link } from "~/lib/router";
import { PANEL_INSET_CLASS } from "~/shell/panel-width";

import { TaskDescription } from "./description/task-description";
import { useSetBlockers } from "./mutations";
import { taskQueries } from "./queries";
import { useTaskDetailsStore } from "./task-details-store";
import { taskHeading, taskTitle } from "./task-title";

type TaskRef = Thread["needs"][number];

export function TaskDetails({
  board,
  root,
  task,
  canEdit,
  className,
  description,
  runCard = null,
}: {
  board: string;
  /** The task's root message. */
  root: MessageView;
  /** root.task, passed apart so the caller has already checked it is a task. */
  task: TaskView;
  /** You may change the task (post in it). */
  canEdit: boolean;
  className?: string;
  /**
   * The description slot; by default the description editor (read-only for people who may not
   * post), or the brief of an old task whose title is its first line.
   */
  description?: ReactNode;
  /** The run card slot: the agent working on the task. */
  runCard?: ReactNode;
}) {
  const detailsId = useId();
  const detailsRef = useRef<HTMLDivElement>(null);
  const holdDetails = useHoldScrollPosition(detailsRef);
  const detailsOpen = useTaskDetailsStore((state) => state.open);
  const toggleDetails = useTaskDetailsStore((state) => state.toggle);
  useEffect(() => {
    void useTaskDetailsStore.persist?.rehydrate();
  }, []);
  const me = useMe();
  const names = useActorNames();
  const thread = useQuery(q.thread(board, root.id)).data ?? null;
  const needsRefs = thread?.needs ?? [];
  const dependents = thread?.dependents ?? [];
  const taskRoot = root.task === task ? root : { ...root, task };
  const editable = canEdit && !root.deleted;
  const { brief, legacy } = taskHeading(root);
  const briefFiles = !root.deleted && (root.attachments?.length ?? 0) > 0;
  // While an open blocker holds the task, its blockers stay in sight, out of Details.
  const needsShown = task.blockedBy.some((b) => b.status !== "done" && b.status !== "canceled");
  const needsRow = (
    <NeedsRow board={board} editable={editable} needsRefs={needsRefs} root={taskRoot} task={task} />
  );

  return (
    <section
      aria-label="Task details"
      className={cn("flex flex-col gap-2 pt-1 pb-2", PANEL_INSET_CLASS, className)}
    >
      {description !== undefined ? (
        description
      ) : !legacy ? (
        <div className="flex flex-col gap-1">
          <TaskDescription
            board={board}
            canEdit={canEdit}
            canManage={thread?.rights?.manage === true}
            key={root.id}
            me={me.actor}
            root={taskRoot}
            task={task}
          />
          {briefFiles ? (
            <AttachmentList
              className="mt-0"
              message={root}
              messageLink={() => messageAddress(appOrigin(), board, root)}
            />
          ) : null}
        </div>
      ) : brief || briefFiles ? (
        <div className="flex flex-col gap-1">
          {brief ? <TaskBrief brief={brief} key={brief} me={me.actor} /> : null}
          {/* The root row hides its body here, so the description's files show under it, also
              when it has no text. */}
          {briefFiles ? (
            <AttachmentList
              className="mt-0"
              message={root}
              messageLink={() => messageAddress(appOrigin(), board, root)}
            />
          ) : null}
        </div>
      ) : null}

      {/* The chat's files, not the description's (they show just above). */}
      <TaskChatFiles board={board} root={root} />

      {needsShown ? <dl className="flex flex-col gap-2">{needsRow}</dl> : null}

      {runCard}

      <div ref={detailsRef}>
        <Button
          aria-controls={detailsId}
          aria-expanded={detailsOpen}
          className="-mx-1 flex w-[calc(100%+0.5rem)] justify-start"
          onClick={() => {
            holdDetails(detailsOpen);
            toggleDetails();
          }}
          size="compact"
          type="button"
          variant="ghost-muted"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn("size-3.5 transition-transform", detailsOpen && "rotate-90")}
          />
          Details
        </Button>
        <dl hidden={!detailsOpen} id={detailsId} className="mt-2 flex flex-col gap-2">
          {needsShown ? null : needsRow}
          {dependents.length > 0 ? (
            <MetaRow icon={CornerDownRightIcon} label="Blocking">
              <TaskRefLinks refs={dependents} />
            </MetaRow>
          ) : null}
          <MetaRow icon={UserRoundIcon} label="Creator">
            <AssigneeIdentity actor={task.createdBy} names={names} showVia />
          </MetaRow>
          <MetaRow icon={CalendarIcon} label="Created">
            <span className="-ml-2 flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-2">
              <ClockTime
                at={root.createdAt}
                className="shrink-0 text-xs font-normal text-muted-foreground"
              />
            </span>
          </MetaRow>
        </dl>
      </div>
    </section>
  );
}

/** Measure the clamped box, including when the panel width or Markdown changes. */
function TaskBrief({ brief, me }: { brief: string; me: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const holdPosition = useHoldScrollPosition(ref);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || expanded) return;
    const measure = () => setOverflows(node.scrollHeight > node.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, [expanded]);
  return (
    <div className="text-sm">
      <div
        className={cn(!expanded && "line-clamp-4")}
        id={id}
        ref={ref}
        onFocusCapture={(event) => {
          // Focus must never land on a link hidden by the clamp.
          if (!expanded && overflows && event.target !== event.currentTarget) setExpanded(true);
        }}
      >
        <MessageText className="text-sm leading-5 text-foreground" me={me} text={brief} />
      </div>
      {overflows || expanded ? (
        <InlineButton
          tone="muted"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => {
            holdPosition(expanded);
            if (expanded && ref.current) ref.current.scrollTop = 0;
            setExpanded(!expanded);
          }}
          type="button"
        >
          {expanded ? "Show less" : "Show more"}
        </InlineButton>
      ) : null}
    </div>
  );
}

function MetaRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-8 grid-cols-[96px_minmax(0,1fr)] items-center gap-2 text-sm font-normal text-foreground">
      <dt className="flex h-8 items-center self-start gap-1.5 whitespace-nowrap text-muted-foreground text-sm">
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        {label}
      </dt>
      <dd className="flex min-h-8 min-w-0 items-center">{children}</dd>
    </div>
  );
}

function AssigneeIdentity({
  actor,
  names,
  showVia = false,
}: {
  actor: string;
  names: ReadonlyMap<string, string>;
  showVia?: boolean;
}) {
  const author = authorDisplay(actor, names);
  return (
    <span className="-ml-2 inline-flex min-h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-2">
      <Avatar actor={actor} size="xs" />
      <span className="min-w-0 truncate">{author.name}</span>
      {showVia && author.via ? (
        <span className="text-xs text-muted-foreground">via {author.via}</span>
      ) : null}
    </span>
  );
}

function TaskRefLinks({ refs }: { refs: readonly TaskRef[] }) {
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {refs.map((ref) => (
        <Link
          className="-ml-2 inline-flex min-h-7 min-w-0 max-w-full items-baseline gap-1.5 rounded-md px-2 py-1 text-sm font-normal leading-4.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          key={ref.id}
          search={taskSearch(ref.id)}
          to="."
        >
          <TaskStatusGlyph
            className="mt-[3px] size-3.5 self-start"
            status={ref.status}
            tooltip={false}
          />
          <span className="shrink-0 font-mono text-muted-foreground tabular-nums">#{ref.id}</span>
          <span className="min-w-0 line-clamp-2">{ref.title}</span>
        </Link>
      ))}
    </span>
  );
}

function NeedsRow({
  board,
  root,
  task,
  needsRefs,
  editable,
}: {
  board: string;
  root: MessageView;
  task: TaskView;
  needsRefs: readonly TaskRef[];
  editable: boolean;
}) {
  const setBlockers = useSetBlockers();
  const open = useQuery(
    editable ? taskQueries.open(board) : boardQuery(api.board.tasks, "skip"),
  ).data;
  if (!editable) {
    if (task.blockedBy.length === 0) return null;
    return (
      <MetaRow icon={CornerUpLeftIcon} label="Blocked by">
        <TaskRefLinks refs={needsRefs} />
      </MetaRow>
    );
  }
  const options = new Map<string, TaskOption>();
  for (const ref of needsRefs) options.set(ref.id, ref);
  for (const summary of open?.tasks ?? []) {
    const status = summary.root.task?.status;
    if (!status || options.has(summary.root.id)) continue;
    options.set(summary.root.id, {
      id: summary.root.id,
      title: taskTitle(summary.root, summary.title),
      status,
    });
  }
  return (
    <MetaRow icon={CornerUpLeftIcon} label="Blocked by">
      <span
        className={cn(
          "flex min-w-0 flex-1 items-start",
          needsRefs.length > 0 ? "flex-col gap-0.5" : "gap-1",
        )}
      >
        {needsRefs.length > 0 ? <TaskRefLinks refs={needsRefs} /> : null}
        <TaskCombobox
          className={needsRefs.length > 0 ? "-ml-2 w-auto shrink-0" : "max-w-full"}
          property
          exclude={[root.id]}
          label="Blocked by"
          onChange={(ids) => setBlockers(root, ids)}
          placeholder="Nothing"
          tasks={[...options.values()]}
          value={task.blockedBy.map((b) => b.id)}
          variant="ghost"
        />
      </span>
    </MetaRow>
  );
}
