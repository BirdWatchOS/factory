// "New task": a title, an optional Markdown description, and chips for its channel, assignee,
// needs and labels. The new row shows at once (optimistic) and opens in the side panel once the
// server has given it a number. Cmd/Ctrl+Enter creates it. Create task is never disabled: a
// draft that cannot be sent says why. A board with no channels offers to make one first.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Checkbox } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Kbd, KbdGroup } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { Switch } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/switch";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, CircleAlertIcon, HashIcon, TagIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { LabelChips, visibleLabels } from "~/components/label-chips";
import { ActorCombobox, type ActorOption } from "~/components/pickers/actor-combobox";
import { ChannelSelect } from "~/components/pickers/channel-select";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { TaskCombobox, type TaskOption } from "~/components/pickers/task-combobox";
import { q, useMe } from "~/data/queries";
import { newClaimToken, newKey, titleOf } from "~/lib/board";
import { threadSearch } from "~/lib/navigation";
import { useShell } from "~/shell/shell-context";

import { modKeyLabel } from "./mod-key";
import { useCreateTask } from "./mutations";
import { taskQueries } from "./queries";
import { isOwnActor } from "./task-list-model";

const MAX_TEXT = 10_000;

interface Draft {
  title: string;
  description: string;
  channel: string | null;
  assignee: string | null;
  needs: string[];
  labels: Record<string, string>;
  claim: boolean;
}

const EMPTY: Draft = {
  title: "",
  description: "",
  channel: null,
  assignee: null,
  needs: [],
  labels: {},
  claim: false,
};

/** The channel a new task goes to when none is picked: tasks, then general, then the first. */
function defaultChannel(channels: readonly string[], preferred: string | undefined): string | null {
  if (preferred && channels.includes(preferred)) return preferred;
  if (channels.includes("tasks")) return "tasks";
  if (channels.includes("general")) return "general";
  return channels[0] ?? null;
}

export function NewTaskDialog({
  board,
  open,
  onOpenChange,
  channel,
}: {
  board: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The channel to start with, such as the one you are in. */
  channel?: string | undefined;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {open ? <NewTaskForm board={board} channel={channel} onOpenChange={onOpenChange} /> : null}
    </Dialog>
  );
}

// A draft that has to wait, per board, in the browser only: its create failed after the form
// closed, or the dialog closed to make a channel first. The dialog reopens with it. A create that
// fails while the form is still open puts the draft straight back in.
const keptDrafts = new Map<string, Draft>();

function NewTaskForm({
  board,
  channel: preferred,
  onOpenChange,
}: {
  board: string;
  channel: string | undefined;
  onOpenChange: (open: boolean) => void;
}) {
  const baseId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const me = useMe();
  const shell = useShell();
  const navigate = useNavigate();
  const create = useCreateTask();
  // Whether this form is still on screen when a create answers.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [draft, setDraft] = useState<Draft>(() => {
    const failed = keptDrafts.get(board);
    keptDrafts.delete(board);
    return failed ?? EMPTY;
  });
  const [another, setAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sidebar = useQuery(q.sidebar(board)).data;
  const channels = (sidebar?.channels ?? []).map((c) => c.path);
  const noChannels = sidebar !== undefined && channels.length === 0;
  const mentionables = useQuery(q.mentionables()).data ?? [];
  const openTasks = useQuery(taskQueries.open(board)).data?.tasks ?? [];

  const channel = draft.channel ?? defaultChannel(channels, preferred);
  // The server lets you assign only your own actors: you, or one of your agents.
  const assignees: ActorOption[] = mentionables.filter((option) =>
    isOwnActor(option.actor, me.principal),
  );
  const needOptions: TaskOption[] = openTasks.flatMap((summary) =>
    summary.root.task
      ? [
          {
            id: summary.root.id,
            title: titleOf(summary.root.text),
            state: summary.root.task.state,
            channel: summary.root.channel,
          },
        ]
      : [],
  );

  const title = draft.title.trim();
  const description = draft.description.trim();
  const text = description ? `${title}\n\n${description}` : title;
  const tooLong = text.length > MAX_TEXT;
  const ready = title.length > 0 && channel !== null && !tooLong;
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready || !channel) {
      if (!title) {
        setError("Give the task a title.");
        titleRef.current?.focus();
      } else if (noChannels) {
        setError("Create a channel first. Every task lives in a channel.");
      } else if (!channel) {
        setError("Pick a channel.");
      }
      // A draft that is too long already says so under the description.
      return;
    }
    const sent: Draft = { ...draft, channel };
    const token = draft.claim ? newClaimToken() : null;
    // mutateAsync, not mutate with callbacks: the form unmounts as the dialog closes, and the
    // outcome must still open the new task, or bring the dialog back on failure.
    create
      .mutateAsync({
        board,
        channel,
        text,
        idempotencyKey: newKey(),
        ...(draft.needs.length > 0 ? { needs: draft.needs } : {}),
        ...(visibleLabels(draft.labels).length > 0 ? { labels: draft.labels } : {}),
        ...(draft.assignee ? { for: draft.assignee } : {}),
        ...(token ? { claim: true, token } : {}),
      })
      .then((result) => {
        if (!another) void navigate({ to: ".", search: threadSearch(result.task.id) });
      })
      .catch(() => {
        // The toast says what went wrong; what you wrote comes back: into the open form, or
        // into the dialog when it opens again.
        if (mounted.current) {
          setDraft(sent);
          titleRef.current?.focus();
          return;
        }
        keptDrafts.set(board, sent);
        onOpenChange(true);
      });
    setError(null);
    if (another) {
      setDraft({ ...EMPTY, channel, assignee: draft.assignee, labels: draft.labels });
      titleRef.current?.focus();
    } else {
      onOpenChange(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      submit();
    }
  };

  const errorId = `${baseId}-error`;
  const labelCount = visibleLabels(draft.labels).length;

  return (
    <DialogPopup className="max-w-xl">
      <form className="contents" onKeyDown={onKeyDown} onSubmit={submit}>
        <DialogHeader className="pb-1">
          <DialogTitle className="text-base">New task</DialogTitle>
          <DialogDescription className="sr-only">
            The first line is the task's title. People and agents with access to its channel can
            claim it.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          <input
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error !== null && !title ? true : undefined}
            aria-label="Title"
            autoFocus
            className="w-full bg-transparent font-medium text-base text-foreground outline-none placeholder:text-placeholder"
            maxLength={300}
            onChange={(event) => update({ title: event.target.value })}
            placeholder="Task title"
            ref={titleRef}
            value={draft.title}
          />
          <Textarea
            aria-label="Description"
            className="min-h-24 text-sm"
            onChange={(event) => update({ description: event.target.value })}
            placeholder="Add a description (Markdown works)"
            rows={4}
            value={draft.description}
          />
          {noChannels ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
              <span className="text-muted-foreground">Create a channel first</span>
              <Button
                className="ms-auto"
                onClick={() => {
                  if (draft.title.trim() || draft.description.trim()) keptDrafts.set(board, draft);
                  onOpenChange(false);
                  shell.openCreateChannel();
                }}
                size="xs"
                type="button"
                variant="outline"
              >
                <HashIcon aria-hidden="true" />
                Create a channel
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            {noChannels ? null : (
              <ChannelSelect
                channels={channels}
                label="Channel"
                onChange={(path) => update({ channel: path })}
                value={channel}
              />
            )}
            <ActorCombobox
              actors={assignees}
              clearLabel="Anyone allowed"
              label="Assignee"
              onChange={(actor) => update({ assignee: actor })}
              placeholder="Assignee"
              value={draft.assignee}
            />
            <TaskCombobox
              label="Needs"
              onChange={(ids) => update({ needs: ids })}
              placeholder="Needs"
              tasks={needOptions}
              value={draft.needs}
            />
            <Popover>
              <PopoverTrigger render={<Button size="xs" type="button" variant="outline" />}>
                <TagIcon aria-hidden="true" className="opacity-60" />
                <span className={cn(labelCount === 0 && "text-muted-foreground")}>
                  {labelCount === 0
                    ? "Labels"
                    : `${labelCount} ${labelCount === 1 ? "label" : "labels"}`}
                </span>
                <ChevronDownIcon aria-hidden="true" className="opacity-60" />
              </PopoverTrigger>
              <PopoverPopup align="start" className="w-80">
                <PopoverTitle className="mb-2 font-medium text-sm">Labels</PopoverTitle>
                <LabelsEditor onChange={(labels) => update({ labels })} value={draft.labels} />
              </PopoverPopup>
            </Popover>
          </div>
          {labelCount > 0 ? <LabelChips labels={draft.labels} /> : null}
          {tooLong ? (
            <p className="text-destructive-foreground text-xs" role="alert">
              A task is at most 10,000 characters. This one has{" "}
              {text.length.toLocaleString("en-US")}.
            </p>
          ) : null}
          {error ? (
            <Alert id={errorId} variant="error">
              <CircleAlertIcon />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogPanel>
        <DialogFooter className="items-center sm:justify-start">
          <Label className="font-normal">
            <Checkbox
              checked={draft.claim}
              onCheckedChange={(checked) => update({ claim: checked === true })}
            />
            Claim it now
          </Label>
          <Label className="font-normal">
            <Switch
              checked={another}
              onCheckedChange={(checked) => setAnother(checked)}
              size="sm"
            />
            Create another
          </Label>
          <span className="hidden flex-1 sm:block" />
          <Button aria-describedby={error ? errorId : undefined} type="submit">
            Create task
            <KbdGroup className="ms-1 hidden sm:inline-flex">
              <Kbd className="bg-white/15 text-current">{modKeyLabel()}</Kbd>
              <Kbd className="bg-white/15 text-current">↵</Kbd>
            </KbdGroup>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
