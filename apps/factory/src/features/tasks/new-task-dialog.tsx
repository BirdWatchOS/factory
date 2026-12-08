// New standalone tasks: a title, Markdown brief and optional links. Failed drafts survive closing.
import { ButtonKbd } from "~/components/button-kbd";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import {
  Popover,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/popover";
import { Switch } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/switch";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  MessagesSquareIcon,
  LockIcon,
  TagIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { LabelChips, visibleLabels } from "~/components/label-chips";
import { ActorCombobox, type ActorOption } from "~/components/pickers/actor-combobox";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { TaskCombobox, type TaskOption } from "~/components/pickers/task-combobox";
import { q, useMe } from "~/data/queries";
import { errorText, newClaimToken, newKey } from "~/lib/board";
import { taskSearch } from "~/lib/navigation";
import { Chip } from "~/components/chip";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { RootPicker, type PickedRoot } from "~/features/links/root-picker";
import { oneLineTitle } from "~/lib/title";

import { modKeyLabel } from "./mod-key";
import { useCreateTask } from "./mutations";
import { taskQueries } from "./queries";
import { isOwnActor } from "./task-list-model";
import { taskTitle } from "./task-title";

const MAX_TEXT = 10_000;

interface Draft {
  title: string;
  description: string;
  picked: PickedRoot[];
  assignee: string | null;
  needs: string[];
  labels: Record<string, string>;
  claim: boolean;
}

const EMPTY: Draft = {
  title: "",
  description: "",
  picked: [],
  assignee: null,
  needs: [],
  labels: {},
  claim: false,
};

const MarkdownField = lazy(() =>
  import("~/features/chat/composer/markdown-field").then((module) => ({
    default: module.MarkdownField,
  })),
);
const NO_LINKS: readonly PickedRoot[] = [];

export interface NewTaskDialogProps {
  board: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string | undefined;
  links?: readonly PickedRoot[] | undefined;
  onCreated?: ((taskId: string) => void) | undefined;
}

export function NewTaskDialog({
  board,
  open,
  onOpenChange,
  title,
  links = NO_LINKS,
  onCreated,
}: NewTaskDialogProps) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {open ? (
        <NewTaskForm
          board={board}
          title={title}
          links={links}
          onCreated={onCreated}
          onOpenChange={onOpenChange}
        />
      ) : null}
    </Dialog>
  );
}

// A refused create restores the draft into this form, or into the next form with the same links.
const keptDrafts = new Map<string, Draft>();

function NewTaskForm({
  board,
  title: prefill,
  links: locked,
  onCreated,
  onOpenChange,
}: Pick<NewTaskDialogProps, "board" | "title" | "onCreated" | "onOpenChange"> & {
  links: readonly PickedRoot[];
}) {
  const draftKey = JSON.stringify([board, ...locked.map((link) => link.id).sort()]);
  const baseId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const me = useMe();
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
    const failed = keptDrafts.get(draftKey);
    keptDrafts.delete(draftKey);
    return failed ?? { ...EMPTY, title: prefill ?? "" };
  });
  const [editorVersion, setEditorVersion] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [another, setAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mentionables = useQuery(q.mentionables()).data ?? [];
  const openTasks = useQuery(taskQueries.open(board)).data?.tasks ?? [];

  // The server lets you assign only your own actors: you, or one of your agents.
  const assignees: ActorOption[] = mentionables.filter((option) =>
    isOwnActor(option.actor, me.principal),
  );
  const needOptions: TaskOption[] = openTasks.flatMap((summary) =>
    summary.root.task
      ? [
          {
            id: summary.root.id,
            title: taskTitle(summary.root, summary.title),
            state: summary.root.task.state,
          },
        ]
      : [],
  );

  const title = draft.title.trim();
  const description = draft.description.trim();
  const tooLong = draft.description.length > MAX_TEXT;
  const allLinks = [...locked, ...draft.picked];
  const ready = title.length > 0 && !tooLong && allLinks.length <= 10;
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready) {
      if (!title) {
        setError("Give the task a title.");
        titleRef.current?.focus();
      }
      // A draft that is too long already says so under the description.
      return;
    }
    const sent = draft;
    const token = draft.claim ? newClaimToken() : null;
    // mutateAsync, not mutate with callbacks: the form unmounts as the dialog closes, and the
    // outcome must still open the new task, or bring the dialog back on failure.
    create
      .mutateAsync({
        board,
        title,
        ...(description ? { text: description } : {}),
        ...(allLinks.length ? { links: allLinks.map((link) => link.id) } : {}),
        idempotencyKey: newKey(),
        ...(draft.needs.length > 0 ? { needs: draft.needs } : {}),
        ...(visibleLabels(draft.labels).length > 0 ? { labels: draft.labels } : {}),
        ...(draft.assignee ? { for: draft.assignee } : {}),
        ...(token ? { claim: true, token } : {}),
      })
      .then((result) => {
        if (!another) {
          if (onCreated) onCreated(result.task.id);
          else void navigate({ to: ".", search: taskSearch(result.task.id) });
        }
      })
      .catch((cause: unknown) => {
        // The toast says what went wrong; what you wrote comes back: into the open form, or
        // into the dialog when it opens again.
        if (mounted.current) {
          setDraft(sent);
          setError(errorText(cause));
          setEditorVersion((version) => version + 1);
          titleRef.current?.focus();
          return;
        }
        keptDrafts.set(draftKey, sent);
        onOpenChange(true);
      });
    setError(null);
    if (another) {
      setDraft({ ...EMPTY, assignee: draft.assignee, labels: draft.labels });
      setEditorVersion((version) => version + 1);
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
      event.stopPropagation();
      submit();
    }
  };

  const errorId = `${baseId}-error`;
  const countId = `${baseId}-count`;
  const counterVisible = draft.title.length >= 180;
  const labelCount = visibleLabels(draft.labels).length;

  return (
    <DialogPopup className="max-w-xl" initialFocus={titleRef}>
      <form className="contents" onKeyDownCapture={onKeyDown} onSubmit={submit}>
        <DialogHeader>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription className="sr-only">
            Everyone on the board can see this task and join its discussion.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Input
                aria-describedby={
                  [error ? errorId : null, counterVisible ? countId : null]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                aria-invalid={error !== null && !title ? true : undefined}
                aria-label="Title"
                aria-required="true"
                autoFocus
                maxLength={200}
                onChange={(event) => {
                  // A title is one line: pasted breaks become spaces, control characters go.
                  update({ title: oneLineTitle(event.target.value) });
                  if (error) setError(null);
                }}
                placeholder="Title"
                ref={titleRef}
                value={draft.title}
              />
              {counterVisible ? (
                <span
                  id={countId}
                  className={cn(
                    "self-end text-xs text-muted-foreground tabular-nums",
                    draft.title.length >= 200 && "text-warning-foreground",
                  )}
                >
                  {draft.title.length}/200
                </span>
              ) : null}
            </div>
            <Suspense
              fallback={<div className="h-44 rounded-lg border border-input bg-background" />}
            >
              <MarkdownField
                key={editorVersion}
                initialMarkdown={draft.description}
                onChange={(description) => update({ description })}
                placeholder="Add a brief (Markdown works)"
                ariaLabel="Brief"
                onSubmit={() => submit()}
              />
            </Suspense>
            <div className="flex flex-wrap items-center gap-1.5">
              <ActorCombobox
                size="sm"
                actors={assignees}
                clearLabel="Anyone allowed"
                label="Assignee"
                onChange={(actor) => update({ assignee: actor })}
                placeholder="Assignee"
                value={draft.assignee}
              />
              <TaskCombobox
                size="sm"
                label="Needs"
                onChange={(ids) => update({ needs: ids })}
                placeholder="Needs"
                tasks={needOptions}
                value={draft.needs}
              />
              <Popover>
                <PopoverTrigger render={<Button size="sm" type="button" variant="outline" />}>
                  <TagIcon aria-hidden="true" className="opacity-60" />
                  <span className={cn(labelCount === 0 && "text-muted-foreground")}>
                    {labelCount === 0
                      ? "Labels"
                      : `${labelCount} ${labelCount === 1 ? "label" : "labels"}`}
                  </span>
                  <ChevronDownIcon aria-hidden="true" className="opacity-60" />
                </PopoverTrigger>
                <PopoverPopup align="start" className="w-80">
                  <PopoverTitle className="mb-2">Labels</PopoverTitle>
                  <LabelsEditor onChange={(labels) => update({ labels })} value={draft.labels} />
                </PopoverPopup>
              </Popover>
              <Popover open={linkOpen} onOpenChange={setLinkOpen}>
                <PopoverTrigger
                  render={
                    <Button
                      disabled={allLinks.length >= 10}
                      size="sm"
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  <MessagesSquareIcon aria-hidden="true" className="opacity-60" />
                  <span className={cn(allLinks.length === 0 && "text-muted-foreground")}>
                    {allLinks.length
                      ? `${allLinks.length} ${allLinks.length === 1 ? "thread" : "threads"}`
                      : "Link to threads"}
                  </span>
                  <ChevronDownIcon aria-hidden="true" className="opacity-60" />
                </PopoverTrigger>
                <PopoverPopup
                  align="start"
                  className="w-96 max-w-[calc(100vw-2rem)]"
                  padding="none"
                >
                  <PopoverTitle className="sr-only">Link to threads</PopoverTitle>
                  <RootPicker
                    board={board}
                    kinds={["thread"]}
                    exclude={[]}
                    linkedIds={allLinks.map((link) => link.id)}
                    suggestions={{ channel: locked[0]?.channel ?? null }}
                    onSelect={(picked) => {
                      if (allLinks.length >= 10 || allLinks.some((link) => link.id === picked.id))
                        return;
                      update({ picked: [...draft.picked, picked] });
                      setLinkOpen(false);
                    }}
                  />
                </PopoverPopup>
              </Popover>
            </div>
            {allLinks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {locked.map((link) => (
                  <SharedTooltipTrigger
                    key={link.id}
                    label="Linked to the thread you came from"
                    render={<Chip size="sm" className="max-w-full" />}
                  >
                    <MessagesSquareIcon aria-hidden />
                    <span className="truncate">{link.title}</span>
                    <LockIcon aria-hidden />
                  </SharedTooltipTrigger>
                ))}
                {draft.picked.map((link) => (
                  <Chip size="sm" className="max-w-full" key={link.id}>
                    <MessagesSquareIcon aria-hidden />
                    <span className="truncate">{link.title}</span>
                    <SharedTooltipTrigger
                      label={`Remove link to ${link.title}`}
                      render={
                        <Button
                          aria-label={`Remove link to ${link.title}`}
                          variant="ghost-muted"
                          size="icon-tiny"
                          type="button"
                          onClick={() =>
                            update({
                              picked: draft.picked.filter((picked) => picked.id !== link.id),
                            })
                          }
                        />
                      }
                    >
                      <XIcon aria-hidden className="size-3" />
                    </SharedTooltipTrigger>
                  </Chip>
                ))}
              </div>
            ) : null}
            {allLinks.length >= 10 ? (
              <p className="text-xs text-muted-foreground">
                A task can link to at most 10 threads when created.
              </p>
            ) : null}
            {labelCount > 0 ? <LabelChips labels={draft.labels} /> : null}
            {tooLong ? (
              <p className="text-destructive-foreground text-xs" role="alert">
                A task is at most 10,000 characters. This one has{" "}
                {draft.description.length.toLocaleString("en-US")}.
              </p>
            ) : null}
            {error ? (
              <Alert id={errorId} variant="error">
                <CircleAlertIcon />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter className="items-center sm:justify-start">
          <div className="flex flex-wrap items-center gap-4">
            <Label>
              <Switch
                checked={draft.claim}
                onCheckedChange={(checked) => update({ claim: checked })}
                size="sm"
              />
              Claim it now
            </Label>
            <Label>
              <Switch
                checked={another}
                onCheckedChange={(checked) => setAnother(checked)}
                size="sm"
              />
              Create another
            </Label>
          </div>
          <span className="hidden flex-1 sm:block" />
          <Button size="default" type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="default"
            aria-describedby={error ? errorId : undefined}
            type="submit"
            variant="default"
          >
            Create task
            <ButtonKbd keys={[modKeyLabel(), "↵"]} />
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
