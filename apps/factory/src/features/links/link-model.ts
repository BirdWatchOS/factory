// Shared ordering and candidate rules for linking roots. Keep the order equal to the server.
import { isPrivateLink, type LinkView, type ThreadData } from "~/data/queries";
import type { SearchResult } from "~/features/search/queries";
import { titleOf, type TaskStatus } from "~/lib/board";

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

/** Accept only a complete positive message number. */
export function rootNumber(query: string): string | null {
  const match = /^#?([1-9]\d*)$/.exec(query.trim());
  return match && Number.isSafeInteger(Number(match[1])) ? String(Number(match[1])) : null;
}
