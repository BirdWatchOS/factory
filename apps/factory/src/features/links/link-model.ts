// Shared ordering, grouping and candidate rules for linking roots. Keep the order equal to the
// server. A task's Linked section holds every relation of the task, as in Linear: Blocked by,
// Blocking, Related tasks and Threads (D154).
import { isPrivateLink, type LinkView, type ReadableLink, type ThreadData } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";
import { titleOf, type TaskStatus, type Thread } from "~/lib/board";

export interface PickedRoot {
  id: string;
  kind: "thread" | "task";
  title: string;
  channel: string | null;
  status?: TaskStatus;
}

const OPEN = new Set(["backlog", "todo", "in_progress", "in_review"]);

/** Mirrors backend lib/links.ts: open tasks, other tasks, active threads, private rows. */
export function sortLinks(links: readonly LinkView[]): LinkView[] {
  return [...links].sort((a, b) => {
    if (isPrivateLink(a)) return isPrivateLink(b) ? 0 : 1;
    if (isPrivateLink(b)) return -1;
    if (a.kind !== b.kind) return a.kind === "task" ? -1 : 1;
    if (a.kind === "task")
      return (
        Number(OPEN.has(b.status ?? "")) - Number(OPEN.has(a.status ?? "")) ||
        Number(a.id) - Number(b.id)
      );
    return b.lastActivityAt - a.lastActivityAt || Number(a.id) - Number(b.id);
  });
}

/** First occurrence wins, so an exact number match stays ahead of search hits. */
export function mergeCandidates(
  groups: readonly (readonly PickedRoot[])[],
  kinds: readonly PickedRoot["kind"][],
  exclude: readonly string[] = [],
): PickedRoot[] {
  const seen = new Set(exclude);
  return groups.flatMap((group) =>
    group.filter((root) => {
      if (!kinds.includes(root.kind) || seen.has(root.id)) return false;
      seen.add(root.id);
      return true;
    }),
  );
}

export function searchCandidates(results: readonly SearchResult[]): PickedRoot[] {
  return results.flatMap((result) =>
    result.kind === "direct"
      ? []
      : [
          {
            id: result.root,
            kind: result.kind ?? (result.channel === null ? "task" : "thread"),
            title: result.rootTitle,
            channel: result.channel,
            ...(result.status ? { status: result.status } : {}),
          },
        ],
  );
}

export function pickedThread(data: ThreadData): PickedRoot {
  const root = data.root;
  return {
    id: root.id,
    kind: root.task ? "task" : "thread",
    title: root.title ?? titleOf(root.text),
    channel: root.channel,
    ...(root.task ? { status: root.task.status } : {}),
  };
}

/** A title's or a query's words, in lower case, split at anything not a letter or a digit. */
function titleWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Search hits ranked by how well their titles match what is typed, best first: the title
 * itself, then titles that hold every typed word (the last one may be a word's start), then the
 * rest, each part in the order it came. The results of a shorter query stay on screen while the
 * next search runs, so this keeps the root that matches the whole text first, where Enter picks
 * it ("link B" never picks "link C").
 */
export function rankByTitle(roots: readonly PickedRoot[], query: string): PickedRoot[] {
  const typed = titleWords(query);
  if (typed.length === 0) return [...roots];
  return roots
    .map((root, index) => ({ root, index, score: titleScore(root.title, typed) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((each) => each.root);
}

/** 0: the title is what is typed; 1: it holds every typed word (the last as a start); 2: neither. */
function titleScore(title: string, typed: readonly string[]): number {
  const own = titleWords(title);
  if (own.join(" ") === typed.join(" ")) return 0;
  const last = typed.length - 1;
  const all = typed.every((word, i) =>
    i === last ? own.some((each) => each.startsWith(word)) : own.includes(word),
  );
  return all ? 1 : 2;
}

/**
 * The root an Enter held back during a search picks once the answer for the same text arrives:
 * the top row, when it is the number typed or its title holds every typed word. Otherwise none,
 * and the highlighted row waits for another Enter.
 */
export function heldEnterPick(
  top: PickedRoot | undefined,
  query: string,
  number: string | null,
): PickedRoot | null {
  if (!top) return null;
  if (number !== null) return top;
  const typed = titleWords(query);
  return typed.length > 0 && titleScore(top.title, typed) < 2 ? top : null;
}

/**
 * Whether the picker's Enter waits instead of picking the highlighted row: while a search
 * runs, the rows on screen answer an older or shorter query (the last results stay up while the
 * next load), so the root that matches what is typed may not be among them yet. The picker
 * keeps the Enter and acts on it when the answer arrives (heldEnterPick).
 */
export function holdsEnter(key: HeldKey, searching: boolean): boolean {
  // The Enter that confirms an IME composition (Japanese, Chinese, Korean) only ends it.
  if (key.isComposing || key.keyCode === 229) return false;
  return key.key === "Enter" && searching;
}

/** The parts of a keydown that holdsEnter reads. */
export interface HeldKey {
  key: string;
  isComposing?: boolean;
  keyCode?: number;
}

/** Accept only a complete positive message number. */
export function rootNumber(query: string): string | null {
  const match = /^#?([1-9]\d*)$/.exec(query.trim());
  return match && Number.isSafeInteger(Number(match[1])) ? String(Number(match[1])) : null;
}

/** A task's blocker, or a task it blocks, as the thread read lists them (needs, dependents). */
export type TaskRef = Thread["needs"][number];

/** A blocker or blocked task in a channel you cannot read: only its status. */
export interface PrivateTaskRef {
  status: TaskStatus;
}

/**
 * A task's blockers and the tasks it blocks: the readable ones (thread.needs and
 * thread.dependents), and the ones in private channels you cannot read (privateNeeds and
 * privateDependents), shown as "A private task" rows.
 */
export interface TaskRelations {
  blockedBy: readonly TaskRef[];
  blocking: readonly TaskRef[];
  privateBlockedBy?: readonly PrivateTaskRef[] | undefined;
  privateBlocking?: readonly PrivateTaskRef[] | undefined;
}

/** The four kinds of relation a task has; a thread has only the last two (related links). */
export type Relation = "blockedBy" | "blocking" | "task" | "thread";

/** What the add menu's pickers link: a thread, a task, a blocker, or a task this one blocks. */
export const PICKER_KINDS: Record<Relation, readonly PickedRoot["kind"][]> = {
  thread: ["thread"],
  task: ["task"],
  blockedBy: ["task"],
  blocking: ["task"],
};

/** The add menu's item and the picker's name for each relation. */
export const RELATION_LABELS: Record<Relation, { menu: string; picker: string }> = {
  thread: { menu: "Link thread…", picker: "Link a thread" },
  task: { menu: "Link task…", picker: "Link a task" },
  blockedBy: { menu: "Blocked by…", picker: "Add a task that blocks this one" },
  blocking: { menu: "Blocking…", picker: "Add a task this one blocks" },
};

/**
 * The relations a root's add menu offers: a task has all four, a thread links only. A Canceled
 * task cannot block anything (the server refuses a canceled blocker), so it has no Blocking.
 */
export function addRelations(isTask: boolean, status?: TaskStatus): Relation[] {
  if (!isTask) return ["thread", "task"];
  return status === "canceled"
    ? ["thread", "task", "blockedBy"]
    : ["thread", "task", "blockedBy", "blocking"];
}

/**
 * Why a candidate cannot be picked for this relation, or null when it can: a task already in
 * the opposite relation would make a loop (A blocking B and B blocking A, which the server
 * refuses), and a Canceled task cannot become a blocker. The picker lists it, disabled, with
 * the reason, so it never looks missing. A longer loop, through tasks this root's read does not
 * list, is found by the server: the picker then shows its reason beside the task
 * (linked-section.tsx).
 */
export function unavailableReason(
  relation: Relation,
  candidate: PickedRoot,
  relations: TaskRelations | null = null,
): string | null {
  const opposite =
    relation === "blockedBy"
      ? (relations?.blocking ?? [])
      : relation === "blocking"
        ? (relations?.blockedBy ?? [])
        : [];
  if (opposite.some((ref) => ref.id === candidate.id)) return "Would make a loop";
  return relation === "blockedBy" && candidate.status === "canceled" ? "Canceled" : null;
}

/** One row of the Linked section: readable, or a private thread or task. */
export type LinkedRow =
  | { relation: Relation; item: ReadableLink }
  | { relation: "blockedBy" | "blocking"; ref: TaskRef }
  | { relation: "thread"; private: true; index: number }
  | { relation: "blockedBy" | "blocking"; private: true; index: number; status: TaskStatus };

export interface LinkedGroup {
  relation: Relation;
  label: string;
  rows: LinkedRow[];
}

const GROUP_LABELS: Record<Relation, string> = {
  blockedBy: "Blocked by",
  blocking: "Blocking",
  task: "Related tasks",
  thread: "Threads",
};

/**
 * A task's Linked rows in Linear's groups: Blocked by, Blocking, Related tasks, Threads (the
 * private tasks and threads last in their group), each in the server's order; empty groups are
 * left out. A thread's
 * rows are one group with no heading, as the server orders them.
 */
export function linkedGroups(
  links: readonly LinkView[],
  relations: TaskRelations | null,
): LinkedGroup[] {
  const linkRow = (item: LinkView, index: number): LinkedRow =>
    isPrivateLink(item)
      ? { relation: "thread", private: true, index }
      : { relation: item.kind, item };
  if (!relations) {
    const rows = links.map(linkRow);
    return rows.length ? [{ relation: "thread", label: "", rows }] : [];
  }
  const rows = links.map(linkRow);
  const groups: LinkedGroup[] = [
    {
      relation: "blockedBy",
      label: GROUP_LABELS.blockedBy,
      rows: [
        ...relations.blockedBy.map((ref) => ({ relation: "blockedBy" as const, ref })),
        ...(relations.privateBlockedBy ?? []).map((ref, index) => ({
          relation: "blockedBy" as const,
          private: true as const,
          index,
          status: ref.status,
        })),
      ],
    },
    {
      relation: "blocking",
      label: GROUP_LABELS.blocking,
      rows: [
        ...relations.blocking.map((ref) => ({ relation: "blocking" as const, ref })),
        ...(relations.privateBlocking ?? []).map((ref, index) => ({
          relation: "blocking" as const,
          private: true as const,
          index,
          status: ref.status,
        })),
      ],
    },
    { relation: "task", label: GROUP_LABELS.task, rows: rows.filter((r) => r.relation === "task") },
    {
      relation: "thread",
      label: GROUP_LABELS.thread,
      rows: rows.filter((r) => r.relation === "thread"),
    },
  ];
  return groups.filter((group) => group.rows.length > 0);
}

/** How many rows the Linked section shows in all. */
export function linkedCount(groups: readonly LinkedGroup[]): number {
  return groups.reduce((sum, group) => sum + group.rows.length, 0);
}

/** The IDs already related to the root in this way, so the picker marks them. */
export function relatedIds(
  relation: Relation,
  links: readonly LinkView[],
  relations: TaskRelations | null,
): string[] {
  if (relation === "blockedBy") return relations?.blockedBy.map((ref) => ref.id) ?? [];
  if (relation === "blocking") return relations?.blocking.map((ref) => ref.id) ?? [];
  return links.flatMap((item) => (isPrivateLink(item) ? [] : [item.id]));
}

const FINISHED = new Set<string>(["done", "canceled"]);

/** Finished tasks (Done, Canceled) after the others, each part in its own order. */
export function finishedLast(roots: readonly PickedRoot[]): PickedRoot[] {
  const finished = (root: PickedRoot) => root.status !== undefined && FINISHED.has(root.status);
  return [...roots.filter((root) => !finished(root)), ...roots.filter(finished)];
}

export interface CandidateGroup {
  /** The heading over the group; empty for none. */
  label: string;
  roots: PickedRoot[];
}

/**
 * Groups of candidates with each root shown once, in the first group that has it, keeping only
 * the kinds asked for and leaving out `exclude`; empty groups are left out.
 */
export function mergeGroups(
  groups: readonly CandidateGroup[],
  kinds: readonly PickedRoot["kind"][],
  exclude: readonly string[] = [],
): CandidateGroup[] {
  const seen = new Set(exclude);
  return groups
    .map((group) => ({
      label: group.label,
      roots: group.roots.filter((root) => {
        if (!kinds.includes(root.kind) || seen.has(root.id)) return false;
        seen.add(root.id);
        return true;
      }),
    }))
    .filter((group) => group.roots.length > 0);
}

/** A task reference as the picker and the Undo of an unlink use it. */
export function pickedRef(ref: TaskRef): PickedRoot {
  return { id: ref.id, kind: "task", title: ref.title, channel: ref.channel, status: ref.status };
}

/** The picker's view of a readable link, for the Undo of an unlink. */
export function pickedLink(item: ReadableLink): PickedRoot {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    channel: item.channel,
    ...(item.status ? { status: item.status } : {}),
  };
}

/** Where focus goes after a row leaves the list: the row now at its place, else the one before. */
export function focusIndexAfterRemove(index: number, count: number): number | null {
  if (count <= 1) return null;
  return index < count - 1 ? index : index - 1;
}
