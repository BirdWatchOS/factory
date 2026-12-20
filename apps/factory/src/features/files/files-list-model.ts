// The Files list's words and choices as pure data: its title per scope, the kind chips, the sort
// menu, the empty states, what a screen reader hears when the filters change, the "Shared by"
// choices with you first, what a row says, and which row an arrow key moves to. Shared by files-list.tsx, file-row.tsx and the tests.
import type { ActorOption } from "~/components/pickers/actor-combobox";
import type { FilesScope } from "~/shell/shell-context";

import { formatFileSize } from "./file-icons";
import type { FilesKind, FilesSort } from "./files-list-store";

export const KIND_CHIPS: readonly { kind: FilesKind | null; label: string }[] = [
  { kind: null, label: "All" },
  { kind: "image", label: "Images" },
  { kind: "media", label: "Video and audio" },
  { kind: "pdf", label: "PDFs" },
  { kind: "text", label: "Text and code" },
  { kind: "other", label: "Other" },
];

export const SORT_LABELS: Record<FilesSort, string> = {
  newest: "Newest",
  oldest: "Oldest",
  name: "Name",
};

export const SORTS: readonly FilesSort[] = ["newest", "oldest", "name"];

/** What the panel header says after "Files": "#eng/db", "Task #12" or "All channels". */
export function scopeLabel(scope: FilesScope): string {
  if (scope === "all") return "All channels";
  return "channel" in scope ? `#${scope.channel}` : `Task #${scope.task}`;
}

/** The empty list without filters. */
export function emptyText(scope: FilesScope): { title: string; description: string } {
  const title = "No files yet.";
  if (scope === "all") {
    return { title, description: "Files shared in channels and tasks you can read show here." };
  }
  return "channel" in scope
    ? { title, description: "Files shared in this channel show here." }
    : { title, description: "Files shared in this task show here." };
}

/**
 * What a screen reader hears once a filter or scope change has loaded: "12 files", "50 or more
 * files" (the server has more pages), or the empty state's title.
 */
export function resultText(
  count: number,
  more: boolean,
  filtered: boolean,
  scope: FilesScope,
): string {
  if (count === 0) return filtered ? "No files match." : emptyText(scope).title;
  const files = count === 1 && !more ? "file" : "files";
  return more ? `${count} or more ${files}` : `${count} ${files}`;
}

/** What the panel says when the scope can't be read (channel_not_found, message_not_found). */
export function missingScopeText(scope: FilesScope): string {
  if (scope !== "all" && "task" in scope) {
    return "This task was deleted, or you can't see it.";
  }
  return "You don't have access to this channel, or it was removed.";
}

/** The error codes that mean the scope can't be read, shown in the panel, not as an error. */
export const MISSING_SCOPE_CODES: ReadonlySet<string> = new Set([
  "channel_not_found",
  "message_not_found",
]);

/**
 * The "Shared by" choices: you first, as "Me", then every other person and agent on the board.
 * Your own entry is kept even before the board's list loads.
 */
export function sharedByOptions(
  mentionables: readonly ActorOption[],
  me: { actor: string; kind?: ActorOption["kind"] },
): ActorOption[] {
  const mine = mentionables.find((option) => option.actor === me.actor);
  const others = mentionables.filter((option) => option.actor !== me.actor);
  return [
    { actor: me.actor, name: "Me", kind: mine?.kind ?? me.kind ?? "person" },
    ...others.map(({ actor, name, handle, kind }) => ({
      actor,
      name,
      kind,
      ...(handle ? { handle } : {}),
    })),
  ];
}

/** Where a file was shared, as a row shows it in "All": "#general", or "Tasks". */
export function placeLabel(channel: string | null): string {
  return channel === null ? "Tasks" : `#${channel}`;
}

/** A row's accessible name: "report.pdf, 4.1 MB, shared by Maya in #general". */
export function rowLabel(input: {
  name: string;
  size: number;
  by: string;
  /** The place, shown in "All" only. */
  place?: string | undefined;
}): string {
  const where = input.place ? ` in ${input.place}` : "";
  return `${input.name}, ${formatFileSize(input.size)}, shared by ${input.by}${where}`;
}

/**
 * Which item an arrow key moves to in a list (columns 1) or a grid: ↑ ↓ a row (in a grid, a
 * whole row of columns), ← → one item in a grid, Home and End the ends. null for other keys or
 * when the move would leave the list.
 */
export function nextIndex(key: string, index: number, count: number, columns = 1): number | null {
  if (count === 0) return null;
  let next: number;
  switch (key) {
    case "ArrowDown":
      next = index + columns;
      break;
    case "ArrowUp":
      next = index - columns;
      break;
    case "ArrowRight":
      if (columns === 1) return null;
      next = index + 1;
      break;
    case "ArrowLeft":
      if (columns === 1) return null;
      next = index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = count - 1;
      break;
    default:
      return null;
  }
  if (next < 0 || next >= count) return null;
  return next;
}

/** How many tiles a grid row holds: the items that share the first one's top edge. */
export function gridColumns(tops: readonly number[]): number {
  if (tops.length === 0) return 1;
  const first = tops[0];
  let columns = 0;
  for (const top of tops) {
    if (top !== first) break;
    columns += 1;
  }
  return Math.max(1, columns);
}
