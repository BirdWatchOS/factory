// The task panel's body above its chat, in named slots: the description with its files (each
// with "Remove from task" for people who may change the task) (description/task-description.tsx:
// typed into directly, with history, D153; an old task whose
// title is its text's first line keeps its read-only brief and the message's "Edit message"),
// the files shared in the chat, the Linked section (blockers, the tasks it blocks, related tasks
// and threads; features/links), the run card (the agent working on the task), and the
// collapsible Details (the creator and when it was made). Status, priority, assignee and labels
// live in the panel header (task-header-controls.tsx). Every change shows at once (optimistic).
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (meta rows) and
// apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx (meta rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarIcon, ChevronRightIcon, type LucideIcon, UserRoundIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { authorDisplay, nameText } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { appOrigin, MessageText } from "~/components/message-text";
import { ClockTime } from "~/components/time";
import { useBoardMutation } from "~/data/mutations";
import { patchMessageEverywhere } from "~/data/optimistic";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { useHoldScrollPosition } from "~/features/chat/message/hold-scroll-position";
import { AttachmentList } from "~/features/files/attachment-list";
import type { FileView } from "~/features/files/file-urls";
import { RemoveFileProvider } from "~/features/files/remove-file";
import { TaskChatFiles } from "~/features/files/task-files";
import { api } from "~/lib/api";
import { errorCode, type MessageView, type TaskView } from "~/lib/board";
import { messageAddress } from "~/lib/navigation";
import { PANEL_INSET_CLASS } from "~/shell/panel-width";

import { TaskDescription } from "./description/task-description";
import { useTaskDetailsStore } from "./task-details-store";
import { taskHeading } from "./task-title";

/**
 * The description's files, with "Remove from task" for people who may change the task: the file
 * leaves the task's files at once (optimistic), and the description's history keeps it, so
 * restoring a version that had it brings it back. Its image in the text shows as a link meanwhile.
 * The edit names the task's revision it read: when the task changed since (someone else's
 * change to its files, or a description save that added one), its files are read again and the
 * removal is sent again from them, so the other change stays.
 */
function DescriptionFiles({
  board,
  root,
  canEdit,
}: {
  board: string;
  root: MessageView;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const edit = useEditFilesMutation();
  const [removing, setRemoving] = useState<Pick<FileView, "id" | "name"> | null>(null);
  const confirmRemove = async () => {
    if (!removing) return;
    let current = root;
    for (let attempt = 1; ; attempt += 1) {
      const kept = (current.attachments ?? []).filter((file) => file.id !== removing.id);
      try {
        await edit.mutateAsync({
          board,
          id: root.id,
          revision: current.revision,
          attachments: kept.map((file) => file.id),
        });
        return;
      } catch (error) {
        if (errorCode(error) !== "revision_conflict" || attempt === REMOVE_ATTEMPTS) throw error;
        const fresh = await queryClient.fetchQuery({ ...q.thread(board, root.id), staleTime: 0 });
        if (!fresh) throw error;
        current = fresh.root;
        // Someone else removed it meanwhile.
        if (!(current.attachments ?? []).some((file) => file.id === removing.id)) return;
      }
    }
  };
  return (
    <>
      <RemoveFileProvider
        value={canEdit ? { label: "Remove from task", remove: (file) => setRemoving(file) } : null}
      >
        <AttachmentList
          className="mt-0"
          message={root}
          messageLink={() => messageAddress(appOrigin(), board, root)}
        />
      </RemoveFileProvider>
      <ConfirmDialog
        confirmLabel="Remove"
        description="It leaves the task's files. The description's history keeps it, so restoring an earlier version brings it back."
        onConfirm={confirmRemove}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        open={removing !== null}
        title={`Remove ${removing?.name ?? "this file"} from the task?`}
      />
    </>
  );
}

/** How many times Remove from task sends its change while the task keeps changing. */
const REMOVE_ATTEMPTS = 3;

/** Takes files off a task root at once; a refused change puts them back. */
function useEditFilesMutation() {
  return useBoardMutation(
    api.board.edit,
    (store, a) => {
      if (a.attachments === undefined) return;
      const kept = new Set(a.attachments);
      patchMessageEverywhere(store, a.board, a.id, (m) =>
        m.attachments ? { ...m, attachments: m.attachments.filter((f) => kept.has(f.id)) } : m,
      );
    },
    { errorToast: false },
  );
}

export function TaskDetails({
  board,
  root,
  task,
  canEdit,
  className,
  description,
  linked = null,
  runCard = null,
}: {
  board: string;
  /** The task's root message. */
  root: MessageView;
  /** root.task, passed apart so the caller has already checked it is a task. */
  task: TaskView;
  /** You may change the task (post in it); the slots' contents use it. */
  canEdit: boolean;
  className?: string;
  /**
   * The description slot; by default the description editor (read-only for people who may not
   * post), or the brief of an old task whose title is its first line.
   */
  description?: ReactNode;
  /** The Linked section's slot: blockers, the tasks it blocks, related tasks and threads. */
  linked?: ReactNode;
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
  const taskRoot = root.task === task ? root : { ...root, task };
  const { brief, legacy } = taskHeading(root);
  const briefFiles = !root.deleted && (root.attachments?.length ?? 0) > 0;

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
          {briefFiles ? <DescriptionFiles board={board} canEdit={canEdit} root={root} /> : null}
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

      {linked}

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
      <span className="min-w-0 truncate">{nameText(names, actor)}</span>
      {showVia && author.via ? (
        <span className="text-xs text-muted-foreground">
          via {nameText(names, actor, { part: "via" })}
        </span>
      ) : null}
    </span>
  );
}
