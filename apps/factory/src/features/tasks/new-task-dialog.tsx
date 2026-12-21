// New standalone tasks, as in Linear: a title, a Markdown description, files, a status (Todo
// unless the caller picks one), a priority, an assignee, blockers, labels and optional links to
// threads and tasks. New linked task (a thread's or a task's Linked section) locks its root in.
// Failed drafts survive closing. Files pasted anywhere in the dialog or dropped on it go to the description's tray; Create
// waits for uploads still running, then creates the task.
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
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { Switch } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/switch";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "~/lib/router";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  LinkIcon,
  ListTodoIcon,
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
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { LabelChips, visibleLabels } from "~/components/label-chips";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { TaskCombobox, type TaskOption } from "~/components/pickers/task-combobox";
import { errorText, newKey, type TaskPriority, type TaskStatus } from "~/lib/board";
import { taskSearch } from "~/lib/navigation";
import { TaskStatusGlyph } from "~/components/task-status";
import { Chip } from "~/components/chip";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { RootPicker, type PickedRoot } from "~/features/links/root-picker";
import { useComposerFiles } from "~/features/files/composer-files";
import { useFileDrop } from "~/features/files/drop-target";
import { takePastedFiles } from "~/features/files/intake";
import {
  failedUploadText,
  inFlight,
  readyFileOf,
  uploadingLabel,
  uploads,
} from "~/features/files/upload-store";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { oneLineTitle } from "~/lib/title";

import { modKeyLabel } from "./mod-key";
import { useCreateTask } from "./mutations";
import { taskQueries } from "./queries";
import { AssigneeMenu, PriorityMenu, StatusMenu } from "./task-menus";
import { taskTitle } from "./task-title";

const MAX_TEXT = 10_000;

/** The Link button's words: "Link", or what is linked ("2 threads", "1 thread, 1 task"). */
export function linksLabel(links: readonly PickedRoot[]): string {
  const threads = links.filter((link) => link.kind === "thread").length;
  const tasks = links.length - threads;
  const parts = [
    threads ? `${threads} ${threads === 1 ? "thread" : "threads"}` : null,
    tasks ? `${tasks} ${tasks === 1 ? "task" : "tasks"}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "Link";
}

/** A linked root's chip text: a task with its number, a thread by its title. */
export function linkChipText(link: PickedRoot): string {
  return link.kind === "task" ? `#${link.id} ${link.title}` : link.title;
}

function LinkKindIcon({ link }: { link: PickedRoot }) {
  if (link.kind === "thread") return <MessagesSquareIcon aria-hidden />;
  return link.status ? (
    <TaskStatusGlyph status={link.status} tooltip={false} />
  ) : (
    <ListTodoIcon aria-hidden />
  );
}

interface Draft {
  title: string;
  description: string;
  picked: PickedRoot[];
  status: TaskStatus;
  priority: TaskPriority;
  assignee: string | null;
  blockedBy: string[];
  labels: Record<string, string>;
}

const EMPTY: Draft = {
  title: "",
  description: "",
  picked: [],
  status: "todo",
  priority: "none",
  assignee: null,
  blockedBy: [],
  labels: {},
};

/** What the new task starts with: a Tasks group's + sets its status or priority. */
export interface NewTaskPreset {
  status?: TaskStatus;
  priority?: TaskPriority;
}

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
  /** The status and priority the form starts with. */
  preset?: NewTaskPreset | undefined;
  onCreated?: ((taskId: string) => void) | undefined;
}

/** The open form's way of closing, which asks first while files upload. */
type CloseGuard = RefObject<(() => void) | null>;

export function NewTaskDialog({
  board,
  open,
  onOpenChange,
  title,
  links = NO_LINKS,
  preset,
  onCreated,
}: NewTaskDialogProps) {
  const closeGuardRef: CloseGuard = useRef(null);
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && closeGuardRef.current) closeGuardRef.current();
        else onOpenChange(next);
      }}
      open={open}
    >
      {open ? (
        <NewTaskForm
          board={board}
          title={title}
          links={links}
          preset={preset}
          onCreated={onCreated}
          onOpenChange={onOpenChange}
          closeGuardRef={closeGuardRef}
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
  preset,
  onCreated,
  onOpenChange,
  closeGuardRef,
}: Pick<NewTaskDialogProps, "board" | "title" | "preset" | "onCreated" | "onOpenChange"> & {
  links: readonly PickedRoot[];
  closeGuardRef: CloseGuard;
}) {
  const draftKey = JSON.stringify([board, ...locked.map((link) => link.id).sort()]);
  const baseId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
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
    return failed ?? { ...EMPTY, ...preset, title: prefill ?? "" };
  });
  const [editorVersion, setEditorVersion] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [another, setAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The description's files, kept in the tab's upload queue with this form's draft key.
  const tray = `new-task:${draftKey}`;
  const files = useComposerFiles(tray, board);
  /** Create was pressed while files upload: it creates the task when they finish. */
  const [waiting, setWaiting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const drop = useFileDrop({
    label: "Drop files to attach",
    enabled: files.enabled,
    onFiles: (picked) => files.attach(picked),
  });

  const openTasks = useQuery(taskQueries.open(board)).data?.tasks ?? [];
  const blockerOptions: TaskOption[] = openTasks.flatMap((summary) =>
    summary.root.task
      ? [
          {
            id: summary.root.id,
            title: taskTitle(summary.root, summary.title),
            status: summary.root.task.status,
          },
        ]
      : [],
  );

  const title = draft.title.trim();
  const description = draft.description.trim();
  const tooLong = draft.description.length > MAX_TEXT;
  const allLinks = [...locked, ...draft.picked];
  const ready =
    title.length > 0 && !tooLong && allLinks.length <= 10 && files.summary.failed.length === 0;
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = useStableCallback((event?: FormEvent) => {
    event?.preventDefault();
    const items = uploads.list(tray);
    const failed = items.filter((item) => item.status === "failed");
    // Every way out but waiting below ends a create that waited.
    setWaiting(false);
    if (!ready || failed.length > 0) {
      if (!title) {
        setError("Give the task a title.");
        titleRef.current?.focus();
      } else if (failed.length > 0) {
        setError(failedUploadText(failed));
      }
      // A draft that is too long already says so under the description.
      return;
    }
    if (items.some(inFlight)) {
      setError(null);
      setWaiting(true);
      return;
    }
    const taken = uploads.take(tray);
    const attachments = taken.map((item) => item.fileId!);
    const sent = draft;
    // mutateAsync, not mutate with callbacks: the form unmounts as the dialog closes, and the
    // outcome must still open the new task, or bring the dialog back on failure.
    create
      .mutateAsync({
        board,
        title,
        ...(description ? { description } : {}),
        ...(draft.status !== "todo" ? { status: draft.status } : {}),
        ...(draft.priority !== "none" ? { priority: draft.priority } : {}),
        ...(allLinks.length ? { links: allLinks.map((link) => link.id) } : {}),
        idempotencyKey: newKey(),
        ...(draft.blockedBy.length > 0 ? { blockedBy: draft.blockedBy } : {}),
        ...(visibleLabels(draft.labels).length > 0 ? { labels: draft.labels } : {}),
        ...(draft.assignee ? { assignee: draft.assignee } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      })
      .then((result) => {
        if (!another) {
          if (onCreated) onCreated(result.task.id);
          else void navigate({ to: ".", search: taskSearch(result.task.id) });
        }
      })
      .catch((cause: unknown) => {
        // The toast says what went wrong; what you wrote comes back: into the open form, or
        // into the dialog when it opens again. Its files go back into the tray.
        uploads.restore(tray, board, taken.map(readyFileOf));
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
      setDraft({
        ...EMPTY,
        status: draft.status,
        priority: draft.priority,
        assignee: draft.assignee,
        labels: draft.labels,
      });
      setEditorVersion((version) => version + 1);
      titleRef.current?.focus();
    } else {
      onOpenChange(false);
    }
  });

  // Closing the dialog drops what was written, so its files go too; a create the server
  // refused puts its draft and files back after this.
  useEffect(() => () => uploads.clear(tray), [tray]);

  // A create that waits for its files goes when the last one finishes, or says which file
  // failed. Once is enough: it stops listening then.
  useEffect(() => {
    if (!waiting) return;
    return uploads.whenSettled(tray, () => submit());
  }, [waiting, tray, submit]);
  const uploading = files.summary.uploading;
  // Every way of closing (Cancel, Escape, a click outside, the close button) asks first while
  // files upload.
  const cancel = useStableCallback(() => {
    if (uploads.list(tray).some(inFlight)) setConfirmDiscard(true);
    else onOpenChange(false);
  });
  useEffect(() => {
    closeGuardRef.current = cancel;
    return () => {
      closeGuardRef.current = null;
    };
  }, [closeGuardRef, cancel]);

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
      <form
        className="contents"
        onKeyDownCapture={onKeyDown}
        // Files pasted anywhere in the dialog (the title too) go to the description's tray; text still
        // pastes into the field.
        onPaste={(event) => {
          if (event.defaultPrevented || !files.enabled) return;
          const picked = takePastedFiles(event.clipboardData);
          if (!picked) return;
          event.preventDefault();
          files.attach(picked, { pasted: true });
        }}
        onSubmit={submit}
        {...drop.dropProps}
      >
        {drop.overlay}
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
                placeholder="Add a description (Markdown works)"
                ariaLabel="Description"
                onSubmit={() => submit()}
                files={{ tray, state: files }}
              />
            </Suspense>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusMenu
                keyHint={false}
                onPick={(status) => update({ status })}
                place="header"
                status={draft.status}
              />
              <PriorityMenu
                keyHint={false}
                onPick={(priority) => update({ priority })}
                place="header"
                priority={draft.priority}
              />
              <AssigneeMenu
                assignee={draft.assignee}
                board={board}
                keyHint={false}
                onPick={(assignee) => update({ assignee })}
                place="header"
              />
              <TaskCombobox
                size="sm"
                label="Blocked by"
                onChange={(ids) => update({ blockedBy: ids })}
                placeholder="Blocked by"
                tasks={blockerOptions}
                value={draft.blockedBy}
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
                  <LinkIcon aria-hidden="true" className="opacity-60" />
                  <span className={cn(allLinks.length === 0 && "text-muted-foreground")}>
                    {linksLabel(allLinks)}
                  </span>
                  <ChevronDownIcon aria-hidden="true" className="opacity-60" />
                </PopoverTrigger>
                <PopoverPopup
                  align="start"
                  className="w-96 max-w-[calc(100vw-2rem)]"
                  padding="none"
                >
                  <PopoverTitle className="sr-only">Link threads and tasks</PopoverTitle>
                  <RootPicker
                    board={board}
                    kinds={["thread", "task"]}
                    exclude={[]}
                    label="Link a thread or task"
                    linkedIds={allLinks.map((link) => link.id)}
                    suggestions={{
                      channel: locked.find((link) => link.kind === "thread")?.channel ?? null,
                    }}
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
                    label={`Linked to the ${link.kind} you came from`}
                    render={<Chip size="sm" className="max-w-full" />}
                  >
                    <LinkKindIcon link={link} />
                    <span className="truncate">{linkChipText(link)}</span>
                    <LockIcon aria-hidden />
                  </SharedTooltipTrigger>
                ))}
                {draft.picked.map((link) => (
                  <Chip size="sm" className="max-w-full" key={link.id}>
                    <LinkKindIcon link={link} />
                    <span className="truncate">{linkChipText(link)}</span>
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
                A task can link to at most 10 threads and tasks when created.
              </p>
            ) : null}
            {labelCount > 0 ? <LabelChips labels={draft.labels} /> : null}
            {tooLong ? (
              <p className="text-destructive-foreground text-xs" role="alert">
                A task is at most 10,000 characters. This one has{" "}
                {draft.description.length.toLocaleString("en-US")}.
              </p>
            ) : null}
            {files.noticeLines.length > 0 ? (
              <Alert role="alert" variant="error">
                <CircleAlertIcon />
                <AlertDescription>
                  <div className="flex items-start justify-between gap-2">
                    <span>{files.noticeLines.join(" ")}</span>
                    <Button
                      aria-label="Dismiss"
                      onClick={files.dismissNotice}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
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
                checked={another}
                onCheckedChange={(checked) => setAnother(checked)}
                size="sm"
              />
              Create another
            </Label>
          </div>
          <span className="hidden flex-1 sm:block" />
          <Button size="default" type="button" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button
            size="default"
            aria-busy={waiting || undefined}
            aria-describedby={error ? errorId : undefined}
            type="submit"
            variant="default"
          >
            {waiting && uploading > 0 ? (
              <>
                <Spinner className="size-4" />
                {uploadingLabel(uploading)}
              </>
            ) : (
              <>
                Create task
                <ButtonKbd keys={[modKeyLabel(), "↵"]} />
              </>
            )}
          </Button>
        </DialogFooter>
      </form>
      <ConfirmDialog
        confirmLabel="Discard"
        description="The files still uploading are canceled, and the task isn't created."
        onConfirm={() => {
          for (const item of uploads.list(tray)) if (inFlight(item)) uploads.remove(item.localId);
          onOpenChange(false);
        }}
        onOpenChange={setConfirmDiscard}
        open={confirmDiscard}
        title={`Discard ${uploading === 1 ? "1 upload" : `${uploading} uploads`}?`}
      />
    </DialogPopup>
  );
}
