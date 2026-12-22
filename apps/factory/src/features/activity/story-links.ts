import type { ActivityRow, TaskStatus } from "~/lib/board";

export type ActivityRoot = NonNullable<ActivityRow["message"]> & { status?: TaskStatus };
export interface StoryLink {
  id: string;
  removed: boolean;
}

/** The newest link change per other end, even when an end was linked more than once. */
export function storyLinks(root: string | null, rows: readonly ActivityRow[]): StoryLink[] {
  if (root === null) return [];
  const seen = new Set<string>();
  const links: StoryLink[] = [];
  for (const row of [...rows].sort((a, b) => b.event.seq - a.event.seq)) {
    if (row.event.type !== "link.added" && row.event.type !== "link.removed") continue;
    const payload = row.event.payload as { from?: unknown; to?: unknown } | null;
    if (typeof payload?.from !== "string" || typeof payload.to !== "string") continue;
    if (payload.from !== root && payload.to !== root) continue;
    const id = payload.from === root ? payload.to : payload.from;
    if (seen.has(id)) continue;
    seen.add(id);
    links.push({ id, removed: row.event.type === "link.removed" });
  }
  return links;
}

/** Root summaries already present in any loaded page save a thread subscription per chip. */
export function activityRoots(rows: readonly ActivityRow[]): ReadonlyMap<string, ActivityRoot> {
  const roots = new Map<string, ActivityRoot>();
  for (const { message, other } of rows) {
    if (other && !roots.has(other.id)) {
      roots.set(other.id, { ...other, re: null, excerpt: "", deleted: false });
    }
    if (message && message.re === null && !message.deleted && !roots.has(message.id)) {
      roots.set(message.id, message);
    }
  }
  return roots;
}
