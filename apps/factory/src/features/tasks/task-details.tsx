// Task details above its links and chat: title, brief, state, people, needs and labels.
// Every change shows at once (optimistic).
// After t3code@cba2f06 apps/web/src/components/issue/IssueDetailPanel.tsx (title row, h2, meta
// line, meta rows) and apps/web/src/components/pullRequest/PullRequestSummaryTab.tsx (meta rows).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button, InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useQuery } from "@tanstack/react-query";
import { Link } from "~/lib/router";
import {
  CircleCheckIcon,
  CircleAlertIcon,
  CalendarIcon,
  CircleDotIcon,
  CircleSlashIcon,
  CircleXIcon,
  CornerDownRightIcon,
  CornerUpLeftIcon,
  LockIcon,
  type LucideIcon,
  ChevronDownIcon,
  TagIcon,
  PencilIcon,
  BotIcon,
  ChevronRightIcon,
  UserRoundCheckIcon,
  UserRoundIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ActorName, authorDisplay } from "~/components/actor-name";
import { Avatar, actorKind } from "~/components/avatar";
import { LabelChips, visibleLabels } from "~/components/label-chips";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { type ActorOption, ActorCombobox } from "~/components/pickers/actor-combobox";
import { type TaskOption, TaskCombobox } from "~/components/pickers/task-combobox";
import { appOrigin, MessageText } from "~/components/message-text";
import { LeaseChip, TaskStateGlyph } from "~/components/task-state";
import { ClockTime, RelativeTime } from "~/components/time";
import { useActorNames } from "~/features/chat/queries";
import { useEditMutation } from "~/features/chat/mutations";
import { useHoldScrollPosition } from "~/features/chat/message/hold-scroll-position";
import { AttachmentList } from "~/features/files/attachment-list";
import { TaskChatFiles } from "~/features/files/task-files";
import { boardQuery } from "~/data/board-query";
import { q, useMe } from "~/data/queries";
import { api } from "~/lib/api";
import { type MessageView, type TaskView, type Thread, actorName } from "~/lib/board";
import { messageAddress, taskSearch } from "~/lib/navigation";
import { oneLineTitle } from "~/lib/title";
import { PANEL_INSET_CLASS } from "~/shell/panel-width";

import { useSetLabels } from "./mutations";
import { taskQueries } from "./queries";
import { isOwnActor } from "./task-list-model";
import { TaskActionBar, TaskStateMenu } from "./task-action-buttons";
import { taskClaimNote } from "./task-action-note";
import { type TaskActions, type TaskRights, useTaskActions } from "./task-actions";
import { taskHeading, taskTitle } from "./task-title";
import { useTaskDetailsStore } from "./task-details-store";

type TaskRef = Thread["needs"][number];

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
  embedded = false,
}: {
  board: string;
  /** The task's root message. */
  root: MessageView;
  /** root.task, passed apart so the caller has already checked it is a task. */
  task: TaskView;
  /** Your rights on the task; the thread query's rights fit. */
  rights: TaskRights;
  className?: string;
  embedded?: boolean;
}) {
  const titleId = useId();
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
  const states = new Map(needsRefs.map((ref) => [ref.id, ref.state]));
  const needsMet = thread ? allCompleted(task.needs, states) : undefined;
  const taskRoot = root.task === task ? root : { ...root, task };
  const actions = useTaskActions(taskRoot, rights, needsMet === undefined ? {} : { needsMet });
  const note = taskClaimNote(actions, names);
  const { brief } = taskHeading(root);
  const briefFiles = !root.deleted && (root.attachments?.length ?? 0) > 0;
  // A waiting task's blockers are why it waits: keep them beside its state, out of Details.
  const needsShown = task.state === "waiting" && task.needs.length > 0;
  const needsRow = (
    <NeedsRow actions={actions} board={board} needsRefs={needsRefs} rootId={root.id} task={task} />
  );

  return (
    <section
      aria-label={embedded ? "Task details" : undefined}
      aria-labelledby={embedded ? undefined : titleId}
      className={cn(
        "flex flex-col gap-2",
        PANEL_INSET_CLASS,
        // Embedded in the panel's scroller, just under the panel header.
        embedded ? "pt-1 pb-2" : "border-border border-b pt-4 pb-4",
        className,
      )}
    >
      {/* In the panel the header already shows the title (and edits it), so only the brief is here. */}
      {!embedded || brief || briefFiles ? (
        <div className="flex flex-col gap-1">
          {!embedded ? (
            <TaskTitleHeading
              board={board}
              canEdit={
                !root.deleted &&
                (root.author.actor === me.actor || root.author.principal === me.principal)
              }
              embedded={embedded}
              key={root.id}
              me={me.actor}
              root={root}
              titleId={titleId}
            />
          ) : null}
          {brief ? <TaskBrief brief={brief} key={brief} me={me.actor} /> : null}
          {/* The root row hides its body here, so the brief's files show under the brief, also
              when the brief has no text. */}
          {briefFiles ? (
            <AttachmentList
              className="mt-0"
              message={root}
              messageLink={() => messageAddress(appOrigin(), board, root)}
            />
          ) : null}
        </div>
      ) : null}

      {/* The chat's files, not the brief's (they show just above). */}
      <TaskChatFiles board={board} root={root} />

      <dl className="flex flex-col gap-2">
        {!embedded ? (
          <MetaRow icon={CircleDotIcon} label="Status">
            <TaskStateMenu actions={actions} state={task.state} />
          </MetaRow>
        ) : null}
        <AssigneeRow
          actions={actions}
          board={board}
          me={me}
          names={names}
          note={note}
          task={task}
        />
        {needsShown ? needsRow : null}
      </dl>

      <TaskActionBar actions={actions} showOverflow={!embedded} />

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
          <LabelsRow board={board} canEdit={rights.label && !root.deleted} root={root} />
          <MetaRow icon={UserRoundIcon} label="Owner">
            <AssigneeIdentity actor={task.owner} names={names} showVia />
          </MetaRow>
          {needsShown ? null : needsRow}
          {dependents.length > 0 ? (
            <MetaRow icon={CornerDownRightIcon} label="Blocks">
              <TaskRefLinks refs={dependents} />
            </MetaRow>
          ) : null}
          <MetaRow icon={CalendarIcon} label="Created">
            <span className="-ml-2 flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-2">
              <ActorName
                actor={root.author.actor}
                compact
                className="font-normal"
                name={names.get(root.author.actor)}
              />
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
              <ClockTime
                at={root.createdAt}
                className="shrink-0 text-xs font-normal text-muted-foreground"
              />
            </span>
          </MetaRow>
        </dl>
      </div>

      <StatusCallout actions={actions} me={me.actor} task={task} />

      {actions.dialog}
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

/** The same inline edit as the thread header, with a keyboard entry beside the heading. */
function TaskTitleHeading({
  board,
  root,
  titleId,
  me,
  canEdit,
  embedded,
}: {
  board: string;
  root: MessageView;
  titleId: string;
  me: string;
  canEdit: boolean;
  embedded: boolean;
}) {
  const edit = useEditMutation();
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const plainTitle = taskTitle(root);
  const { title, legacy } = taskHeading(root);
  const begin = () => {
    setDraft(plainTitle);
    active.current = true;
    setEditing(true);
  };
  const finish = (save: boolean) => {
    // Enter and the input's blur can happen together. Commit only once.
    if (!active.current) return;
    active.current = false;
    setEditing(false);
    const value = draft.trim();
    if (save && canEdit && value && value !== plainTitle) {
      edit.mutate({ board, id: root.id, title: value });
    }
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  return (
    <div className="group/title flex items-start gap-2">
      {editing ? (
        <input
          aria-label="Task title"
          autoFocus
          className="-mx-1 w-full min-w-0 flex-1 rounded-md bg-background px-1 text-base font-semibold leading-5.5 text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20"
          id={titleId}
          maxLength={200}
          onBlur={() => finish(true)}
          onChange={(event) => setDraft(oneLineTitle(event.target.value))}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              finish(false);
            } else if (event.key === "Enter") {
              event.preventDefault();
              finish(true);
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain");
            if (!/[\r\n]/.test(text)) return;
            event.preventDefault();
            const input = event.currentTarget;
            const start = input.selectionStart ?? 0;
            const end = input.selectionEnd ?? start;
            setDraft(
              (draft.slice(0, start) + text.replace(/[\r\n]+/g, " ") + draft.slice(end)).slice(
                0,
                200,
              ),
            );
          }}
          value={draft}
        />
      ) : (
        <h2
          className={cn(
            "min-w-0 flex-1 break-words text-base font-semibold leading-5.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/20",
            canEdit && "cursor-text",
          )}
          id={titleId}
          onClick={canEdit ? begin : undefined}
          ref={heading}
          tabIndex={-1}
        >
          {legacy ? <MessageText inline me={me} text={title ?? `Task #${root.id}`} /> : title}
        </h2>
      )}
      {canEdit && !editing ? (
        <span className="-my-px inline-flex shrink-0 opacity-0 group-hover/title:opacity-100 group-focus-within/title:opacity-100 [@media(pointer:coarse)]:opacity-100">
          <SharedTooltipTrigger
            label="Edit title"
            render={
              <Button
                aria-label="Edit title"
                onClick={begin}
                size="icon-xs"
                type="button"
                variant="ghost"
              />
            }
          >
            <PencilIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>
        </span>
      ) : null}
      {!embedded ? (
        <span className="shrink-0 font-mono text-muted-foreground text-xs leading-5.5 tabular-nums">
          #{root.id}
        </span>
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

function AssigneeRow({
  actions,
  board,
  task,
  me,
  names,
  note,
}: {
  actions: TaskActions;
  board: string;
  task: TaskView;
  me: { principal: string };
  names: ReadonlyMap<string, string>;
  note: string | null;
}) {
  // A skipped query when you cannot assign: one shared cache entry that fetches nothing.
  const mentionables = useQuery(
    actions.canAssign ? q.mentionables(board) : boardQuery(api.board.mentionables, "skip"),
  ).data;
  // The server lets you assign only your own actors: you, or one of your agents.
  const options: ActorOption[] = (mentionables ?? []).filter((option) =>
    isOwnActor(option.actor, me.principal),
  );
  if (task.for && !options.some((option) => option.actor === task.for)) {
    options.unshift({
      actor: task.for,
      name: names.get(task.for) ?? actorName(task.for),
      kind: actorKind(task.for),
    });
  }
  const actor = task.claim?.actor ?? task.for;
  const author = actor ? authorDisplay(actor, names) : null;
  const assignedElsewhere = Boolean(task.claim && task.for && task.for !== task.claim.actor);
  return (
    <MetaRow
      icon={actor && actorKind(actor) === "agent" ? BotIcon : UserRoundCheckIcon}
      label="Assignee"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
        {actions.canAssign ? (
          <ActorCombobox
            actors={options}
            className="max-w-full"
            property
            clearLabel="Anyone allowed"
            disabled={actions.pending}
            displayActor={actor}
            showChevron
            label="Assignee"
            onChange={actions.assign}
            placeholder="Anyone allowed"
            value={task.for}
          />
        ) : actor ? (
          <AssigneeIdentity actor={actor} names={names} />
        ) : (
          <span className="-ml-2 inline-flex h-7 items-center rounded-md px-2 text-muted-foreground">
            Anyone allowed
          </span>
        )}
        {author?.via ? (
          <span className="min-w-0 truncate text-xs leading-4 text-muted-foreground">
            via {author.via}
          </span>
        ) : null}
        {note ? (
          <SharedTooltipTrigger
            label={note}
            render={
              <span
                role="img"
                aria-label={note}
                tabIndex={0}
                className="ms-1 inline-flex size-3.5 shrink-0 rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            <LockIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>
        ) : null}
        {task.claim ? (
          <>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <LeaseChip
              actor={task.claim.actor}
              until={task.claim.until}
              variant="text"
              length="long"
            />
          </>
        ) : null}
        {actions.claimedElsewhere ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-xs leading-4 text-muted-foreground">in another tab</span>
          </>
        ) : null}
        {assignedElsewhere && task.for ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-xs leading-4 text-muted-foreground">
              Assigned to {authorDisplay(task.for, names).name}
            </span>
          </>
        ) : null}
      </div>
    </MetaRow>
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
          <TaskStateGlyph
            className="mt-[3px] size-3.5 self-start"
            state={ref.state}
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
    actions.canChangeNeeds ? taskQueries.open(board) : boardQuery(api.board.tasks, "skip"),
  ).data;
  if (!actions.canChangeNeeds) {
    if (task.needs.length === 0) return null;
    return (
      <MetaRow icon={CornerUpLeftIcon} label="Blocked by">
        <TaskRefLinks refs={needsRefs} />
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
      title: taskTitle(summary.root, summary.title),
      state,
    });
  }
  const states = new Map([...options.values()].map((option) => [option.id, option.state]));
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
          disabled={actions.pending}
          exclude={[rootId]}
          label="Needs"
          onChange={(ids) => actions.setNeeds(ids, allCompleted(ids, states))}
          placeholder="Nothing"
          tasks={[...options.values()]}
          value={task.needs}
          variant="ghost"
        />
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
      {canEdit ? (
        <Popover>
          <SharedTooltipTrigger
            label="Edit labels"
            render={
              <PopoverTrigger
                render={
                  <Button
                    aria-label="Edit labels"
                    className="group/property -ms-2 min-w-0 max-w-full"
                    size="compact"
                    type="button"
                    variant={shown.length === 0 ? "ghost-muted" : "ghost"}
                  />
                }
              />
            }
          >
            {shown.length > 0 ? (
              <LabelChips labels={root.labels} className="flex-nowrap overflow-hidden" />
            ) : (
              "Add label"
            )}
            <ChevronDownIcon
              aria-hidden="true"
              className="size-3 text-muted-foreground opacity-0 group-hover/property:opacity-100 group-focus-visible/property:opacity-100"
            />
          </SharedTooltipTrigger>
          <PopoverPopup align="start" className="w-80">
            <PopoverTitle className="mb-2">Labels</PopoverTitle>
            <LabelsEditor onChange={change} value={root.labels} />
          </PopoverPopup>
        </Popover>
      ) : shown.length > 0 ? (
        <span className="-ml-2 inline-flex min-h-7 items-center rounded-md px-2">
          <LabelChips labels={root.labels} />
        </span>
      ) : (
        <span className="-ml-2 inline-flex h-7 items-center rounded-md px-2 text-muted-foreground">
          None
        </span>
      )}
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
      <div className="flex flex-col gap-2">
        <Alert role="status" size="compact" variant="error">
          <CircleAlertIcon />
          <AlertTitle>{HOLD_TITLES[task.hold.kind ?? ""] ?? "On hold"}</AlertTitle>
          <AlertDescription>
            <MessageText className="text-current text-xs" me={me} text={task.hold.reason} />
            <span className="text-current/80">
              <ActorName actor={task.hold.by} className="font-normal text-current" /> ·{" "}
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
      <div>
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
      <div>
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
      <div>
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

/** Answer a needs_input hold here: the answer is posted in the task's chat, then unblocks. */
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
          {actions.pending ? <Spinner className="size-3.5" /> : null}
          Answer and unblock
        </Button>
      </div>
    </form>
  );
}
