// Tasks: every task on the board you can read, grouped by state, with find, views, filters
// and sort kept in the URL. A row opens the task panel. Keys: / finds, j and k
// move, o or Enter opens, c makes a new task, n claims the next ready one (a toast offers Undo).
// The title bar holds "Claim next" and "New task"; the body toolbar holds search and filters.
// After t3code@cba2f06 apps/web/src/components/pullRequest/PullRequestsPage.tsx and
// apps/web/src/components/issue/IssuesPage.tsx (list page, toolbar, grouped rows).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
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
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ListTodoIcon, PlusIcon, SearchXIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { ErrorState } from "~/components/error-state";
import { Page } from "~/components/page";
import { PageHeading } from "~/components/page-heading";
import { taskSummary } from "~/features/tasks/task-summary";
import { RowSkeleton } from "~/components/row-skeleton";
import { q, throwRouteError, useMe } from "~/data/queries";
import { useClaimNext, useTaskCommand } from "~/features/tasks/mutations";
import { NewTaskDialog } from "~/features/tasks/new-task-dialog";
import { taskQueries } from "~/features/tasks/queries";
import { keyboardBusy } from "~/features/tasks/list-keys";
import { ClaimButton } from "~/features/tasks/task-action-buttons";
import { TaskList } from "~/features/tasks/task-list";
import {
  activeFilters,
  filterByText,
  groupTasks,
  isMine,
  sortTasks,
  tasksArgs,
  type TasksSearch,
  validateTasksSearch,
} from "~/features/tasks/task-list-model";
import { type FilterActor, TaskToolbar } from "~/features/tasks/task-toolbar";
import { claims, newClaimToken } from "~/lib/board";
import { taskTitle } from "~/features/tasks/task-title";
import { taskSearch } from "~/lib/navigation";

export const Route = createFileRoute("/_authed/board/$board/tasks")({
  validateSearch: validateTasksSearch,
  loaderDeps: ({ search }) => ({ args: tasksArgs(search) }),
  loader: async ({ context: { queryClient }, params: { board }, deps, cause }) => {
    const list = taskQueries.list(board, deps.args);
    // A filter change keeps the old rows on screen (dimmed) while the new ones load, so only
    // the first visit waits for data.
    if (cause !== "enter") {
      void queryClient.prefetchQuery(list);
      return;
    }
    try {
      await Promise.all([
        queryClient.ensureQueryData(list),
        queryClient.ensureQueryData(taskQueries.open(board)),
      ]);
    } catch (error) {
      throwRouteError(error);
    }
  },
  head: ({ params }) => ({ meta: [{ title: `Tasks · ${params.board} · Factory` }] }),
  component: TasksPage,
});

function TasksPage() {
  const { board } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const me = useMe();
  const searchRef = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);

  const list = useQuery({
    ...taskQueries.list(board, tasksArgs(search)),
    placeholderData: keepPreviousData,
  });
  const openList = useQuery(taskQueries.open(board));
  const actors: FilterActor[] = (useQuery(q.mentionables()).data ?? []).map((option) => ({
    actor: option.actor,
    name: option.name,
    kind: option.kind,
  }));

  const view = search.view ?? "open";
  const loaded = list.data?.tasks ?? [];
  const scoped = view === "mine" ? loaded.filter((summary) => isMine(summary.root, me)) : loaded;
  const shown = sortTasks(filterByText(scoped, search.q), search.sort ?? "oldest");
  const groups = groupTasks(shown);
  const openTasks = openList.data?.tasks;
  const counts = {
    open: openList.data?.counts.open ?? openTasks?.length ?? null,
    mine: openTasks ? openTasks.filter((summary) => isMine(summary.root, me)).length : null,
  };
  const selectedId =
    (search.task ?? search.thread) === undefined ? null : String(search.task ?? search.thread);
  const narrowed = activeFilters(search) > 0 || Boolean(search.q);
  const cut = loaded.length >= (tasksArgs(search).limit ?? Number.POSITIVE_INFINITY);

  const change = (patch: Partial<TasksSearch>) =>
    void navigate({
      search: (prev) => ({ ...prev, ...patch }),
      // Typing in the find box replaces the entry; views and filters are steps you can go Back to.
      replace: Object.keys(patch).length === 1 && "q" in patch,
    });
  const clearAll = () =>
    change({
      state: undefined,
      assignee: undefined,
      owner: undefined,
      claimedBy: undefined,
      q: undefined,
    });

  const claimNext = useClaimNext();
  const command = useTaskCommand();
  const takeNext = () => {
    if (claimNext.isPending) return;
    const token = newClaimToken();
    claimNext.mutate(
      { board, token },
      {
        onSuccess: (result) => {
          if (!result) {
            toastManager.add({ type: "info", title: "Nothing is ready for you right now." });
            return;
          }
          const id = result.task.id;
          const epoch = result.claim.epoch;
          claims.set(board, id, { token, epoch });
          void navigate({ search: taskSearch(id) });
          // Claim next takes a task without asking (the bare N key too), so the claim is said out
          // loud and can be undone.
          const toastId = toastManager.add({
            type: "success",
            title: `Claimed #${id}`,
            description: taskTitle(result.task),
            actionProps: {
              children: "Undo",
              onClick: () => {
                toastManager.close(toastId);
                command.mutate({ kind: "release", board, id, epoch, token });
              },
            },
          });
        },
      },
    );
  };

  const keys = { preventDefault: true, enabled: !creating, ignoreEventWhen: keyboardBusy };
  useHotkeys("slash", () => searchRef.current?.focus(), keys);
  useHotkeys("c", () => setCreating(true), keys);
  useHotkeys("n", takeNext, keys);

  const empty = narrowed ? (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon />
        </EmptyMedia>
        <EmptyTitle>No tasks match</EmptyTitle>
        <EmptyDescription>Try other words, or clear the filters.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={clearAll} size="sm" variant="outline">
          Clear filters
        </Button>
      </EmptyContent>
    </Empty>
  ) : (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ListTodoIcon />
        </EmptyMedia>
        <EmptyTitle>
          {view === "mine"
            ? "Nothing open is yours"
            : view === "done"
              ? "No completed tasks yet"
              : view === "all"
                ? "No tasks yet"
                : "No open tasks"}
        </EmptyTitle>
        <EmptyDescription>
          {view === "mine"
            ? "Tasks you own, or that are assigned to or claimed by you or your agents, show up here."
            : "A task is work with a state and its own discussion. People and agents claim it, work on it and finish it."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button onClick={() => setCreating(true)} size="sm">
          <PlusIcon aria-hidden="true" />
          New task
        </Button>
      </EmptyContent>
    </Empty>
  );

  const actions = (
    <>
      <ClaimButton
        action={{
          hint: (
            <span className="flex items-center gap-2">
              Claim the oldest ready task you may take <Kbd>N</Kbd>
            </span>
          ),
          run: takeNext,
          label: <span className="max-sm:sr-only">Claim next</span>,
        }}
        className="min-w-7"
        pending={claimNext.isPending}
        variant="primary"
      />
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
            onClick={() => setCreating(true)}
            variant="outline"
            size="compact"
            type="button"
          />
        }
      >
        <PlusIcon aria-hidden="true" />
        <span className="max-sm:sr-only">New task</span>
      </SharedTooltipTrigger>
    </>
  );

  return (
    <Page
      actions={actions}
      containerClassName="max-w-[calc(var(--chat-content-max-width)+3rem)] gap-0 px-6 pb-8"
      crumbs={[
        { key: "board", label: board, link: <Link params={{ board }} to="/board/$board" /> },
        { key: "tasks", label: "Tasks" },
      ]}
      width="readable"
    >
      <PageHeading
        title="Tasks"
        description={taskSummary(openList.data?.counts)}
        className="mb-4"
      />
      <TaskToolbar
        actors={actors}
        counts={counts}
        fetching={list.isPlaceholderData}
        onChange={change}
        resultCount={list.isPending || list.isError ? null : shown.length}
        search={search}
        searchRef={searchRef}
      />
      {list.isPending ? (
        <RowSkeleton count={6} label="Loading tasks" />
      ) : list.isError ? (
        <ErrorState
          error={list.error}
          onRetry={() => void list.refetch()}
          title="Tasks could not load"
        />
      ) : (
        <TaskList
          empty={empty}
          fetching={list.isPlaceholderData}
          footer={
            cut ? (
              <p className="text-center text-muted-foreground text-xs">
                Showing the first {loaded.length} tasks. Filter by state or person to see the rest.
              </p>
            ) : null
          }
          groups={groups}
          selectedId={selectedId}
        />
      )}
      <NewTaskDialog board={board} onOpenChange={setCreating} open={creating} />
    </Page>
  );
}
