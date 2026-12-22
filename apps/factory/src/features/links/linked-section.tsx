// Shared by thread and task panels. A task's section holds every relation of the task, as in
// Linear (D154): Blocked by, Blocking, Related tasks and Threads, each in the server's order. A
// thread's section lists its linked tasks and threads. One add menu links a thread or a task,
// adds a blocker or a task this one blocks, or makes a new linked task; each opens the shared
// picker for that kind. Mod+Shift+L opens the menu (link-shortcut.ts, registered by the panel so it
// works before the section is loaded); in the rows, the arrow keys move, Enter opens and Backspace
// or the X unlinks, with Undo once the server agrees. Navigation stays here.
// After t3code@cba2f06 apps/web/src/components/chat/threadDetailsPanelStyles.ts (compact rows)
// and apps/web/src/components/issue/IssueThreadLinks.tsx (picker dialog and focus return).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  CommandDialog,
  CommandDialogPopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/menu";
import { ListTooltipTrigger } from "~/components/list-tooltip";
import { Link } from "~/lib/router";
import {
  CornerDownRightIcon,
  CornerUpLeftIcon,
  ListTodoIcon,
  LockIcon,
  MessagesSquareIcon,
  PlusIcon,
  SquarePenIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type Ref,
  Suspense,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

import { nameText } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import type { LinkView } from "~/data/queries";
import { useUnlinkMutation } from "~/features/chat/mutations";
import { useActorNames } from "~/features/chat/queries";
import { errorText, type TaskStatus } from "~/lib/board";
import { NewTaskDialog } from "~/shell/lazy-dialogs";
import { LINK_SHORTCUT, shortcutText, useIsMac } from "~/shell/shortcuts";

import {
  addRelations,
  focusIndexAfterRemove,
  linkedCount,
  linkedGroups,
  type LinkedRow,
  PICKER_KINDS,
  pickedLink,
  pickedRef,
  type PickedRoot,
  type Relation,
  RELATION_LABELS,
  relatedIds,
  type TaskRelations,
  unavailableReason,
} from "./link-model";
import type { LinkMenuHandle } from "./link-shortcut";
import { linkTarget } from "./link-target";
import { useLinkRoot, useSetBlocker } from "./mutations";
import { RootPicker } from "./root-picker";

const UNDO_MS = 5000;

export interface LinkedSectionProps {
  board: string;
  /** The root (thread or task) whose links these are, as the picker shows it. */
  root: PickedRoot;
  /** thread.links from q.thread, in the server's order. */
  links: readonly LinkView[];
  /**
   * A task's blockers and the tasks it blocks (thread.needs and thread.dependents, and the
   * private ones as statuses); null for a thread, which has neither.
   */
  relations: TaskRelations | null;
  /** May link and unlink from this root (thread.rights.post). */
  canLink: boolean;
  /** Offer New linked task: it opens with this root locked in as a link. */
  canCreateTask?: boolean;
  /** Opens the add menu from outside, for Mod+Shift+L (link-shortcut.ts). */
  menuRef?: Ref<LinkMenuHandle>;
  className?: string;
}

/** One row as LinkRow draws it. */
interface RowView {
  key: string;
  id: string;
  kind: "thread" | "task";
  title: string;
  channel: string | null;
  status?: TaskStatus | undefined;
  assignee?: string | undefined;
  replyCount: number;
}

function rowView(row: Exclude<LinkedRow, { private: true }>): RowView {
  if ("ref" in row)
    return {
      key: `${row.relation}:${row.ref.id}`,
      id: row.ref.id,
      kind: "task",
      title: row.ref.title,
      channel: row.ref.channel,
      status: row.ref.status,
      assignee: row.ref.assignee,
      replyCount: 0,
    };
  return {
    key: `link:${row.item.id}`,
    id: row.item.id,
    kind: row.item.kind,
    title: row.item.title,
    channel: row.item.channel,
    status: row.item.status,
    assignee: row.item.assignee,
    replyCount: row.item.replyCount,
  };
}

const GROUP_ICONS: Partial<Record<Relation, LucideIcon>> = {
  blockedBy: CornerUpLeftIcon,
  blocking: CornerDownRightIcon,
};

/** The selector of the rows' links, for the arrow keys and focus after an unlink. */
const ROW_LINK = "a[data-linked-row]";

export function LinkedSection({
  board,
  root,
  links,
  relations,
  canLink,
  canCreateTask = false,
  menuRef,
  className,
}: LinkedSectionProps) {
  const mac = useIsMac();
  const unlink = useUnlinkMutation();
  const link = useLinkRoot();
  const setBlocker = useSetBlocker();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Whether the picker is still open when a blocker's answer comes back (read in callbacks).
  const pickerShown = useRef(false);
  const showPicker = (open: boolean) => {
    pickerShown.current = open;
    setPickerOpen(open);
  };
  // A blocker picked in the picker, until the server answers; then the one it refused, and why.
  const [adding, setAdding] = useState(false);
  const [refusal, setRefusal] = useState<{ id: string; reason: string } | null>(null);
  const [relation, setRelation] = useState<Relation>("thread");
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskMounted, setTaskMounted] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const isTask = relations !== null;
  const groups = linkedGroups(links, relations);
  const count = linkedCount(groups);
  const shortcut = shortcutText(LINK_SHORTCUT.keys, mac);
  // The readable rows' keys in screen order, to find the row that takes a removed row's place.
  const rowKeys = groups.flatMap((group) =>
    group.rows.flatMap((row) => ("private" in row ? [] : [rowView(row).key])),
  );

  useImperativeHandle(
    menuRef,
    () => ({
      openMenu: () => {
        if (!canLink) return false;
        addButton.current?.scrollIntoView({ block: "nearest" });
        setMenuOpen(true);
        return true;
      },
    }),
    [canLink],
  );

  if (!count && !canLink) return null;

  const openPicker = (next: Relation) => {
    setRelation(next);
    setRefusal(null);
    showPicker(true);
  };

  /** Focus the row that takes the removed row's place, else the add button. */
  const refocus = (index: number | null) => {
    window.setTimeout(() => {
      const rows = [...(rowsRef.current?.querySelectorAll<HTMLElement>(ROW_LINK) ?? [])];
      const next = index === null ? null : rows[Math.min(index, rows.length - 1)];
      (next ?? addButton.current)?.focus();
    }, 50);
  };

  const undoToast = (title: string, undo: () => void) => {
    const toast = toastManager.add({
      type: "success",
      title,
      timeout: UNDO_MS,
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(toast);
          undo();
        },
      },
    });
  };

  /** Sends one blocker change; true once the server agreed, false after its error toast. */
  const blocker = (edge: { task: PickedRoot; blocker: PickedRoot; add: boolean }) =>
    setBlocker(board, edge).then(
      () => true,
      (error: unknown) => {
        toastManager.add({ type: "error", title: errorText(error) });
        return false;
      },
    );

  /**
   * Removes one row's relation and moves focus to the row that takes its place (else the add
   * button), from Backspace or the X alike. Undo is offered once the server agrees.
   */
  const remove = (row: Exclude<LinkedRow, { private: true }>) => {
    refocus(focusIndexAfterRemove(rowKeys.indexOf(rowView(row).key), rowKeys.length));
    if ("ref" in row) {
      const other = pickedRef(row.ref);
      const edge =
        row.relation === "blockedBy"
          ? { task: root, blocker: other }
          : { task: other, blocker: root };
      void blocker({ ...edge, add: false }).then((removed) => {
        if (!removed) return;
        undoToast(`#${edge.task.id} is no longer blocked by #${edge.blocker.id}`, () => {
          void blocker({ ...edge, add: true });
        });
      });
      return;
    }
    const other = pickedLink(row.item);
    unlink.mutate(
      { board, from: root.id, to: other.id },
      {
        onSuccess: () =>
          undoToast(`Unlinked #${other.id}`, () =>
            link.mutate({ board, from: root.id, to: other.id }, other),
          ),
      },
    );
  };

  /**
   * A blocker picked in the picker. The picker stays open until the server answers: a refusal
   * (a loop through other tasks, which this panel cannot see) shows there beside the task, with
   * the server's reason; a toast says it when the picker was closed meanwhile.
   */
  const addPicked = (picked: PickedRoot, edge: { task: PickedRoot; blocker: PickedRoot }) => {
    if (adding) return;
    setAdding(true);
    setRefusal(null);
    setBlocker(board, { ...edge, add: true }).then(
      () => {
        setAdding(false);
        showPicker(false);
      },
      (error: unknown) => {
        setAdding(false);
        if (pickerShown.current) setRefusal({ id: picked.id, reason: errorText(error) });
        else toastManager.add({ type: "error", title: errorText(error) });
      },
    );
  };

  const onPick = (picked: PickedRoot) => {
    if (relation === "blockedBy") addPicked(picked, { task: root, blocker: picked });
    else if (relation === "blocking") addPicked(picked, { task: picked, blocker: root });
    else {
      showPicker(false);
      link.mutate({ board, from: root.id, to: picked.id }, picked);
    }
  };

  // Up and Down move between the rows' links; Enter opens one (it is a link).
  const onRowsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_LINK)];
    const index = rows.findIndex((each) => each === event.target);
    if (index < 0) return;
    const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    event.preventDefault();
    next?.focus();
  };

  const pickerLabel = RELATION_LABELS[relation].picker;
  const blockers = relation === "blockedBy" || relation === "blocking";
  return (
    <section aria-label="Linked" className={cn("min-w-0", className)}>
      <div
        className="mb-2 flex min-h-7 scroll-mt-11 items-center gap-1.5 px-2 text-xs leading-4 font-medium text-muted-foreground"
        data-panel-section-label="linked"
      >
        Linked
        {count ? <span className="tabular-nums">{count}</span> : null}
        {canLink ? (
          <span className="ms-auto flex items-center gap-1">
            {/* Not modal: a click outside (in the reply box) closes the menu and lands where it
                was aimed, and focus goes back to "+" only when a key closed it. Otherwise focus
                stayed on "+", where Up opened the menu again instead of editing your message. */}
            <Menu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
              <ListTooltipTrigger
                label={`Add link (${shortcut})`}
                render={
                  <MenuTrigger
                    render={
                      <Button
                        aria-keyshortcuts="Meta+Shift+L Control+Shift+L"
                        aria-label="Add link…"
                        ref={addButton}
                        size="icon-xs"
                        type="button"
                        variant="ghost-muted"
                      />
                    }
                  />
                }
              >
                <PlusIcon aria-hidden />
              </ListTooltipTrigger>
              {/* New linked task… keeps focus: the dialog it opens has it, and gives it back to
                  "+" as it closes. */}
              <MenuPopup
                align="end"
                finalFocus={(closeType) => closeType === "keyboard" && !taskOpen}
              >
                {addRelations(isTask, root.status).map((each) => (
                  <MenuItem key={each} onClick={() => openPicker(each)}>
                    {each === "thread" ? (
                      <MessagesSquareIcon aria-hidden="true" />
                    ) : each === "task" ? (
                      <ListTodoIcon aria-hidden="true" />
                    ) : each === "blockedBy" ? (
                      <CornerUpLeftIcon aria-hidden="true" />
                    ) : (
                      <CornerDownRightIcon aria-hidden="true" />
                    )}
                    {RELATION_LABELS[each].menu}
                  </MenuItem>
                ))}
                {canCreateTask ? (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      onClick={() => {
                        setTaskMounted(true);
                        setTaskOpen(true);
                      }}
                    >
                      <SquarePenIcon aria-hidden="true" />
                      New linked task…
                    </MenuItem>
                  </>
                ) : null}
              </MenuPopup>
            </Menu>
          </span>
        ) : null}
      </div>
      <div onKeyDown={onRowsKeyDown} ref={rowsRef}>
        {groups.map((group) => {
          const Icon = GROUP_ICONS[group.relation];
          return (
            <div
              aria-label={group.label || undefined}
              className="mb-1 last:mb-0"
              key={group.relation}
              role={group.label ? "group" : undefined}
            >
              {group.label ? (
                <div className="flex h-6 items-center gap-1.5 px-2 text-xs text-muted-foreground">
                  {Icon ? <Icon aria-hidden className="size-3.5" /> : null}
                  {group.label}
                  <span className="tabular-nums">{group.rows.length}</span>
                </div>
              ) : null}
              {group.rows.map((row) => {
                if ("private" in row)
                  return (
                    <div
                      aria-disabled="true"
                      className="grid h-8 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground"
                      key={`private:${row.index}`}
                    >
                      {"status" in row ? (
                        <TaskStatusGlyph status={row.status} tooltip={false} />
                      ) : (
                        <LockIcon aria-hidden className="size-4 shrink-0" />
                      )}
                      <span className="flex min-w-0 items-center gap-1.5">
                        {"status" in row ? (
                          <LockIcon aria-hidden className="size-3.5 shrink-0" />
                        ) : null}
                        <span className="min-w-0 truncate">
                          {"status" in row ? "A private task" : "A private thread"}
                        </span>
                      </span>
                      {"status" in row ? (
                        <span className="text-xs">{taskStatusLabel(row.status)}</span>
                      ) : null}
                    </div>
                  );
                const view = rowView(row);
                return (
                  <LinkRow
                    key={view.key}
                    item={view}
                    canLink={canLink}
                    unlinkLabel={
                      row.relation === "blockedBy"
                        ? `Remove blocker #${view.id}`
                        : row.relation === "blocking"
                          ? `Stop blocking #${view.id}`
                          : `Unlink #${view.id}`
                    }
                    onUnlink={() => remove(row)}
                    pending={unlink.isPending}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
      {/* Top-anchored like the quick switcher, so the box stays put while results change. */}
      <CommandDialog open={pickerOpen} onOpenChange={showPicker}>
        <CommandDialogPopup
          aria-label={pickerLabel}
          className="max-w-[480px]"
          finalFocus={addButton}
        >
          <RootPicker
            key={relation}
            board={board}
            kinds={PICKER_KINDS[relation]}
            exclude={[root.id]}
            finishedLast={blockers}
            unavailable={(candidate) =>
              refusal?.id === candidate.id
                ? "Can't add"
                : unavailableReason(relation, candidate, relations)
            }
            notice={refusal ? `Can't add #${refusal.id}: ${refusal.reason}` : null}
            label={pickerLabel}
            linkedIds={relatedIds(relation, links, relations)}
            linkedLabel={blockers ? "Added" : "Linked"}
            pending={link.isPending}
            suggestions={{ channel: root.kind === "thread" ? root.channel : null, root: root.id }}
            onSelect={onPick}
          />
        </CommandDialogPopup>
      </CommandDialog>
      {taskMounted && canCreateTask ? (
        <Suspense fallback={null}>
          <NewTaskDialog
            board={board}
            open={taskOpen}
            onOpenChange={setTaskOpen}
            title={root.kind === "thread" ? root.title : undefined}
            links={[root]}
            returnFocus={() => addButton.current}
          />
        </Suspense>
      ) : null}
    </section>
  );
}

function LinkRow({
  item,
  canLink,
  unlinkLabel,
  onUnlink,
  pending,
}: {
  item: RowView;
  canLink: boolean;
  unlinkLabel: string;
  /** Backspace or Delete on the row, or its X. */
  onUnlink: () => void;
  pending: boolean;
}) {
  const titleRef = useRef<HTMLSpanElement>(null);
  // The assignee's name, as everywhere else on the board; their handle until the names load.
  const names = useActorNames();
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
      <ListTooltipTrigger
        disabled={!truncated}
        label={item.title}
        render={
          <Link
            {...linkTarget(item.id, item.kind)}
            className="grid h-8 min-w-0 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 rounded-lg ps-2 pe-2 text-sm leading-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            data-linked-row=""
            onKeyDown={(event: KeyboardEvent<HTMLAnchorElement>) => {
              if (!canLink || pending) return;
              if (event.key !== "Backspace" && event.key !== "Delete") return;
              event.preventDefault();
              onUnlink();
            }}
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
                  <span className="min-w-0 truncate">{nameText(names, actor)}</span>
                </>
              ) : null}
            </>
          ) : (
            <span className="truncate">{meta}</span>
          )}
        </span>
      </ListTooltipTrigger>
      {canLink ? (
        <span className="absolute end-1 top-1 flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100">
          <ListTooltipTrigger
            label={unlinkLabel}
            render={
              <Button
                aria-label={unlinkLabel}
                onClick={onUnlink}
                disabled={pending}
                size="icon-xs"
                type="button"
                variant="ghost-muted"
              />
            }
          >
            <XIcon aria-hidden />
          </ListTooltipTrigger>
        </span>
      ) : null}
    </div>
  );
}
