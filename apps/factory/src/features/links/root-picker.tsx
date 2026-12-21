// A shared thread/task picker. Number searches resolve replies to their root. Before you type it
// suggests, in groups: Recent (the roots you opened last), the tasks of the threads this root
// links to, the board's open tasks and the channel's active threads (D154).
// After t3code@cba2f06 apps/web/src/components/ThreadLinkPicker.tsx (Command rows and states).
import {
  Command,
  CommandCollection,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/command";
import { PickerRowContent } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/picker-row-content";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, MessagesSquareIcon, ListTodoIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { q } from "~/data/queries";
import { useMessageSearch } from "~/features/search/queries";
import { taskQueries } from "~/features/tasks/queries";
import { titleOf } from "~/lib/board";

import {
  type CandidateGroup,
  finishedLast as finishedLastOf,
  heldEnterPick,
  holdsEnter,
  mergeGroups,
  pickedThread,
  type PickedRoot,
  rankByTitle,
  rootNumber,
  searchCandidates,
} from "./link-model";
import { linkQueries } from "./queries";
import { useRecentRootIds } from "./recent-roots";
export type { PickedRoot } from "./link-model";

export interface RootPickerProps {
  board: string;
  kinds: ReadonlyArray<"thread" | "task">;
  exclude: readonly string[];
  linkedIds: readonly string[];
  onSelect: (root: PickedRoot) => void;
  pending?: boolean;
  /**
   * channel: the channel whose active threads are suggested. root: the thread or task being
   * linked from, whose linked threads' tasks are suggested.
   */
  suggestions: { channel: string | null; root?: string | null };
  /** List finished tasks (Done, Canceled) last, as the blocker pickers do. */
  finishedLast?: boolean;
  /** The picker's name for screen readers. */
  label?: string;
  /** The word beside a root already related this way. */
  linkedLabel?: string;
  /** Why a root cannot be picked (shown beside it, disabled), or null when it can. */
  unavailable?: (root: PickedRoot) => string | null;
  /** A line under the search box, such as why the server refused the last pick. */
  notice?: string | null;
}

export function RootPicker({
  board,
  kinds,
  exclude,
  linkedIds,
  onSelect,
  pending = false,
  suggestions,
  finishedLast = false,
  label = "Choose a thread or task",
  linkedLabel = "Linked",
  unavailable,
  notice = null,
}: RootPickerProps) {
  const [query, setQuery] = useState("");
  // The text an Enter was pressed for while its search ran, and a count for each such Enter. The
  // Enter is acted on once, when the answer arrives, so typing fast and pressing Enter at once
  // still links the match.
  const [heldEnter, setHeldEnter] = useState<{ text: string; n: number } | null>(null);
  const actedOn = useRef(0);
  // A line that says what became of a held Enter (stale rows stay on screen while a search
  // runs, so the list alone does not say it). Written directly, so screen readers hear each note.
  const heldStatus = useRef<HTMLParagraphElement>(null);
  const say = (words: string) => {
    if (heldStatus.current) heldStatus.current.textContent = words;
  };
  const text = query.trim();
  const number = rootNumber(text);
  const exact = useQuery({ ...q.thread(board, number ?? "0"), enabled: number !== null });
  // A last word of one letter is searched too, so "link B" finds "link B" (asYouType).
  const search = useMessageSearch(board, number === null ? text : "", { keepShortWord: true });
  const tasks = useQuery({ ...taskQueries.open(board), enabled: kinds.includes("task") });
  const recent = useQuery({
    ...linkQueries.recentThreads(board, suggestions.channel ?? ""),
    enabled: text === "" && kinds.includes("thread") && suggestions.channel !== null,
  });
  const recentIds = useRecentRootIds(board);
  const root = suggestions.root ?? null;
  const suggesting = text === "" && (root !== null || recentIds.length > 0);
  const suggestedRoots = useQuery({
    ...linkQueries.suggestions(board, root, recentIds),
    enabled: suggesting,
  });
  const openTasks = (tasks.data?.tasks ?? []).flatMap((item): PickedRoot[] =>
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
  );
  const channelThreads = (recent.data?.threads ?? []).map((item): PickedRoot => ({
    id: item.root.id,
    kind: "thread",
    title: item.title ?? titleOf(item.root.text),
    channel: item.root.channel,
  }));
  const order = (roots: PickedRoot[]) => (finishedLast ? finishedLastOf(roots) : roots);
  const groups = mergeGroups(
    text === ""
      ? [
          { label: "Recent", roots: order(suggestedRoots.data?.recent ?? []) },
          { label: "From linked threads", roots: order(suggestedRoots.data?.related ?? []) },
          { label: "Open tasks", roots: openTasks },
          {
            label: suggestions.channel ? `Threads in #${suggestions.channel}` : "Threads",
            roots: channelThreads,
          },
        ]
      : [
          {
            label: "",
            roots: rankByTitle(
              order([
                ...(number !== null && exact.data && !exact.data.root.deleted
                  ? [pickedThread(exact.data)]
                  : []),
                ...(text.length >= 2 && number === null ? searchCandidates(search.results) : []),
              ]),
              number === null ? text : "",
            ),
          },
        ],
    kinds,
    exclude,
  );
  const empty = groups.length === 0;
  const searching =
    number !== null
      ? exact.isPending
      : text === ""
        ? (kinds.includes("task") && tasks.isPending) ||
          (kinds.includes("thread") && suggestions.channel !== null && recent.isPending) ||
          (suggesting && suggestedRoots.isPending)
        : search.pending;
  // The rows on screen may answer an older query: an Enter now waits (holdsEnter).
  const waiting = number !== null ? exact.isPending : text !== "" && search.pending;
  // Why a root cannot be picked: the word beside a related one, or the reason it is unavailable.
  const blockedBy = (candidate: PickedRoot) =>
    linkedIds.includes(candidate.id) ? linkedLabel : (unavailable?.(candidate) ?? null);
  const top = groups[0]?.roots[0];
  // A held Enter whose answer is in: its count, else 0.
  const heldAnswered = heldEnter !== null && heldEnter.text === text && !waiting ? heldEnter.n : 0;
  const actOnHeld = useEffectEvent((n: number) => {
    if (actedOn.current === n) return;
    actedOn.current = n;
    const match = heldEnterPick(top, text, number);
    if (match === null) return say(empty ? "" : "No exact match. Pick a row.");
    const why = pending ? "the last pick is still saving" : blockedBy(match);
    if (why !== null) return say(`#${match.id} can't be picked: ${why}`);
    say("");
    onSelect(match);
  });
  useEffect(() => {
    if (heldAnswered !== 0) actOnHeld(heldAnswered);
  }, [heldAnswered]);
  // Any pick drops a held Enter, so a click while a search runs is the only pick.
  const pick = (candidate: PickedRoot) => {
    setHeldEnter(null);
    say("");
    onSelect(candidate);
  };
  const failed =
    number !== null
      ? exact.isError
      : text === ""
        ? tasks.isError || recent.isError || (suggesting && suggestedRoots.isError)
        : search.failed;
  const row = (candidate: PickedRoot) => {
    const linked = linkedIds.includes(candidate.id);
    const reason = linked ? null : blockedBy(candidate);
    return (
      <CommandItem
        key={candidate.id}
        value={candidate}
        disabled={pending || linked || reason !== null}
        onClick={() => pick(candidate)}
      >
        <PickerRowContent
          icon={
            candidate.kind === "thread" ? (
              <MessagesSquareIcon aria-hidden className="size-4 text-muted-foreground" />
            ) : candidate.status ? (
              <TaskStatusGlyph status={candidate.status} tooltip={false} />
            ) : (
              <ListTodoIcon aria-hidden className="size-4 text-muted-foreground" />
            )
          }
          title={<span className="truncate">{candidate.title || "Untitled thread"}</span>}
          description={
            <span className="truncate text-xs text-muted-foreground">
              {candidate.kind === "thread"
                ? `#${candidate.channel ?? ""}`
                : candidate.status
                  ? `Task · ${taskStatusLabel(candidate.status)}`
                  : "Task"}
            </span>
          }
        />
        <span className="text-xs text-muted-foreground tabular-nums">#{candidate.id}</span>
        {linked ? (
          <>
            <CheckIcon aria-hidden className="size-3.5" />
            <span className="text-xs text-muted-foreground">{linkedLabel}</span>
          </>
        ) : reason ? (
          <span className="text-xs text-muted-foreground">{reason}</span>
        ) : null}
      </CommandItem>
    );
  };
  // The list's items, so the first row is highlighted as the results change and Enter picks it.
  const items = groups.map((group) => ({ value: group.label || "results", items: group.roots }));
  return (
    <Command
      aria-label={label}
      itemToStringValue={(candidate) => (candidate as PickedRoot).id}
      items={items}
      mode="none"
      value={query}
      onValueChange={(next, details) => {
        // Picking a row closes the picker; it never fills the search box.
        if (details.reason === "item-press") return;
        // New text drops an Enter kept for the old one.
        if (next.trim() !== heldEnter?.text) setHeldEnter(null);
        say("");
        setQuery(next);
      }}
    >
      <CommandInput
        disabled={pending}
        placeholder="Search by title or #number"
        onKeyDown={(
          event: KeyboardEvent<HTMLInputElement> & { preventBaseUIHandler?: () => void },
        ) => {
          // The rows on screen answer an older query while a search runs: keep the Enter. The
          // Enter that ends an IME composition is left alone, as Base UI's input does.
          const key = {
            key: event.key,
            isComposing: event.nativeEvent.isComposing,
            keyCode: event.keyCode,
          };
          if (!holdsEnter(key, waiting)) return;
          setHeldEnter({ text, n: (heldEnter?.n ?? actedOn.current) + 1 });
          say(empty ? "" : "Searching…");
          event.preventDefault();
          event.preventBaseUIHandler?.();
        }}
      />
      {notice ? (
        <p className="px-4 pb-2 text-destructive-foreground text-xs" role="alert">
          {notice}
        </p>
      ) : null}
      {/* Always in the page, so screen readers hear each new note; hidden while it is empty. */}
      <p
        className="px-4 pb-2 text-muted-foreground text-xs empty:sr-only"
        ref={heldStatus}
        role="status"
      />
      <CommandList scrollAreaClassName="max-h-80">
        {groups.map((group: CandidateGroup) => (
          <CommandGroup items={group.roots} key={group.label || "results"}>
            {group.label ? <CommandGroupLabel>{group.label}</CommandGroupLabel> : null}
            <CommandCollection>{(candidate: PickedRoot) => row(candidate)}</CommandCollection>
          </CommandGroup>
        ))}
        {empty ? (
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
