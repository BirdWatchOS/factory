// The task panel: the card at the top of a task's thread, with its title, state, people,
// needs, labels and the changes you may make. Every change shows at once (optimistic).
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (title row, h2, meta
// line, meta rows) and apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx (meta rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CircleCheckIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  CircleXIcon,
  CornerDownRightIcon,
  HashIcon,
  LinkIcon,
  Link2Icon,
  type LucideIcon,
  PencilIcon,
  TagIcon,
  TimerIcon,
  UserIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import { ActorName } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { CopyButton } from "~/components/copy-button";
import { LabelChips, visibleLabels } from "~/components/label-chips";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { type ActorOption, ActorCombobox } from "~/components/pickers/actor-combobox";
import { type TaskOption, TaskCombobox } from "~/components/pickers/task-combobox";
import { appOrigin, MessageText } from "~/components/message-text";
import { LeasePill, TaskStateGlyph } from "~/components/task-state";
import { RelativeTime } from "~/components/time";
import { q, useMe } from "~/data/queries";
import { api } from "~/lib/api";
import { type MessageView, type TaskView, type Thread, titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";

import { useSetLabels } from "./mutations";
import { taskQueries } from "./queries";
import { isOwnActor } from "./task-list-model";
import { TaskActionBar, TaskStateMenu } from "./task-action-buttons";
import { type TaskActions, type TaskRights, useTaskActions } from "./task-actions";

type TaskRef = Thread["needs"][number];

/** The task's link, for "Copy link". */
function taskLink(board: string, root: MessageView): string {
  const channel = root.channel.split("/").map(encodeURIComponent).join("/");
  return `${appOrigin()}/board/${encodeURIComponent(board)}/c/${channel}?thread=${root.id}`;
}

/** Are all of these tasks completed? Undefined when one of them is unknown. */
function allCompleted(ids: readonly string[], states: ReadonlyMap<string, TaskView["state"]>) {
  let unknown = false;
  for (const id of ids) {
    const state = states.get(id);
    if (state === undefined) unknown = true;
    else if (state !== "completed") return false;
  }
  return unknown ? undefined : true;
}

export function TaskDetails({
  board,
  root,
  task,
  rights,
  className,
}: {
  board: string;
  /** The task's root message. */
  root: MessageView;
  /** root.task, passed apart so the caller has already checked it is a task. */
  task: TaskView;
  /** Your rights on the task's channel; the thread query's rights fit. */
  rights: TaskRights;
  className?: string;
}) {
  const titleId = useId();
  const me = useMe();
  const thread = useQuery(q.thread(board, root.id)).data ?? null;
  const needsRefs = thread?.needs ?? [];
  const dependents = thread?.dependents ?? [];
  const states = new Map(needsRefs.map((ref) => [ref.id, ref.state]));
  const needsMet = thread ? allCompleted(task.needs, states) : undefined;
  const taskRoot = root.task === task ? root : { ...root, task };
  const actions = useTaskActions(taskRoot, rights, needsMet === undefined ? {} : { needsMet });
  const title = titleOf(root.text) || `Task #${root.id}`;

  return (
    <section
      aria-labelledby={titleId}
      className={cn("flex flex-col gap-3 border-border/60 border-b pt-3 pb-3", className)}
    >
      <div className="flex min-h-7 items-center gap-1 px-4 text-muted-foreground text-xs">
        <Link
          className="inline-flex min-w-0 items-center gap-0.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          params={{ board, _splat: root.channel }}
          to="/board/$board/c/$"
        >
          <HashIcon aria-hidden="true" className="size-3" />
          <span className="truncate">{root.channel}</span>
        </Link>
        <span aria-hidden="true">·</span>
        <span className="shrink-0 font-mono tabular-nums">#{root.id}</span>
        <span className="flex-1" />
        <TaskStateMenu actions={actions} state={task.state} />
        <CopyButton icon={LinkIcon} label="Copy link" value={() => taskLink(board, root)} />
      </div>

      <div className="flex flex-col gap-1 px-4">
        <h2 className="text-balance break-words font-semibold text-base leading-snug" id={titleId}>
          {title}
        </h2>
        <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-xs">
          <span>
            Owned by <ActorName actor={task.owner} className="font-normal text-muted-foreground" />
          </span>
          <span aria-hidden="true">·</span>
          <span>
            created <RelativeTime at={root.createdAt} />
          </span>
          {task.updatedAt > root.createdAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                updated <RelativeTime at={task.updatedAt} />
              </span>
            </>
          ) : null}
        </p>
      </div>

      <dl className="flex flex-col px-4">
        <AssigneeRow actions={actions} me={me} task={task} />
        {task.claim ? (
          <MetaRow icon={TimerIcon} label="Claim">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Avatar actor={task.claim.actor} size="xs" />
              <ActorName actor={task.claim.actor} />
              <LeasePill until={task.claim.until} />
              {actions.mine ? (
                <span className="text-muted-foreground">held in this tab</span>
              ) : actions.claimedElsewhere ? (
                <span className="text-muted-foreground">held in another tab</span>
              ) : null}
            </span>
          </MetaRow>
        ) : null}
        <NeedsRow
          actions={actions}
          board={board}
          needsRefs={needsRefs}
          rootId={root.id}
          task={task}
        />
        {dependents.length > 0 ? (
          <MetaRow icon={CornerDownRightIcon} label="Needed by">
            <TaskRefChips refs={dependents} />
          </MetaRow>
        ) : null}
        <LabelsRow board={board} canEdit={rights.label && !root.deleted} root={root} />
      </dl>

      <StatusCallout actions={actions} me={me.actor} task={task} />

      <TaskActionBar actions={actions} className="border-border/60 border-t px-4 pt-3" />
      {actions.dialog}
    </section>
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
    <div className="grid min-h-8 grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 py-0.5 text-xs">
      <dt className="flex items-center gap-1.5 text-muted-foreground">
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        {label}
      </dt>
      <dd className="flex min-w-0 items-center">{children}</dd>
    </div>
  );
}

function AssigneeRow({
  actions,
  task,
  me,
}: {
  actions: TaskActions;
  task: TaskView;
  me: { principal: string };
}) {
  // A skipped query, not enabled: false: a disabled query would still hold a Convex subscription.
  const mentionables = useQuery(
    actions.canAssign ? q.mentionables() : convexQuery(api.board.mentionables, "skip"),
  ).data;
  if (!actions.canAssign) {
    return (
      <MetaRow icon={UserIcon} label="Assignee">
        {task.for ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <Avatar actor={task.for} size="xs" />
            <ActorName actor={task.for} />
          </span>
        ) : (
          <span className="text-muted-foreground">Anyone allowed</span>
        )}
      </MetaRow>
    );
  }
  // The server lets you assign only your own actors: you, or one of your agents.
  const options: ActorOption[] = (mentionables ?? []).filter((option) =>
    isOwnActor(option.actor, me.principal),
  );
  if (task.for && !options.some((option) => option.actor === task.for)) {
    options.unshift({ actor: task.for, name: task.for, kind: "person" });
  }
  return (
    <MetaRow icon={UserIcon} label="Assignee">
      <ActorCombobox
        actors={options}
        className="-ms-2 max-w-full"
        clearLabel="Anyone allowed"
        disabled={actions.pending}
        label="Assignee"
        onChange={actions.assign}
        placeholder="Anyone allowed"
        value={task.for}
        variant="ghost"
      />
    </MetaRow>
  );
}

function TaskRefChips({ refs }: { refs: readonly TaskRef[] }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {refs.map((ref) => (
        <Link
          className="inline-flex h-6 max-w-56 items-center gap-1 rounded-md border border-border/70 px-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          key={ref.id}
          search={threadSearch(ref.id)}
          to="."
        >
          <TaskStateGlyph className="size-3" state={ref.state} tooltip={false} />
          <span className="shrink-0 font-mono text-muted-foreground tabular-nums">#{ref.id}</span>
          <span className="min-w-0 truncate">{ref.title}</span>
        </Link>
      ))}
    </span>
  );
}

function NeedsRow({
  actions,
  board,
  rootId,
  task,
  needsRefs,
}: {
  actions: TaskActions;
  board: string;
  rootId: string;
  task: TaskView;
  needsRefs: readonly TaskRef[];
}) {
  const open = useQuery(
    actions.canChangeNeeds ? taskQueries.open(board) : convexQuery(api.board.tasks, "skip"),
  ).data;
  if (!actions.canChangeNeeds) {
    if (task.needs.length === 0) return null;
    return (
      <MetaRow icon={Link2Icon} label="Needs">
        <TaskRefChips refs={needsRefs} />
      </MetaRow>
    );
  }
  const options = new Map<string, TaskOption>();
  for (const ref of needsRefs) options.set(ref.id, ref);
  for (const summary of open?.tasks ?? []) {
    const state = summary.root.task?.state;
    if (!state || options.has(summary.root.id)) continue;
    options.set(summary.root.id, {
      id: summary.root.id,
      title: titleOf(summary.root.text),
      state,
      channel: summary.root.channel,
    });
  }
  const states = new Map([...options.values()].map((option) => [option.id, option.state]));
  return (
    <MetaRow icon={Link2Icon} label="Needs">
      <span className="flex min-w-0 flex-col items-start gap-1 py-0.5">
        <TaskCombobox
          className="-ms-2 max-w-full"
          disabled={actions.pending}
          exclude={[rootId]}
          label="Needs"
          onChange={(ids) => actions.setNeeds(ids, allCompleted(ids, states))}
          placeholder="Nothing"
          tasks={[...options.values()]}
          value={task.needs}
          variant="ghost"
        />
        {needsRefs.length > 0 ? <TaskRefChips refs={needsRefs} /> : null}
      </span>
    </MetaRow>
  );
}

function LabelsRow({
  board,
  root,
  canEdit,
}: {
  board: string;
  root: MessageView;
  canEdit: boolean;
}) {
  const setLabels = useSetLabels();
  const shown = visibleLabels(root.labels);
  if (!canEdit && shown.length === 0) return null;

  const change = (next: Record<string, string>) => {
    const set: Record<string, string> = {};
    const unset: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      if (key.startsWith("board.")) continue;
      if (root.labels[key] !== value) set[key] = value;
    }
    for (const [key] of shown) {
      if (!(key in next)) unset.push(key);
    }
    if (Object.keys(set).length === 0 && unset.length === 0) return;
    setLabels.mutate({
      board,
      id: root.id,
      ...(Object.keys(set).length > 0 ? { set } : {}),
      ...(unset.length > 0 ? { unset } : {}),
    });
  };

  return (
    <MetaRow icon={TagIcon} label="Labels">
      <span className="flex min-w-0 flex-wrap items-center gap-1">
        {shown.length > 0 ? (
          <LabelChips labels={root.labels} />
        ) : (
          <span className="text-muted-foreground">None</span>
        )}
        {canEdit ? (
          <Popover>
            <PopoverTrigger
              render={
                <Button
                  aria-label="Edit labels"
                  size="icon-xs"
                  type="button"
                  variant="ghost-muted"
                />
              }
            >
              <PencilIcon aria-hidden="true" />
            </PopoverTrigger>
            <PopoverPopup align="start" className="w-80">
              <PopoverTitle className="mb-2 font-medium text-sm">Labels</PopoverTitle>
              <LabelsEditor onChange={change} value={root.labels} />
            </PopoverPopup>
          </Popover>
        ) : null}
      </span>
    </MetaRow>
  );
}

const HOLD_TITLES: Record<string, string> = {
  needs_input: "Waiting for an answer",
  awaiting_approval: "Waiting for approval",
  edited: "On hold: the brief changed",
};

function StatusCallout({
  task,
  actions,
  me,
}: {
  task: TaskView;
  actions: TaskActions;
  me: string;
}) {
  if (task.state === "blocked" && task.hold) {
    return (
      <div className="flex flex-col gap-2 px-4">
        <Alert role="status" size="compact" variant="warning">
          <CirclePauseIcon />
          <AlertTitle>{HOLD_TITLES[task.hold.kind ?? ""] ?? "On hold"}</AlertTitle>
          <AlertDescription>
            <MessageText className="text-current text-xs" me={me} text={task.hold.reason} />
            <span className="text-current/80">
              <ActorName actor={task.hold.by} className="text-current" /> ·{" "}
              <RelativeTime at={task.hold.at} />
            </span>
          </AlertDescription>
        </Alert>
        {actions.canAnswer ? <InlineAnswer actions={actions} /> : null}
      </div>
    );
  }
  if (task.state === "failed") {
    return (
      <div className="px-4">
        <Alert role="status" size="compact" variant="error">
          <CircleXIcon />
          <AlertTitle>Failed</AlertTitle>
          {task.reason ? (
            <AlertDescription>
              <MessageText className="text-current text-xs" me={me} text={task.reason} />
            </AlertDescription>
          ) : null}
        </Alert>
      </div>
    );
  }
  if (task.state === "completed") {
    return (
      <div className="px-4">
        <Alert role="status" size="compact" variant="success">
          <CircleCheckIcon />
          <AlertTitle>Completed</AlertTitle>
          {task.result ? (
            <AlertDescription>
              <MessageText className="text-xs" me={me} text={task.result} />
            </AlertDescription>
          ) : null}
        </Alert>
      </div>
    );
  }
  if (task.state === "canceled") {
    return (
      <div className="px-4">
        <Alert role="status" size="compact">
          <CircleSlashIcon />
          <AlertTitle>Canceled</AlertTitle>
          {task.reason ? (
            <AlertDescription>
              <MessageText className="text-xs" me={me} text={task.reason} />
            </AlertDescription>
          ) : null}
        </Alert>
      </div>
    );
  }
  return null;
}

/** Answer a needs_input hold right here: the answer is posted in the thread, then unblocks. */
export function InlineAnswer({
  actions,
  className,
  autoFocus = false,
}: {
  actions: TaskActions;
  className?: string;
  autoFocus?: boolean;
}) {
  const fieldId = useId();
  const [text, setText] = useState("");
  const ready = text.trim().length > 0 && text.length <= 10_000 && !actions.pending;
  const send = () => {
    if (!ready) return;
    actions.answer(text);
    setText("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      send();
    }
  };
  return (
    <form
      className={cn("flex flex-col gap-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label className="sr-only" htmlFor={fieldId}>
        Your answer
      </label>
      <Textarea
        autoFocus={autoFocus}
        id={fieldId}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Write your answer"
        rows={2}
        size="sm"
        value={text}
      />
      <div className="flex items-center justify-end gap-2">
        <Button disabled={!ready} size="xs" type="submit">
          {actions.pending ? <Spinner className="size-3" /> : null}
          Answer and unblock
        </Button>
      </div>
    </form>
  );
}
