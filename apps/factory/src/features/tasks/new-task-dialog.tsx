// New standalone tasks, as in Linear: a title, a description, a status (Todo unless the caller
// picks one), a priority, an assignee, blockers, labels and optional links to threads and tasks.
// New linked task (a thread's or a task's Linked section) locks its root in. A draft survives
// closing, as in Linear: Escape, a click outside or the close button keep what was typed (a
// prefilled title alone is not a draft), and the next New task (C) with the same links shows it
// again; Discard throws it away. A refused
// create's draft comes back the same way. The description is the task description editor without autosave
// (description/new-task-description.tsx). Files pasted anywhere in the dialog or dropped on it
// upload into the description; Create waits for uploads still running, then creates the task
// with the files its text still shows.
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
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { LabelChips, visibleLabels } from "~/components/label-chips";
import { LabelsEditor } from "~/components/pickers/labels-editor";
import { TaskCombobox, type TaskOption } from "~/components/pickers/task-combobox";
import { useBrowserOnline } from "~/data/connection";
import { errorText, newKey, type TaskPriority, type TaskStatus } from "~/lib/board";
import { loadWhenOnline } from "~/lib/chunk-reload";
import { taskSearch } from "~/lib/navigation";
import { TaskStatusGlyph } from "~/components/task-status";
import { Chip } from "~/components/chip";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { RootPicker, type PickedRoot } from "~/features/links/root-picker";
import { useFileDrop } from "~/features/files/drop-target";
import { useFilesEnabled } from "~/features/files/files-settings";
import { takePastedFiles } from "~/features/files/intake";
import {
  inFlight,
  traySummary,
  uploadingLabel,
  uploads,
  useUploads,
} from "~/features/files/upload-store";
import { useStableCallback } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useStableCallback";
import { oneLineTitle } from "~/lib/title";

import { descriptionTray } from "./description/file-image";
import type { NewTaskDescriptionHandle } from "./description/new-task-description";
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
  /** Files uploaded into the description. */
  files: readonly string[];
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
  files: [],
};

type DraftText = Pick<Draft, "title" | "description">;

/**
 * Whether a draft holds something to keep when the dialog closes: a title or a description, and
 * not just what the form opened with (`start`, such as a New linked task's title).
 */
export function draftToKeep(draft: DraftText, start: DraftText): boolean {
  const title = draft.title.trim();
  const description = draft.description.trim();
  if (title === "" && description === "") return false;
  return title !== start.title.trim() || description !== start.description.trim();
}

/** The files a description's text still shows, of those uploaded into it. */
export function filesInText(text: string, files: readonly string[]): string[] {
  return files.filter((id) => text.includes(`/api/files/${id}`));
}

/** What the new task starts with: a Tasks group's + sets its status or priority. */
export interface NewTaskPreset {
  status?: TaskStatus;
  priority?: TaskPriority;
}

// Offline, the editor's code waits for the network: the dialog keeps its plain box meanwhile,
// and a task can still be created without a description.
const NewTaskDescription = lazy(() =>
  loadWhenOnline(() => import("./description/new-task-description")),
);

/** The description's box while its editor's code loads, the editor's size (min-h-24). */
function DescriptionLoading() {
  const online = useBrowserOnline();
  return (
    <div className="rounded-lg border border-input bg-background px-3 py-2 shadow-xs/5 dark:bg-input/32">
      <p className="min-h-24 text-sm leading-6 text-muted-foreground" role="status">
        {online ? null : "Offline: the description editor opens when you're back online."}
      </p>
    </div>
  );
}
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
  /**
   * What gets focus back when the dialog closes, for an opener that goes away as the dialog
   * opens: a menu item (the menu's trigger gets it instead) or the quick switcher (what had
   * focus before it). Without it, or when it gives null, what had focus as the dialog opened.
   */
  returnFocus?: (() => HTMLElement | null) | undefined;
}

/** The open form's way of closing, which asks first while files upload. */
type CloseGuard = RefObject<(() => void) | null>;

/**
 * What had focus as the dialog opened (the New task button, a list row, the list), which gets it
 * back when the dialog closes; null when the page itself had it.
 */
export function openerOf(active: Element | null, page: Element | null): HTMLElement | null {
  if (!active || active === page || !("focus" in active)) return null;
  return active as HTMLElement;
}

/**
 * Where focus goes as the dialog closes: back to its opener while that is still on the page,
 * else wherever the dialog would send it.
 */
export function focusAfterClose(opener: HTMLElement | null): HTMLElement | true {
  return opener?.isConnected ? opener : true;
}

export function NewTaskDialog({
  board,
  open,
  onOpenChange,
  title,
  links = NO_LINKS,
  preset,
  onCreated,
  returnFocus,
}: NewTaskDialogProps) {
  const closeGuardRef: CloseGuard = useRef(null);
  // The dialog opens from a key (C), a button or a row, none of them its trigger. Base UI (the
  // dialog library) remembers what had focus only once its popup element is set, after focus has
  // moved into the title, so it would send focus back to the title, gone by then. What had focus
  // is read here as the dialog opens instead, before focus moves into the title.
  const opener = useRef<HTMLElement | null>(null);
  const openerNow = useEffectEvent(
    () =>
      openerOf(returnFocus?.() ?? null, document.body) ??
      openerOf(document.activeElement, document.body),
  );
  useLayoutEffect(() => {
    if (open) opener.current = openerNow();
  }, [open]);
  // Closed (Escape, Discard, Create): focus left on the page goes back to the opener, a frame
  // later, once the dialog has gone.
  useEffect(() => {
    if (open) return;
    const element = opener.current;
    opener.current = null;
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!element.isConnected || (active !== null && active !== document.body)) return;
      element.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const finalFocus = () => focusAfterClose(opener.current);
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
          finalFocus={finalFocus}
        />
      ) : null}
    </Dialog>
  );
}

// The draft of a form that closed without creating (or whose create was refused), by its board
// and links: the next form with the same links starts from it.
const keptDrafts = new Map<string, Draft>();

function NewTaskForm({
  board,
  title: prefill,
  links: locked,
  preset,
  onCreated,
  onOpenChange,
  closeGuardRef,
  finalFocus,
}: Pick<NewTaskDialogProps, "board" | "title" | "preset" | "onCreated" | "onOpenChange"> & {
  links: readonly PickedRoot[];
  closeGuardRef: CloseGuard;
  /** Where focus goes as the dialog closes. */
  finalFocus: () => HTMLElement | true;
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
  // What the form opens with when no draft was kept: a closed form keeps a draft only when it
  // differs from this.
  const start: Draft = { ...EMPTY, ...preset, title: prefill ?? "" };
  const [draft, setDraft] = useState<Draft>(() => keptDrafts.get(draftKey) ?? start);
  const [editorVersion, setEditorVersion] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [another, setAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The description's uploads, kept in the tab's upload queue with this form's draft key.
  const draftId = `new:${draftKey}`;
  const tray = descriptionTray(board, draftId);
  const filesEnabled = useFilesEnabled();
  const descriptionRef = useRef<NewTaskDescriptionHandle>(null);
  const uploading = traySummary(useUploads(tray)).uploading;
  /**
   * Create was pressed while files upload: it creates the task when they finish. A count, so
   * a second wait starts listening again.
   */
  const [waiting, setWaiting] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const drop = useFileDrop({
    label: "Drop files to add to the description",
    enabled: filesEnabled,
    onFiles: (picked) => descriptionRef.current?.insert(picked),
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
  const tooLong = draft.description.length > MAX_TEXT;
  const allLinks = [...locked, ...draft.picked];
  const ready = title.length > 0 && !tooLong && allLinks.length <= 10;
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = useStableCallback((event?: FormEvent) => {
    event?.preventDefault();
    // Every way out but waiting below ends a create that waited.
    setWaiting(0);
    // The description as it is now: a file that just finished is in its text, not yet drawn.
    const live = descriptionRef.current?.read();
    const sent: Draft = live ? { ...draft, description: live.markdown, files: live.files } : draft;
    const description = sent.description.trim();
    if (!ready || sent.description.length > MAX_TEXT) {
      if (!title) {
        setError("Give the task a title.");
        titleRef.current?.focus();
      }
      // A draft that is too long already says so under the description.
      return;
    }
    // A failed upload leaves the text with a message of its own (file-image.ts).
    if (descriptionRef.current?.busy() || uploads.list(tray).some(inFlight)) {
      setError(null);
      setWaiting((count) => count + 1);
      return;
    }
    const attachments = filesInText(sent.description, sent.files);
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
        keptDrafts.delete(draftKey);
        if (!another) {
          if (onCreated) onCreated(result.task.id);
          else void navigate({ to: ".", search: taskSearch(result.task.id) });
        }
      })
      .catch((cause: unknown) => {
        // The toast says what went wrong; what you wrote comes back, with its files: into the
        // open form, or into the dialog when it opens again.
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
        files: [],
      });
      setEditorVersion((version) => version + 1);
      titleRef.current?.focus();
    } else {
      onOpenChange(false);
    }
  });

  // A create that waits for its files goes when the last one finishes (a failed one leaves the
  // text). Once is enough: it stops listening then.
  useEffect(() => {
    if (waiting === 0) return;
    return uploads.whenSettled(tray, () => submit());
  }, [waiting, tray, submit]);
  // Every way of closing (Escape, a click outside, the close button) keeps the draft for the
  // next New task, and asks first while files upload.
  const cancel = useStableCallback(() => {
    if (uploads.list(tray).some(inFlight)) {
      setConfirmDiscard(true);
      return;
    }
    const live = descriptionRef.current?.read();
    const kept: Draft = live ? { ...draft, description: live.markdown, files: live.files } : draft;
    if (draftToKeep(kept, start)) keptDrafts.set(draftKey, kept);
    else keptDrafts.delete(draftKey);
    onOpenChange(false);
  });
  // Discard: the draft goes, and the next New task starts empty. While files upload, it asks.
  const discard = () => {
    keptDrafts.delete(draftKey);
    onOpenChange(false);
  };
  const discardPressed = () => {
    if (uploads.list(tray).some(inFlight)) setConfirmDiscard(true);
    else discard();
  };
  const hasDraft = draftToKeep(draft, start);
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
    <DialogPopup className="max-w-xl" finalFocus={finalFocus} initialFocus={titleRef}>
      <form
        className="contents"
        onKeyDownCapture={onKeyDown}
        // Files pasted anywhere in the dialog (the title too) upload into the description; text
        // still pastes into the field.
        onPaste={(event) => {
          if (event.defaultPrevented || !filesEnabled || !descriptionRef.current) return;
          const picked = takePastedFiles(event.clipboardData);
          if (!picked) return;
          event.preventDefault();
          descriptionRef.current.insert(picked, { pasted: true });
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
            <Suspense fallback={<DescriptionLoading />}>
              <NewTaskDescription
                board={board}
                draftId={draftId}
                initialFiles={draft.files}
                initialMarkdown={draft.description}
                key={editorVersion}
                onChange={(description) => update({ description })}
                onFiles={(files) => update({ files })}
                ref={descriptionRef}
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
          {/* Once the title or description differs from what the form opened with, closing
              keeps the draft (Escape too): this button is the way to throw it away. */}
          {hasDraft ? (
            <Button
              aria-label="Discard draft"
              onClick={discardPressed}
              size="default"
              type="button"
              variant="ghost"
            >
              Discard
            </Button>
          ) : (
            <Button size="default" type="button" variant="ghost" onClick={cancel}>
              Cancel
            </Button>
          )}
          <Button
            size="default"
            aria-busy={waiting > 0 || undefined}
            aria-describedby={error ? errorId : undefined}
            type="submit"
            variant="default"
          >
            {waiting > 0 && uploading > 0 ? (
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
        description="The files still uploading are canceled, and the draft is thrown away."
        onConfirm={() => {
          for (const item of uploads.list(tray)) if (inFlight(item)) uploads.remove(item.localId);
          discard();
        }}
        onOpenChange={setConfirmDiscard}
        open={confirmDiscard}
        title={`Discard ${uploading === 1 ? "1 upload" : `${uploading} uploads`}?`}
      />
    </DialogPopup>
  );
}
