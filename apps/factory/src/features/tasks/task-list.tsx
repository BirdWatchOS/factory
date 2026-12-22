// The task list, as in Linear: rows grouped by status (In Review, In Progress, Todo, Backlog,
// Done, Canceled) or by priority. Each group loads and pages on its own (50 rows, then "Show 50
// more"), so its count, the server's, always matches what it can show. A collapsed group loads
// nothing; collapsing is remembered per board. Find opens every group with a match. j and k
// move between rows, o or Enter opens one. Rows can be selected to change many at once
// (selection/): the bar shows at the list's bottom, and after Mod+A a line offers to select every
// matching task, not only the loaded ones.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestListGroups.tsx.
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { CountTotal } from "~/components/count-badge";
import { ErrorState } from "~/components/error-state";
import { RowSkeleton } from "~/components/row-skeleton";
import { TaskPriorityIcon } from "~/components/task-priority";
import { TaskStatusGlyph } from "~/components/task-status";
import { loadState } from "~/data/load-state";
import { cacheStore } from "~/data/local-store";
import { cachedTasksFor, rowKey, taskMatchesArgs } from "~/data/optimistic";
import { useMe } from "~/data/queries";
import { writesRunning, writesSettled } from "~/data/writes";
import { errorText } from "~/lib/board";

import { useListKeys } from "./list-keys";
import { type TasksArgs, TASKS_LIMIT, type TaskSummary, taskQueries } from "./queries";
import { SelectionBar } from "./selection/selection-bar";
import { selectAll } from "./selection/selection-model";
import {
  useKeepListed,
  useSelectedIds,
  useSelectionKeys,
  useSelectionScope,
  useSelectionStore,
} from "./selection/selection";
import {
  countsArgs,
  GROUP_PAGE,
  groupArgs,
  type TaskListGroup,
  type TasksSearch,
} from "./task-list-model";
import { groupStoreKey, useTaskGroupsStore } from "./task-groups-store";
import { TaskRow } from "./task-row";

export function TaskList({
  board,
  search,
  groups,
  selectedId,
  fetching,
  onNewTask,
}: {
  board: string;
  search: TasksSearch;
  groups: readonly TaskListGroup[];
  /** The task open in the side panel. */
  selectedId: string | null;
  /** New counts are on their way: the rows dim. */
  fetching: boolean;
  onNewTask: (group: TaskListGroup) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useListKeys(listRef, "a[data-task-row]");
  // The selection belongs to this view and its filters: changing either clears it.
  useSelectionScope(`tasks:${board}:${JSON.stringify(countsArgs(search))}`);
  useSelectionKeys(listRef, board);
  // A selected task the change moved out of this view leaves the selection; one not shown
  // (loaded by "Select all matching tasks", or in a collapsed group) stays while it still fits.
  const me = useMe();
  useKeepListed(listRef, board, (root) =>
    taskMatchesArgs({ board, ...countsArgs(search) }, root, me),
  );
  useEffect(() => {
    void useTaskGroupsStore.persist?.rehydrate();
  }, []);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return (
    <div
      aria-busy={fetching || undefined}
      aria-label="Tasks"
      className={cn(
        "@container flex flex-col rounded-[10px] transition-opacity focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
        fetching && "opacity-60",
      )}
      data-select-list=""
      // When a change moves every row out of the groups, focus comes here, and only then can
      // it take focus (task-keys.ts).
      data-row-focus-fallback=""
      ref={listRef}
      role="group"
    >
      <SelectAllMatching board={board} search={search} total={total} />
      <div className="mt-4 overflow-clip rounded-[10px] border border-border bg-card">
        {groups.map((group) => (
          <TaskGroupSection
            board={board}
            group={group}
            key={`${group.kind}:${group.key}`}
            onNewTask={() => onNewTask(group)}
            search={search}
            selectedId={selectedId}
          />
        ))}
      </div>
      <SelectionBar board={board} />
    </div>
  );
}

/**
 * After Mod+A selected every loaded row: "Select all 240 matching tasks", which loads the rest
 * of the rows that match the view and its filters, then selects them too.
 */
function SelectAllMatching({
  board,
  search,
  total,
}: {
  board: string;
  search: TasksSearch;
  total: number;
}) {
  const queryClient = useQueryClient();
  const ids = useSelectedIds();
  const allLoaded = useSelectionStore((state) => state.allLoaded);
  const [loading, setLoading] = useState(false);
  if (!allLoaded || ids.length === 0 || total <= ids.length) return null;
  const load = async () => {
    setLoading(true);
    try {
      const roots = [];
      let next: string | null | undefined;
      do {
        const args: TasksArgs = {
          ...countsArgs(search),
          limit: TASKS_LIMIT,
          ...(next ? { next } : {}),
        };
        const page = await queryClient.fetchQuery(taskQueries.list(board, args));
        roots.push(...page.tasks.map((summary) => summary.root));
        next = page.next;
      } while (next);
      const order = roots.map((root) => root.id);
      const { selection, set } = useSelectionStore.getState();
      set(selectAll(selection, order), roots);
    } catch (error) {
      let toastId: string | null = null;
      toastId = toastManager.add({
        type: "error",
        title: `Couldn't select every matching task: ${errorText(error)}`,
        actionProps: {
          children: "Retry",
          onClick: () => {
            if (toastId) toastManager.close(toastId);
            void load();
          },
        },
      });
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="mt-3 flex items-center gap-2 text-muted-foreground text-sm" role="status">
      <span>
        All {ids.length} loaded {ids.length === 1 ? "task is" : "tasks are"} selected.
      </span>
      <Button disabled={loading} onClick={() => void load()} size="xs" type="button" variant="link">
        {loading ? "Loading…" : `Select all ${total.toLocaleString("en-US")} matching tasks`}
      </Button>
    </div>
  );
}

function TaskGroupSection({
  board,
  search,
  group,
  selectedId,
  onNewTask,
}: {
  board: string;
  search: TasksSearch;
  group: TaskListGroup;
  selectedId: string | null;
  onNewTask: () => void;
}) {
  const headingId = useId();
  const storeKey = groupStoreKey(board, group.kind, group.key);
  const saved = useTaskGroupsStore((state) => state.collapsed[storeKey]);
  const setCollapsed = useTaskGroupsStore((state) => state.set);
  // While finding, every group with a match is open, so the match shows; a toggle then lasts
  // for this search only and the remembered choice stays as it was.
  const [findToggle, setFindToggle] = useState<{ q: string; collapsed: boolean } | null>(null);
  const finding = search.q ?? null;
  const collapsed =
    finding !== null
      ? findToggle?.q === finding
        ? findToggle.collapsed
        : false
      : (saved ?? group.collapsedAtFirst);
  const toggle = () => {
    if (finding !== null) setFindToggle({ q: finding, collapsed: !collapsed });
    else setCollapsed(storeKey, !collapsed);
  };
  const listId = `${headingId}-rows`;
  return (
    <section
      aria-labelledby={headingId}
      className="not-first:border-t not-first:border-border/60"
      data-task-group={`${group.kind}:${group.key}`}
    >
      <TaskGroupHeader
        collapsed={collapsed}
        group={group}
        id={headingId}
        listId={listId}
        onNewTask={onNewTask}
        onToggle={toggle}
      />
      {collapsed ? null : (
        <div id={listId}>
          <GroupPage args={groupArgs(search, group)} board={board} selectedId={selectedId} />
        </div>
      )}
    </section>
  );
}

/** A group's header: its glyph, name and count, a collapse chevron and a + for a new task. */
export function TaskGroupHeader({
  id,
  listId,
  group,
  collapsed,
  onToggle,
  onNewTask,
}: {
  /** The id of the group's name, for the group's aria-labelledby. */
  id: string;
  listId: string;
  group: TaskListGroup;
  collapsed: boolean;
  onToggle: () => void;
  onNewTask: () => void;
}) {
  return (
    // Sticks just below the page's top scroll fade, so a stuck header is never faded out.
    <div className="sticky top-[var(--workspace-titlebar-scroll-fade-height)] z-20 h-8 border-b border-border/60 bg-card">
      <div className="flex h-full items-center gap-1 bg-muted px-1.5 text-xs font-semibold leading-4 text-muted-foreground dark:bg-accent/40">
        {/* The heading holds the button (a heading inside a button is not valid HTML). */}
        <h2 className="flex min-w-0 flex-1">
          <Button
            aria-controls={collapsed ? undefined : listId}
            aria-expanded={!collapsed}
            className="min-w-0 flex-1 justify-start"
            onClick={onToggle}
            size="xs"
            type="button"
            variant="ghost"
          >
            <ChevronRightIcon
              aria-hidden="true"
              className={cn("size-3 transition-transform", !collapsed && "rotate-90")}
            />
            {group.kind === "status" ? (
              <TaskStatusGlyph decorative status={group.key} />
            ) : (
              <TaskPriorityIcon decorative priority={group.key} />
            )}
            <span className="shrink-0 font-semibold text-foreground" id={id}>
              {group.label}
            </span>
            <CountTotal className="shrink-0 text-muted-foreground" count={group.count} />
          </Button>
        </h2>
        <SharedTooltipTrigger
          label={`New task in ${group.label}`}
          render={
            <Button
              aria-label={`New task in ${group.label}`}
              onClick={onNewTask}
              size="icon-xs"
              type="button"
              variant="ghost-muted"
            />
          }
        >
          <PlusIcon aria-hidden="true" />
        </SharedTooltipTrigger>
      </div>
    </div>
  );
}

const NO_ROWS: readonly TaskSummary[] = [];

/** The last rows read, so an unchanged read gives the same list (useSyncExternalStore). */
class RowsSnapshot {
  private last: readonly TaskSummary[] = NO_ROWS;

  read(rows: readonly TaskSummary[]): readonly TaskSummary[] {
    const same = rows.length === this.last.length && rows.every((row, i) => row === this.last[i]);
    if (!same) this.last = rows;
    return this.last;
  }
}

/**
 * While `on`, the loaded tasks and the tasks a change just moved that fit a group's first page
 * (data/optimistic.ts cachedTasksFor), kept in step with the cache: a group a change to many tasks
 * just filled shows its rows at once, also when it was not on screen before.
 */
function useCachedRows(board: string, args: TasksArgs, on: boolean): readonly TaskSummary[] {
  const queryClient = useQueryClient();
  const me = useMe();
  const [snapshot] = useState(() => new RowsSnapshot());
  const read = () =>
    on ? snapshot.read(cachedTasksFor(cacheStore(queryClient), { board, ...args }, me)) : NO_ROWS;
  return useSyncExternalStore(
    (onChange) => queryClient.getQueryCache().subscribe(onChange),
    read,
    read,
  );
}

/** One page of a group's rows, then the next page once asked for ("Show 50 more"). */
function GroupPage({
  board,
  args,
  selectedId,
}: {
  board: string;
  args: TasksArgs;
  selectedId: string | null;
}) {
  const queryClient = useQueryClient();
  const options = taskQueries.list(board, args);
  const page = useQuery({
    ...options,
    // A group a change to many tasks just filled reads the server once that change is stored.
    queryFn: async (context) => {
      await writesSettled(queryClient);
      return await options.queryFn!(context);
    },
    placeholderData: keepPreviousData,
  });
  const [more, setMore] = useState(false);
  // A first page that a write of this tab made appear (a change to many tasks filled its group).
  const [filledByWrite] = useState(() => args.next === undefined && writesRunning(queryClient));
  // Until such a page loads, the group shows the loaded tasks that now fit it; any other page
  // shows the skeleton.
  const cached = useCachedRows(
    board,
    args,
    filledByWrite && page.data === undefined && page.isFetching,
  );
  // Rows already shown stay while a fetch again fails (offline): data/load-state.ts.
  if (page.data === undefined) {
    if (cached.length > 0) {
      return (
        <ul className="divide-y divide-border/60">
          {cached.map((summary) => (
            <li key={rowKey(summary.root)}>
              <TaskRow selected={summary.root.id === selectedId} summary={summary} />
            </li>
          ))}
        </ul>
      );
    }
    if (loadState(page) === "loading") return <RowSkeleton count={3} label="Loading tasks" />;
    return (
      <ErrorState
        className="py-4"
        error={page.error}
        onRetry={() => void page.refetch()}
        title="These tasks could not load"
      />
    );
  }
  const next = page.data.next;
  return (
    <>
      <ul className={cn("divide-y divide-border/60", page.isPlaceholderData && "opacity-60")}>
        {page.data.tasks.map((summary) => (
          <li key={rowKey(summary.root)}>
            <TaskRow selected={summary.root.id === selectedId} summary={summary} />
          </li>
        ))}
      </ul>
      {next ? (
        more ? (
          <GroupPage args={{ ...args, next }} board={board} selectedId={selectedId} />
        ) : (
          <div className="border-t border-border/60 p-1.5">
            <Button
              className="w-full"
              onClick={() => setMore(true)}
              size="xs"
              type="button"
              variant="ghost-muted"
            >
              Show {GROUP_PAGE} more
            </Button>
          </div>
        )
      ) : null}
    </>
  );
}
