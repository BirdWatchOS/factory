// Pure helpers for channel membership screens: the words they show, member search and order,
// who can be picked as a member, and the toasts for adding people. Tested in
// channel-model.test.ts.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { matchSorter } from "match-sorter";

export type ChannelVisibility = "public" | "private";
export type ChannelKind = "everyone" | "members";

/** "1 member", "12 members". */
export function countText(count: number, one: string, many: string = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** "Ada", "Ada and Bo", "Ada, Bo and Cy". */
export function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The handle in a principal or actor ID: "service:ci" -> "ci", "user:toan+claude" -> "toan". */
export function handleOf(id: string): string {
  const principal = principalOf(id);
  const at = principal.indexOf(":");
  return at === -1 ? principal : principal.slice(at + 1);
}

/** The principal an actor ID acts for: "user:toan+claude" -> "user:toan". */
export function principalOf(id: string): string {
  return id.split("+", 1)[0] ?? id;
}

export interface MembershipFacts {
  kind: ChannelKind;
  visibility: ChannelVisibility;
  memberCount: number;
  /** The nearest private channel above this one, whose members alone can see it. */
  openTo?: string | null;
}

/**
 * Who is in a channel, in one line: "Everyone on the board" for an everyone channel,
 * "Members only · 12 members" for a members-only one.
 */
export function membersText(facts: MembershipFacts): string {
  if (facts.kind === "everyone") {
    return facts.openTo ? `Everyone in #${facts.openTo}` : "Everyone on the board";
  }
  return `Members only · ${countText(facts.memberCount, "member")}`;
}

/** Who can see a channel, in one line. */
export function visibilityText(facts: Pick<MembershipFacts, "visibility" | "openTo">): string {
  if (facts.visibility === "private") return "Private: only its members can see it.";
  if (facts.openTo) return `Only members of #${facts.openTo} can see it.`;
  return "Public: anyone on the board can find it and join.";
}

/** "December 7, 2026" in the person's time zone. */
export function formatDate(at: number, timeZone: string): string {
  return format(new TZDate(at, timeZone), "MMMM d, yyyy");
}

// ---------- members ----------

export interface MemberLike {
  principal: string;
  kind: "person" | "service";
  handle: string;
  name: string;
  creator: boolean;
}

function memberRank(member: MemberLike, me: string): number {
  if (member.principal === me) return 0;
  if (member.creator) return 1;
  return member.kind === "person" ? 2 : 3;
}

/** You first, then the channel's creator, then people A to Z, then services A to Z. */
export function sortMembers<T extends MemberLike>(members: readonly T[], me: string): T[] {
  return members.toSorted(
    (a, b) =>
      memberRank(a, me) - memberRank(b, me) ||
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
}

/** Members whose name or handle matches `query`, best match first; all of them, in order, for "". */
export function searchMembers<T extends MemberLike>(
  members: readonly T[],
  query: string,
  me: string,
): T[] {
  const trimmed = query.trim().replace(/^@/, "");
  if (!trimmed) return sortMembers(members, me);
  return matchSorter([...members], trimmed, { keys: ["name", "handle"] });
}

// ---------- picking people ----------

/** Someone who can be added to a channel: a person or a service. */
export interface MemberOption {
  /** The principal sent to the server: "user:ada" or "service:ci". */
  actor: string;
  name: string;
  handle: string;
  kind: "person" | "service";
}

interface MentionableLike {
  actor: string;
  principal: string;
  kind: "person" | "agent" | "service";
  handle: string;
  name: string;
}

/**
 * People and services that can be added, from the mentionables list. Agent profiles are left
 * out (a profile acts as its person), and so are `exclude` (yourself, people already in).
 */
export function memberOptions(
  mentionables: readonly MentionableLike[],
  exclude: ReadonlySet<string>,
): MemberOption[] {
  const seen = new Set<string>();
  const out: MemberOption[] = [];
  for (const m of mentionables) {
    if (m.kind === "agent" || exclude.has(m.principal) || seen.has(m.principal)) continue;
    seen.add(m.principal);
    out.push({ actor: m.principal, name: m.name, handle: m.handle, kind: m.kind });
  }
  return out;
}

/** Options whose name or handle matches `query`; all of them for "". At most `limit`. */
export function rankMemberOptions(
  options: readonly MemberOption[],
  query: string,
  limit = 50,
): MemberOption[] {
  const trimmed = query.trim().replace(/^@/, "");
  if (!trimmed) return options.slice(0, limit);
  return matchSorter([...options], trimmed, { keys: ["name", "handle"] }).slice(0, limit);
}

// ---------- Browse channels ----------

interface BrowsableLike {
  path: string;
  topic: string | null;
  description: string | null;
}

/** Channels matching `query` on path, topic and description, best first; all, in order, for "". */
export function filterBrowseChannels<T extends BrowsableLike>(
  channels: readonly T[],
  query: string,
): T[] {
  const trimmed = query.trim().replace(/^#/, "");
  if (!trimmed) return [...channels];
  return matchSorter([...channels], trimmed, {
    keys: [
      "path",
      { key: "topic", threshold: matchSorter.rankings.CONTAINS },
      {
        key: "description",
        threshold: matchSorter.rankings.CONTAINS,
      },
    ],
  });
}

// ---------- toasts ----------

/** "ci can't read this channel with its key's grants." for services that lack read. */
export function noAccessText(principals: readonly string[]): string | null {
  if (principals.length === 0) return null;
  const names = listText(principals.map(handleOf));
  return principals.length === 1
    ? `${names} can't read this channel with its key's grants.`
    : `${names} can't read this channel with their keys' grants.`;
}

export interface AddMembersResult {
  added: readonly string[];
  already: readonly string[];
  noAccess: readonly string[];
}

/** One toast for an add: who was added, who was already in, and services that can't read. */
export function addMembersToast(
  result: AddMembersResult,
  path: string,
  nameOf: (principal: string) => string,
): { type: "success" | "info" | "warning"; title: string; description?: string } {
  const title =
    result.added.length > 0
      ? `Added ${listText(result.added.map(nameOf))} to #${path}.`
      : result.already.length > 0
        ? "Nobody new was added."
        : "Nobody was added.";
  const notes: string[] = [];
  if (result.added.length > 0 && result.already.length > 0) {
    const already = listText(result.already.map(nameOf));
    notes.push(
      `${already} ${result.already.length === 1 ? "was" : "were"} already a member${result.already.length === 1 ? "" : "s"}.`,
    );
  } else if (result.added.length === 0 && result.already.length > 0) {
    notes.push(
      `${listText(result.already.map(nameOf))} ${result.already.length === 1 ? "is" : "are"} already in #${path}.`,
    );
  }
  const noAccess = noAccessText(result.noAccess);
  if (noAccess) notes.push(noAccess);
  const type = noAccess ? "warning" : result.added.length > 0 ? "success" : "info";
  return notes.length > 0 ? { type, title, description: notes.join(" ") } : { type, title };
}
