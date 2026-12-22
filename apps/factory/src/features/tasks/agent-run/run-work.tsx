// Show work on the run card (D150): the run's own events, read-only, drawn with /chat's rows
// (tool calls, the agent's messages, notices, turns that did not complete). Only the sender sees
// them: a machine's tools can show its owner's own files (GET /api/chat/task-runs/<run>/events
// enforces it). While the run is open it asks for new events every second while the tab is
// visible, and stops when the run ends. At phone width it opens as a full-screen sheet.
import type { HarnessEvent } from "@birdwatch/factory-harness-provider";
import {
  Sheet,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/sheet";
import { useMediaQuery } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useMediaQuery";
import { queryOptions, useQuery } from "@tanstack/react-query";

import { ErrorState } from "~/components/error-state";
import { ChatApiError, EVENTS_PAGE } from "~/features/harness-chat/api";
import {
  AssistantMessage,
  NoticeRow,
  ToolCallRow,
  TurnEndedRow,
} from "~/features/harness-chat/chat-rows";
import { buildChatRows, type ChatRow, lastSeq, mergeEvents } from "~/features/harness-chat/rows";

import { taskRunApi, taskRunKeys } from "./api";
import type { TaskRunView } from "./run-model";

/** Pages read in one poll, so a long history never blocks the next poll. */
const MAX_PAGES = 20;
const POLL_MS = 1_000;

function isFinal(error: unknown): boolean {
  return error instanceof ChatApiError && error.status >= 400 && error.status < 500;
}

function workQuery(run: string, open: boolean) {
  return queryOptions({
    queryKey: taskRunKeys.events(run),
    queryFn: async ({ client, signal }): Promise<readonly HarnessEvent[]> => {
      const before = client.getQueryData<readonly HarnessEvent[]>(taskRunKeys.events(run)) ?? [];
      let events = before;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await taskRunApi.events(run, lastSeq(events), signal);
        events = mergeEvents(events, response.events);
        if (response.events.length < EVENTS_PAGE) break;
      }
      return events;
    },
    structuralSharing: false,
    retry: (count, error) => !isFinal(error) && count < 2,
    // Hidden tabs pause polling (TanStack's default), and an ended run is read once.
    refetchInterval: (query) => (open && !isFinal(query.state.error) ? POLL_MS : false),
  });
}

function WorkRow({ row }: { row: ChatRow }) {
  switch (row.kind) {
    case "person":
      // The run's instructions, as each turn got them.
      return (
        <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-muted-foreground text-xs">
          {row.text}
        </p>
      );
    case "assistant":
      return <AssistantMessage text={row.text} />;
    case "tool":
      return <ToolCallRow item={row.item} />;
    case "ended":
      return <TurnEndedRow message={row.message} outcome={row.outcome} />;
    case "notice":
      return <NoticeRow level={row.level} message={row.message} />;
  }
}

function WorkList({ run }: { run: TaskRunView }) {
  const open = run.endedAt === null;
  const work = useQuery(workQuery(run.id, open));
  if (work.isError && work.data === undefined) {
    return (
      <ErrorState
        error={work.error}
        onRetry={() => void work.refetch()}
        title="Couldn't load the agent's work. Retrying…"
      />
    );
  }
  if (work.data === undefined) {
    return <p className="text-muted-foreground text-xs">Loading the agent's work…</p>;
  }
  const rows = buildChatRows(work.data, { authMethod: run.authMethod });
  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">Nothing yet. The agent's work shows here.</p>
    );
  }
  return (
    <ol aria-label="The agent's work" className="flex flex-col gap-2">
      {rows.map((row) => (
        <li className="min-w-0" key={row.key}>
          <WorkRow row={row} />
        </li>
      ))}
    </ol>
  );
}

export function RunWork({
  run,
  open,
  onOpenChange,
}: {
  run: TaskRunView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const phone = useMediaQuery("max-sm");
  if (!open) return null;
  if (phone) {
    return (
      <Sheet onOpenChange={onOpenChange} open>
        <SheetPopup className="h-dvh" side="bottom">
          <SheetHeader>
            <SheetTitle>The agent's work on #{run.task}</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
            <WorkList run={run} />
          </div>
        </SheetPopup>
      </Sheet>
    );
  }
  return (
    <div className="scrollbar-thin max-h-96 overflow-y-auto rounded-md border p-2">
      <WorkList run={run} />
    </div>
  );
}
