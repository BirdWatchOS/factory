"use client";
// Tasks, as in Linear: every task on the board you can read, grouped by status (or priority),
// each group loading and paging on its own, with Find on the server, views, filters, sort and
// grouping kept in the URL. A row opens the task panel. Keys: / finds, j and k move, o or Enter
// opens, C makes a new task; on a row, S, P, A and I change it (features/tasks/task-keys.ts).
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestsPage.tsx and
// apps/web/src/components/issue/IssuesPage.tsx (list page, toolbar, grouped rows).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ListTodoIcon, PlusIcon, SearchXIcon, UserRoundXIcon } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { RowSkeleton } from "~/components/row-skeleton";
import { loadState } from "~/data/load-state";
import { q } from "~/data/queries";
import { keyboardBusy } from "~/features/tasks/list-keys";
import { NewTaskDialog, type NewTaskPreset } from "~/features/tasks/new-task-dialog";
import { taskQueries } from "~/features/tasks/queries";
import { focusListAfterChange } from "~/features/tasks/task-keys";
import { TaskList } from "~/features/tasks/task-list";
import {
  countsArgs,
  emptyElsewhere,
  emptyKind,
  emptyText,
  headerSummary,
  listGroups,
  NO_FILTERS,
  viewCounts,
  type TaskListGroup,
  type TasksSearch,
  urlPatch,
  validateTasksSearch,
} from "~/features/tasks/task-list-model";
import { type FilterActor, TaskToolbar } from "~/features/tasks/task-toolbar";
import { validateBoardSearch } from "~/lib/board-search";
import {
  Link,
  replaceSearch,
  useNavigate,
  useBoardParams,
  type Search,
  useSearch,
} from "~/lib/router";
import { useToastPlace } from "~/lib/toast-place";
import { useShell } from "~/shell/shell-context";

/** The page's own search, and the board's (?task=, ?thread=, ?message=). */
function validateSearch(search: Search) {
  return { ...validateBoardSearch(search), ...validateTasksSearch(search) };
}

export function TasksPage() {
  const board = useBoardParams().board ?? "";
  const search = useSearch(validateSearch);
  const navigate = useNavigate();
  const shell = useShell();
  const searchRef = useRef<HTMLInputElement>(null);
  // Toasts sit where they cover no control: in the top bar, else at the bottom right.
  const headRef = useRef<HTMLDivElement>(null);
  useToastPlace(headRef);
  const [creating, setCreating] = useState<NewTaskPreset | null>(null);

  const counts = useQuery({
    ...taskQueries.list(board, countsArgs(search)),
    placeholderData: keepPreviousData,
  });
  const actors: FilterActor[] = (useQuery(q.mentionables(board)).data ?? []).map((option) => ({
    actor: option.actor,
    name: option.name,
    kind: option.kind,
  }));

  // A list that has data keeps it while a fetch again fails (offline): data/load-state.ts.
  const state = loadState(counts);
  const groups = counts.data ? listGroups(search, counts.data) : [];
  const shownCount = groups.reduce((sum, group) => sum + group.count, 0);
  const selectedId =
    (search.task ?? search.thread) === undefined ? null : String(search.task ?? search.thread);

  const change = (patch: Partial<TasksSearch>) => {
    const update = (prev: Search) => ({ ...prev, ...urlPatch(patch) });
    // The find box's text changes only the current entry, without a navigation; views and
    // filters are steps you can go Back to.
    if (Object.keys(patch).length === 1 && "q" in patch) replaceSearch(update);
    else void navigate({ search: update });
  };
  const newTask = (preset: NewTaskPreset = {}) => setCreating(preset);
  const newInGroup = (group: TaskListGroup) =>
    newTask(group.kind === "status" ? { status: group.key } : { priority: group.key });

  const keys = { preventDefault: true, enabled: creating === null, ignoreEventWhen: keyboardBusy };
  useHotkeys("slash", () => searchRef.current?.focus(), keys);
  useHotkeys("c", () => newTask(), keys);

  // A button of the empty list that changes the view or the filters takes the empty list away:
  // once the new list has loaded, focus goes to its first row, else to the list
  // (task-keys.ts focusListAfterChange).
  const focusAfterChange = useRef<{ from: string; ring: boolean } | null>(null);
  const searchKey = JSON.stringify(search);
  const settled = state === "ready" && !counts.isPlaceholderData;
  const hasRows = groups.length > 0;
  useEffect(() => {
    const after = focusAfterChange.current;
    if (!after || after.from === searchKey || !settled) return;
    focusAfterChange.current = null;
    return focusListAfterChange(hasRows, after.ring);
  }, [searchKey, settled, hasRows]);
  const changeFromEmpty =
    (patch: Partial<TasksSearch>) => (event: MouseEvent<HTMLButtonElement>) => {
      focusAfterChange.current = {
        from: searchKey,
        ring: event.currentTarget.matches(":focus-visible"),
      };
      change(patch);
    };

  const kind = emptyKind(search);
  const tabCounts = counts.data ? viewCounts(search, counts.data.counts) : null;
  // The view shows none of what the find text and filters let through, but another view does:
  // say where, with a button to go there, as Linear's view tabs count them. Not while the counts
  // are still those of the earlier find text or filters (placeholder data): they would tell of
  // another search.
  const elsewhere =
    tabCounts && !counts.isPlaceholderData ? emptyElsewhere(search, tabCounts) : null;
  const showElsewhere = elsewhere ? (
    <Button
      onClick={changeFromEmpty({ view: elsewhere.view === "active" ? undefined : elsewhere.view })}
      size="sm"
      variant="outline"
    >
      {elsewhere.action}
    </Button>
  ) : null;
  const searchEverything = (
    <Button onClick={() => shell.openSwitcher(search.q ?? "")} size="sm" variant="outline">
      Search everything
    </Button>
  );
  const clearFilters = (
    <Button onClick={changeFromEmpty(NO_FILTERS)} size="sm" variant="outline">
      Clear filters
    </Button>
  );
  const emptyAction =
    kind === "find" ? (
      <div className="flex flex-wrap justify-center gap-2">
        {showElsewhere}
        {searchEverything}
      </div>
    ) : kind === "find-filters" ? (
      // The text and a filter both hide tasks: either can be the one to let go of.
      <div className="flex flex-wrap justify-center gap-2">
        {showElsewhere}
        {clearFilters}
        {searchEverything}
      </div>
    ) : kind === "filters" ? (
      <div className="flex flex-wrap justify-center gap-2">
        {showElsewhere}
        {clearFilters}
      </div>
    ) : kind === "mine" ? (
      <div className="flex flex-wrap justify-center gap-2">
        {showElsewhere}
        <Button onClick={changeFromEmpty({ mine: undefined })} size="sm" variant="outline">
          Show all
        </Button>
      </div>
    ) : (
      <Button onClick={() => newTask(kind === "backlog" ? { status: "backlog" } : {})} size="sm">
        <PlusIcon aria-hidden="true" />
        New task
      </Button>
    );
  const empty = (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          {kind === "find" || kind === "find-filters" || kind === "filters" ? (
            <SearchXIcon />
          ) : kind === "mine" ? (
            <UserRoundXIcon />
          ) : (
            <ListTodoIcon />
          )}
        </EmptyMedia>
        <EmptyTitle>{emptyText(kind, search)}</EmptyTitle>
        {elsewhere ? (
          <EmptyDescription>{elsewhere.text}</EmptyDescription>
        ) : kind === "active" || kind === "all" ? (
          <EmptyDescription>
            A task is work with a status, a priority, an assignee and its own discussion.
          </EmptyDescription>
        ) : null}
      </EmptyHeader>
      <EmptyContent>{emptyAction}</EmptyContent>
    </Empty>
  );

  const actions = (
    <SharedTooltipTrigger
      label={
        <span className="flex items-center gap-2">
          New task <Kbd>C</Kbd>
        </span>
      }
      render={
        <Button
          className="me-1"
          aria-label="New task"
          onClick={() => newTask()}
          variant="outline"
          size="compact"
          type="button"
        />
      }
    >
      <PlusIcon aria-hidden="true" />
      <span className="max-sm:sr-only">New task</span>
    </SharedTooltipTrigger>
  );

  return (
    <Page
      actions={actions}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] gap-0 px-3 pb-8 sm:px-6"
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "tasks", label: "Tasks" },
      ]}
      width="readable"
    >
      <div ref={headRef}>
        <PageHeading
          title="Tasks"
          description={counts.data ? headerSummary(search, counts.data.counts) : undefined}
          className="mb-4"
        />
        <TaskToolbar
          actors={actors}
          board={board}
          counts={tabCounts}
          fetching={counts.isPlaceholderData}
          onChange={change}
          resultCount={state === "ready" ? shownCount : null}
          search={search}
          searchRef={searchRef}
        />
      </div>
      {state === "loading" ? (
        <RowSkeleton count={6} label="Loading tasks" />
      ) : state === "failed" ? (
        <ErrorState
          error={counts.error}
          onRetry={() => void counts.refetch()}
          title="Tasks could not load"
        />
      ) : groups.length === 0 ? (
        // When a change moves the last rows out of the view, focus comes here, and only then can
        // it take focus (task-keys.ts).
        <div
          aria-label="Tasks"
          className="mt-4 rounded-[10px] focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
          data-row-focus-fallback=""
          role="group"
        >
          {empty}
        </div>
      ) : (
        <TaskList
          board={board}
          fetching={counts.isPlaceholderData}
          groups={groups}
          onNewTask={newInGroup}
          search={search}
          selectedId={selectedId}
        />
      )}
      <NewTaskDialog
        board={board}
        onOpenChange={(open) => setCreating(open ? (creating ?? {}) : null)}
        open={creating !== null}
        preset={creating ?? undefined}
      />
    </Page>
  );
}
