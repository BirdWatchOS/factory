// The bar for changing many tasks at once, as in Linear: at the bottom of the list while rows are
// selected, "3 selected", then Status, Assignee, Priority, Labels and Cancel. Each opens the same
// menu as on one task; a value the tasks do not share shows as "Mixed", and a pick changes every
// selected task to it. Labels adds a label to every selected task, or removes it when they all
// have it. S, A, P and L open the menus (task-keys.ts), Escape or Cancel clears the selection. At
// phone width the bar is full width at the bottom edge of the screen, and its menus open above it
// as wide as the screen less a small margin, like bottom sheets.
// An owned bar of the copied UI's buttons and separator (D92: nothing restyled).
// After t3code@cba2f06 apps/web/src/components/chat/ComposerFooter.tsx (a row of compact
// pickers in a floating bar).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Separator } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/separator";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, MinusIcon, PlusIcon, TagIcon, UserRoundIcon, XIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { Avatar } from "~/components/avatar";
import { labelText, visibleLabels } from "~/components/label-chips";
import { TaskPriorityIcon, taskPriorityLabel } from "~/components/task-priority";
import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { cacheStore } from "~/data/local-store";
import { findMessages } from "~/data/optimistic";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import { actorName, type MessageView, type TaskPriority, type TaskStatus } from "~/lib/board";

import { taskQueries } from "../queries";
import { keepRowFocus, rowLink, type TaskMenu, taskTargetKey } from "../task-keys";
import {
  assigneeMenuOptions,
  type MenuFinalFocus,
  type MenuOption,
  OptionMenu,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
} from "../task-menus";
import { useBulkUpdate } from "./bulk-update";
import {
  barFocusAfterChange,
  commonValue,
  inListOrder,
  keptRow,
  labelPair,
  labelState,
  labelToAdd,
  MIXED,
  selectedText,
} from "./selection-model";
import {
  focusedRowId,
  rowOrder,
  useSelectedIds,
  useSelectionMenus,
  useSelectionStore,
} from "./selection";

const ME = "__me__";
const NONE = "__none__";

/** Keeps the last answer while every task in it is the same object, so React sees no change. */
class RootsSnapshot {
  private last: MessageView[] = [];
  read(
    queryClient: ReturnType<typeof useQueryClient>,
    board: string,
    ids: readonly string[],
    known: Record<string, MessageView>,
  ): MessageView[] {
    const found = findMessages(cacheStore(queryClient), board, new Set(ids));
    const next = ids.map((id) => found.get(id) ?? known[id]).filter((root) => root !== undefined);
    const same = next.length === this.last.length && next.every((root, i) => root === this.last[i]);
    if (!same) this.last = next;
    return this.last;
  }
}

/** The selected tasks as the page shows them now: the newest loaded copy of each. */
function useSelectedRoots(board: string, ids: readonly string[]): MessageView[] {
  const queryClient = useQueryClient();
  const known = useSelectionStore((state) => state.known);
  const [snapshot] = useState(() => new RootsSnapshot());
  return useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    () => snapshot.read(queryClient, board, ids, known),
    () => snapshot.read(queryClient, board, ids, known),
  );
}

/** A bar button's look: outline, compact, with "Mixed" in muted text. */
function barButton(label: string) {
  return (
    <Button aria-label={label} className="min-w-0" size="xs" type="button" variant="outline" />
  );
}

function MixedText() {
  return <span className="text-muted-foreground">Mixed</span>;
}

export function SelectionBar({ board, className }: { board: string; className?: string }) {
  const ids = useSelectedIds();
  const clear = useSelectionStore((state) => state.clear);
  const roots = useSelectedRoots(board, ids).filter((root) => root.task && !root.deleted);
  const [menu, setMenu] = useState<TaskMenu | null>(null);
  const bulkUpdate = useBulkUpdate();
  // The selected row that had focus when a menu opened (S, A, P or L on it): a change that
  // moves the selected rows to another group keeps focus on it, wherever it goes.
  const openedOn = useRef<string | null>(null);
  // The row whose place focus keeps after a change from the bar's open menu, and the rows the
  // change made; null: no change.
  const kept = useRef<{ row: string; changed: ReadonlySet<string> } | null>(null);
  const openMenu = (which: TaskMenu | null) => {
    if (which !== null) {
      openedOn.current = focusedRowId();
      kept.current = null;
    }
    setMenu(which);
  };
  // With focus on no row (Mod+A, clicks on the checkboxes, a click on the bar), the first changed
  // row in the bar's own list is the one whose place focus keeps (keptRow): when the change moves
  // every selected row out of the view, focus goes to the row that took its place, else to the
  // empty list, never to the page. The bar's own list, not the page: Next.js keeps pages left
  // earlier, hidden, with rows. The change gets the tasks in the list's order, so after its Undo
  // the first of them in the list takes focus back from the empty list.
  const update: typeof bulkUpdate = (changeBoard, changed, change) => {
    const ids = new Set(changed.map((root) => root.id));
    const order = rowOrder(sheetAnchor.current?.closest("[data-select-list]") ?? null);
    const row = keptRow(openedOn.current, order, ids);
    kept.current = row === null ? null : { row, changed: ids };
    bulkUpdate(changeBoard, inListOrder(changed, order), change);
    if (row !== null) keepRowFocus(taskTargetKey("row", changeBoard, row));
  };
  // A menu that closes on a change gives focus back to the bar's button while the bar stays
  // (barFocusAfterChange), so the next change is one Tab away. When the change moved every
  // selected row out of the view, the bar goes with its button, so focus goes to the kept row;
  // when that row has gone already, focus waits for keepRowFocus, which puts it on the row that
  // took its place, or on the empty list (never Base UI's fallback, the top bar's Back).
  const focusAfterChange: MenuFinalFocus = () => {
    const current = kept.current;
    const anchor = sheetAnchor.current;
    const where = barFocusAfterChange({
      kept: current?.row ?? null,
      barShown: anchor?.isConnected ?? false,
      listed: rowOrder(anchor?.closest("[data-select-list]") ?? null),
      changed: current?.changed ?? new Set(),
    });
    if (where === "button" || current === null) return true;
    return rowLink(taskTargetKey("row", board, current.row)) ?? false;
  };
  const me = useMe();
  const names = useActorNames();
  const nameOf = (actor: string) => names.get(actor) ?? actorName(actor);
  // The bar counts the tasks a change acts on (useKeepListed drops the ones that left the list).
  const shown = roots.length > 0;
  useSelectionMenus(openMenu, shown);
  const phone = useMediaQuery("max-sm");
  // At phone width the menus open above the bar, as wide as the screen less 0.5rem a side: the
  // anchor is that wide, so a menu (at least as wide as its anchor) never makes the page scroll
  // sideways.
  const sheetAnchor = useRef<HTMLDivElement>(null);
  const sheet = phone ? { side: "top" as const, anchor: sheetAnchor } : {};

  const people = (useQuery({ ...q.mentionables(board), enabled: shown }).data ?? [])
    .filter((option) => option.kind === "person" && !option.actor.includes("+"))
    .filter((option) => option.actor !== me.principal);
  // The labels on the board's open tasks, offered with the selected tasks' own labels.
  const openTasks = useQuery({ ...taskQueries.open(board), enabled: menu === "labels" }).data;
  if (!shown) return null;

  const tasks = roots.map((root) => root.task!);
  const status = commonValue(tasks.map((task) => task.status));
  const priority = commonValue(tasks.map((task) => task.priority));
  const assignee = commonValue(tasks.map((task) => task.assignee));
  const control = (which: TaskMenu) => ({
    open: menu === which,
    onOpenChange: (open: boolean) => openMenu(open ? which : null),
  });
  const count = roots.length;
  const what = `${count} selected ${count === 1 ? "task" : "tasks"}`;

  const assigneeOptions = assigneeMenuOptions({
    me,
    people,
    assignee: assignee === MIXED ? null : assignee,
    nameOf,
  });
  const assigneeValue =
    assignee === MIXED
      ? null
      : assignee === null
        ? NONE
        : assignee === me.principal
          ? ME
          : assignee;

  // Each label once, by its key and value; the menu shows it as the board does, "area: db".
  const known = new Map<string, { key: string; value: string }>();
  for (const root of [...roots, ...(openTasks?.tasks ?? []).map((summary) => summary.root)]) {
    for (const [key, value] of visibleLabels(root.labels)) {
      known.set(labelPair(key, value), { key, value });
    }
  }
  const labelOptions: MenuOption[] = [...known]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pair, { key, value }]) => {
      const state = labelState(roots, key, value);
      return {
        value: pair,
        label: labelText(key, value),
        icon:
          state === "all" ? (
            <CheckIcon aria-hidden="true" className="size-3.5" />
          ) : state === "some" ? (
            <MinusIcon aria-hidden="true" className="size-3.5" />
          ) : (
            <TagIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          ),
        keywords: `${pair} ${state === "all" ? "remove" : "add"}`,
      };
    });
  const pickLabel = (pair: string) => {
    const label = known.get(pair) ?? labelToAdd(pair, true);
    if (!label || "error" in label) return;
    const remove = labelState(roots, label.key, label.value) === "all";
    update(board, roots, { label: { ...label, remove } });
  };

  return (
    <>
      {/* At phone width the bar is fixed to the screen's bottom edge: this keeps the list's last
          rows clear of it. */}
      <div aria-hidden="true" className="hidden h-14 max-sm:block" />
      <div
        className={cn(
          "pointer-events-none sticky bottom-4 z-30 mt-4 flex justify-center max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:mt-0",
          className,
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2 top-0 h-px"
          ref={sheetAnchor}
        />
        <div
          aria-label={`Change ${what}`}
          className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg max-sm:w-full max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[max(0.25rem,env(safe-area-inset-bottom))]"
          // Focus on the bar (its button, after a change from its menu, or the tapped button on
          // a touch screen) keeps keepRowFocus waiting: when the change takes the bar away a
          // moment later, focus goes to the kept row, never to the page.
          data-row-focus-hold=""
          role="toolbar"
        >
          <span aria-live="polite" className="shrink-0 px-2 font-medium text-sm tabular-nums">
            {selectedText(count)}
          </span>
          <Separator className="h-5" orientation="vertical" />
          <OptionMenu
            label="Status"
            onPick={(value) => update(board, roots, { status: value as TaskStatus })}
            options={STATUS_OPTIONS}
            placeholder="Change status…"
            trigger={barButton(`Change status of ${what} (S)`)}
            value={status === MIXED ? null : status}
            finalFocus={focusAfterChange}
            {...control("status")}
            {...sheet}
          >
            {status === MIXED || status === null ? (
              <MixedText />
            ) : (
              <>
                <TaskStatusGlyph decorative status={status} />
                <span className="truncate max-sm:sr-only">{taskStatusLabel(status)}</span>
              </>
            )}
          </OptionMenu>
          <OptionMenu
            empty="No one matches."
            label="Assignee"
            onPick={(value) =>
              update(board, roots, {
                assignee: value === NONE ? null : value === ME ? me.principal : value,
              })
            }
            options={assigneeOptions}
            placeholder="Assign to…"
            trigger={barButton(`Change assignee of ${what} (A)`)}
            value={assigneeValue}
            finalFocus={focusAfterChange}
            {...control("assignee")}
            {...sheet}
          >
            {assignee === MIXED || assignee === null ? (
              assignee === null ? (
                <>
                  <UserRoundIcon aria-hidden="true" />
                  <span className="text-muted-foreground max-sm:sr-only">Assign</span>
                </>
              ) : (
                <>
                  <UserRoundIcon aria-hidden="true" />
                  <MixedText />
                </>
              )
            ) : (
              <>
                <Avatar actor={assignee} size="2xs" />
                <span className="truncate max-sm:sr-only">{nameOf(assignee)}</span>
              </>
            )}
          </OptionMenu>
          <OptionMenu
            label="Priority"
            onPick={(value) => update(board, roots, { priority: value as TaskPriority })}
            options={PRIORITY_OPTIONS}
            placeholder="Set priority…"
            trigger={barButton(`Set priority of ${what} (P)`)}
            value={priority === MIXED ? null : priority}
            finalFocus={focusAfterChange}
            {...control("priority")}
            {...sheet}
          >
            {priority === MIXED || priority === null ? (
              <MixedText />
            ) : (
              <>
                <TaskPriorityIcon decorative priority={priority} />
                <span className="truncate max-sm:sr-only">{taskPriorityLabel(priority)}</span>
              </>
            )}
          </OptionMenu>
          <OptionMenu
            create={(query, entered) => {
              const label = labelToAdd(query, entered);
              if (!label || "error" in label) return label;
              return {
                value: labelPair(label.key, label.value),
                label: `Add label “${labelText(label.key, label.value)}”`,
                icon: <PlusIcon aria-hidden="true" className="size-3.5" />,
              };
            }}
            empty="Type a label, such as area: db."
            label="Labels"
            onPick={pickLabel}
            options={labelOptions}
            placeholder="Add or remove a label…"
            trigger={barButton(`Labels of ${what} (L)`)}
            value={null}
            finalFocus={focusAfterChange}
            {...control("labels")}
            {...sheet}
          >
            <TagIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Labels</span>
          </OptionMenu>
          <Separator className="h-5" orientation="vertical" />
          <Button
            aria-label="Cancel: clear the selection (Esc)"
            onClick={clear}
            size="xs"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" />
            <span className="max-sm:sr-only">Cancel</span>
          </Button>
        </div>
      </div>
    </>
  );
}
