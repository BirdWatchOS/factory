// A shared thread/task picker. Number searches resolve replies to their root.
// After t3code@cba2f06 apps/web/src/components/ThreadLinkPicker.tsx (Command rows and states).
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import { PickerRowContent } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/picker-row-content";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, MessagesSquareIcon, ListTodoIcon } from "lucide-react";
import { useState } from "react";

import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { q } from "~/data/queries";
import { useMessageSearch } from "~/features/search/queries";
import { taskQueries } from "~/features/tasks/queries";
import { titleOf } from "~/lib/board";

import {
  mergeCandidates,
  pickedThread,
  type PickedRoot,
  rootNumber,
  searchCandidates,
} from "./link-model";
import { linkQueries } from "./queries";
export type { PickedRoot } from "./link-model";

export interface RootPickerProps {
  board: string;
  kinds: ReadonlyArray<"thread" | "task">;
  exclude: readonly string[];
  linkedIds: readonly string[];
  onSelect: (root: PickedRoot) => void;
  pending?: boolean;
  suggestions: { channel: string | null };
}

export function RootPicker({
  board,
  kinds,
  exclude,
  linkedIds,
  onSelect,
  pending = false,
  suggestions,
}: RootPickerProps) {
  const [query, setQuery] = useState("");
  const text = query.trim();
  const number = rootNumber(text);
  const exact = useQuery({ ...q.thread(board, number ?? "0"), enabled: number !== null });
  const search = useMessageSearch(board, number === null ? text : "");
  const tasks = useQuery({ ...taskQueries.open(board), enabled: kinds.includes("task") });
  const recent = useQuery({
    ...linkQueries.recentThreads(board, suggestions.channel ?? ""),
    enabled: text === "" && kinds.includes("thread") && suggestions.channel !== null,
  });
  const suggested: PickedRoot[] = [
    ...(tasks.data?.tasks ?? []).flatMap((item): PickedRoot[] =>
      item.root.task
        ? [
            {
              id: item.root.id,
              kind: "task",
              title: item.title ?? titleOf(item.root.text),
              channel: item.root.channel,
              status: item.root.task.status,
            },
          ]
        : [],
    ),
    ...(recent.data?.threads ?? []).map((item): PickedRoot => ({
      id: item.root.id,
      kind: "thread",
      title: item.title ?? titleOf(item.root.text),
      channel: item.root.channel,
    })),
  ];
  const candidates = mergeCandidates(
    [
      number !== null && exact.data && !exact.data.root.deleted ? [pickedThread(exact.data)] : [],
      text === ""
        ? suggested
        : text.length >= 2 && number === null
          ? searchCandidates(search.results)
          : [],
    ],
    kinds,
    exclude,
  );
  const searching =
    number !== null
      ? exact.isPending
      : text === ""
        ? (kinds.includes("task") && tasks.isPending) ||
          (kinds.includes("thread") && suggestions.channel !== null && recent.isPending)
        : search.pending;
  const failed =
    number !== null ? exact.isError : text === "" ? tasks.isError || recent.isError : search.failed;
  return (
    <Command
      aria-label="Choose a thread or task"
      mode="none"
      value={query}
      onValueChange={setQuery}
    >
      <CommandInput disabled={pending} placeholder="Search by title or #number" />
      <CommandList scrollAreaClassName="max-h-80">
        {candidates.map((root) => {
          const linked = linkedIds.includes(root.id);
          return (
            <CommandItem
              key={root.id}
              value={root.id}
              disabled={pending || linked}
              onClick={() => onSelect(root)}
            >
              <PickerRowContent
                icon={
                  root.kind === "thread" ? (
                    <MessagesSquareIcon aria-hidden className="size-4 text-muted-foreground" />
                  ) : root.status ? (
                    <TaskStatusGlyph status={root.status} tooltip={false} />
                  ) : (
                    <ListTodoIcon aria-hidden className="size-4 text-muted-foreground" />
                  )
                }
                title={<span className="truncate">{root.title || "Untitled thread"}</span>}
                description={
                  <span className="truncate text-xs text-muted-foreground">
                    {root.kind === "thread"
                      ? `#${root.channel ?? ""}`
                      : root.status
                        ? `Task · ${taskStatusLabel(root.status)}`
                        : "Task"}
                  </span>
                }
              />
              <span className="text-xs text-muted-foreground tabular-nums">#{root.id}</span>
              {linked ? (
                <>
                  <CheckIcon aria-hidden className="size-3.5" />
                  <span className="text-xs text-muted-foreground">Linked</span>
                </>
              ) : null}
            </CommandItem>
          );
        })}
        {candidates.length === 0 ? (
          <div role="status" className="px-3 py-6 text-center text-sm text-muted-foreground">
            {searching
              ? text === ""
                ? "Loading…"
                : "Searching…"
              : failed
                ? "Search failed. Try again."
                : text === "" || (number === null && text.length < 2)
                  ? "Type a title or #number"
                  : "No matches"}
          </div>
        ) : null}
      </CommandList>
    </Command>
  );
}
