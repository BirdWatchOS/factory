"use client";
// Agent runs (owners only, D150): the board's task runs, newest first, with who sent each, the
// task, the host, how it ended, how long it worked and, on API-key runs, the cost. A person filter
// narrows the list to one sender. Nothing else is here: no totals, no caps and no switch.
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/select";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BotIcon, LockIcon } from "lucide-react";
import { useState } from "react";

import { ErrorState } from "~/components/error-state";
import { call } from "~/data/call";
import { q, useMe } from "~/data/queries";
import { RunsList } from "~/features/tasks/agent-run/runs-list";
import { SettingsEmpty, SettingsSection } from "~/features/settings/settings-section";
import { api } from "~/lib/api";
import { readLastChannel } from "~/shell/last-channel";

const EVERYONE = "everyone";

export function AgentRunsPage() {
  const me = useMe();
  if (me.role !== "owner") {
    return (
      <SettingsSection title="Agent runs">
        <SettingsEmpty
          description="Ask a board owner to see the board's agent runs. Each task's runs are in its ... menu."
          icon={LockIcon}
          title="Only owners see the board's agent runs"
        />
      </SettingsSection>
    );
  }
  return <BoardRuns />;
}

function BoardRuns() {
  // The board of the last channel you opened, as Connect an agent does, else "main".
  const boards = useQuery(q.boards());
  const last = readLastChannel()?.board ?? "main";
  const board = boards.data?.some((each) => each.name === last) ? last : "main";
  const people = useQuery(q.mentionables(board));
  const [person, setPerson] = useState<string>(EVERYONE);
  const list = useInfiniteQuery({
    queryKey: ["task-runs", "board", board, person],
    queryFn: ({ pageParam }) =>
      call("query", api.taskRuns.listForBoard, {
        board,
        ...(person !== EVERYONE ? { person } : {}),
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    enabled: !boards.isPending,
    staleTime: 0,
  });
  const runs = list.data?.pages.flatMap((page) => page.runs) ?? [];
  const persons = (people.data ?? []).filter((each) => each.kind === "person");
  const personName = persons.find((each) => each.principal === `user:${person}`)?.name;

  return (
    <SettingsSection
      description={`What agents did on tasks in the board ${board}, newest first.`}
      headerAction={
        <Select
          onValueChange={(value) => {
            if (typeof value === "string") setPerson(value);
          }}
          value={person}
        >
          <SelectTrigger aria-label="Who sent the runs" className="w-44" size="sm">
            <SelectValue>{person === EVERYONE ? "Everyone" : (personName ?? person)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            <SelectItem value={EVERYONE}>Everyone</SelectItem>
            {persons.map((each) => (
              <SelectItem key={each.principal} value={each.principal.replace(/^user:/, "")}>
                {each.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
      title="Agent runs"
    >
      {list.isError ? (
        <ErrorState
          error={list.error}
          onRetry={() => void list.refetch()}
          title="Couldn't load the agent runs"
        />
      ) : list.isPending ? (
        <p className="px-4 py-3 text-muted-foreground text-sm">Loading runs…</p>
      ) : runs.length === 0 ? (
        <SettingsEmpty
          description="Send a task to an agent from its panel, and its runs show up here."
          icon={BotIcon}
          title={person === EVERYONE ? "No agent runs yet" : "No runs from this person"}
        />
      ) : (
        <div className="px-4 py-1">
          <RunsList runs={runs} showTask />
          {list.hasNextPage ? (
            <Button
              className="mb-2 w-full"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
              size="sm"
              type="button"
              variant="ghost"
            >
              Show more
            </Button>
          ) : null}
        </div>
      )}
    </SettingsSection>
  );
}
