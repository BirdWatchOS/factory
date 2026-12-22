// A list of task runs, newest first (D150): who sent each, when, how long it worked, how it ended
// and, on API-key runs, its cost. The task's "..." menu shows its own runs (AgentRunsDialog), and
// Settings → Agent runs shows the board's runs to owners. Paged by the server's cursor.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BotIcon } from "lucide-react";
import { useId } from "react";

import { authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { Chip, type ChipTone } from "~/components/chip";
import { ErrorState } from "~/components/error-state";
import { RelativeTime } from "~/components/time";
import { call } from "~/data/call";
import { useActorNames } from "~/features/chat/queries";
import { api } from "~/lib/api";
import { taskSearch } from "~/lib/navigation";
import { Link } from "~/lib/router";

import { availabilityQuery, taskRunKeys } from "./api";
import { costText, elapsedText, isOpenRun, sendBlock, type TaskRunView } from "./run-model";
import { openSendMenuFor } from "./send-menu";
import { BlockLine } from "./block-line";

/** How a run ended (or that it is still going), in one word or two. */
export function outcomeLabel(run: Pick<TaskRunView, "state" | "outcome" | "endedAt">): {
  text: string;
  tone: ChipTone;
} {
  if (isOpenRun(run)) {
    return run.state === "waiting"
      ? { text: "Waiting", tone: "warning" }
      : { text: "Working", tone: "info" };
  }
  switch (run.outcome) {
    case "completed":
      return { text: "Finished", tone: "success" };
    case "stopped":
      return { text: "Stopped", tone: "neutral" };
    case "limit":
      return { text: "Limit reached", tone: "warning" };
    case "expired":
      return { text: "Expired", tone: "neutral" };
    case "lost":
      return { text: "Lost", tone: "error" };
    default:
      return { text: "Failed", tone: "error" };
  }
}

export function RunsList({
  runs,
  showTask = false,
}: {
  runs: readonly TaskRunView[];
  /** The board's list: each row names and opens its task. */
  showTask?: boolean;
}) {
  const names = useActorNames();
  return (
    <ul aria-label="Agent runs" className="flex flex-col divide-y">
      {runs.map((run) => {
        const outcome = outcomeLabel(run);
        const sender = authorDisplay(run.sender, names).name;
        const length =
          run.startedAt !== null && run.endedAt !== null
            ? elapsedText(run.endedAt - run.startedAt)
            : null;
        return (
          <li
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm"
            data-run-row={run.id}
            key={run.id}
          >
            <Avatar actor={run.sender} size="xs" />
            <span className="min-w-0 truncate font-medium">{sender}</span>
            {showTask ? (
              <Link
                className="font-mono text-muted-foreground text-xs tabular-nums hover:text-foreground"
                params={{ board: run.board }}
                search={taskSearch(run.task)}
                to="/board/$board/tasks"
              >
                #{run.task}
              </Link>
            ) : null}
            <Chip size="sm" tone={outcome.tone}>
              {outcome.text}
            </Chip>
            <span className="ms-auto flex items-center gap-2 text-muted-foreground text-xs">
              {showTask ? <span>{run.host === "machine" ? "Machine" : run.host}</span> : null}
              {run.startedAt !== null ? <RelativeTime at={run.startedAt} /> : null}
              {length ? <span className="tabular-nums">{length}</span> : null}
              <span>{costText(run)}</span>
            </span>
            {run.error && !isOpenRun(run) && run.outcome !== "completed" ? (
              <p className={cn("basis-full text-muted-foreground text-xs wrap-anywhere")}>
                {run.error}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The empty list's Send to agent, in the same state as the header's button: disabled, with its
 * reason, for a person with no machine or none signed in. A click still opens the menu, which says
 * the same.
 */
function DialogSendButton({ onSend }: { onSend: () => void }) {
  const reasonId = useId();
  const availability = useQuery(availabilityQuery()).data;
  const block = availability ? sendBlock(availability) : null;
  return (
    <>
      <Button
        {...(block ? { "aria-disabled": true, "aria-describedby": reasonId } : {})}
        onClick={onSend}
        size="sm"
        type="button"
        variant="outline"
      >
        <BotIcon aria-hidden="true" />
        <span className={block ? "text-muted-foreground" : undefined}>Send to agent</span>
      </Button>
      {block ? <BlockLine block={block} id={reasonId} /> : null}
    </>
  );
}

/** The task's runs: the "..." menu's Agent runs. */
export function AgentRunsDialog({
  board,
  task,
  open,
  onOpenChange,
  canSend,
}: {
  board: string;
  task: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Send to agent shows in the panel: the empty list offers it. */
  canSend: boolean;
}) {
  const list = useInfiniteQuery({
    queryKey: taskRunKeys.list(board, task),
    queryFn: ({ pageParam }) =>
      call("query", api.taskRuns.listForTask, {
        board,
        task,
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    enabled: open,
    staleTime: 0,
  });
  const runs = list.data?.pages.flatMap((page) => page.runs) ?? [];
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Agent runs on #{task}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {list.isError ? (
            <ErrorState
              error={list.error}
              onRetry={() => void list.refetch()}
              title="Couldn't load the runs"
            />
          ) : list.isPending ? (
            <p className="text-muted-foreground text-sm">Loading runs…</p>
          ) : runs.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <BotIcon aria-hidden="true" className="size-5 text-muted-foreground" />
              <p className="text-muted-foreground text-sm">No agent has worked on this task yet.</p>
              {canSend ? (
                <DialogSendButton
                  onSend={() => {
                    onOpenChange(false);
                    openSendMenuFor(board, task);
                  }}
                />
              ) : null}
            </div>
          ) : (
            <>
              <RunsList runs={runs} />
              {list.hasNextPage ? (
                <Button
                  className="w-full"
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Show more
                </Button>
              ) : null}
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
