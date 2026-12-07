// Who the @ menu offers, best first. In a members-only channel, members come before everyone
// else, and the rest are marked so you know a mention will not reach them.
import { matchSorter, rankings } from "match-sorter";

import type { Mentionable } from "~/data/queries";

/** How many rows the menu shows. */
export const MAX_MENTIONS = 8;

const KIND_ORDER = ["person", "agent", "service"] as const;

/**
 * The best 8 for a query (recent first when it is empty), grouped People, Agents, Services.
 * With `members` (the principals of a members-only channel), members rank first; an agent counts
 * as its person (its principal).
 */
export function rankMentionables(
  list: readonly Mentionable[],
  query: string,
  members: ReadonlySet<string> | null = null,
): Mentionable[] {
  const ranked = query.trim()
    ? matchSorter(list, query.trim(), {
        keys: ["handle", "name", (m) => m.profile ?? ""],
        threshold: rankings.CONTAINS,
      })
    : list;
  const ordered = members
    ? [
        ...ranked.filter((m) => members.has(m.principal)),
        ...ranked.filter((m) => !members.has(m.principal)),
      ]
    : ranked;
  const top = ordered.slice(0, MAX_MENTIONS);
  return KIND_ORDER.flatMap((kind) => top.filter((m) => m.kind === kind));
}

/** Channel members as the menu needs them: a set of principals, or null when anyone counts. */
export function memberPrincipals(
  members:
    | {
        kind: "everyone" | "members";
        members: ReadonlyArray<{ principal: string }>;
        more: boolean;
      }
    | null
    | undefined,
): ReadonlySet<string> | null {
  // An everyone channel, one we cannot see, or a list cut short: nobody is marked.
  if (!members || members.kind !== "members" || members.more) return null;
  return new Set(members.members.map((m) => m.principal));
}
