// Who is asking, and what they may do. A caller is a principal (user:<handle> or
// service:<name>) and an optional profile; the actor is principal or principal+profile.
//
// Access in v1 follows the plan's starting grants (P70) without a grants editor:
// owners may do everything, every person may read, post, react and label everywhere,
// and a service key may do only what its key lists.
import type { GenericDatabaseReader, GenericDatabaseWriter } from "convex/server";

import type { DataModel, Doc } from "../_generated/dataModel";
import { fail } from "./errors";
import { sha256Hex } from "./hash";
import { profileName } from "./validate";

export type Perm = "read" | "post" | "react" | "label" | "manage";
export interface GrantEntry {
  channel: string;
  can: Perm[];
}

export interface Caller {
  principal: string;
  profile: string | null;
  actor: string;
  kind: "person" | "service";
  role: "owner" | "member" | null;
  /** For services only: what the key may do. */
  grants: GrantEntry[];
  handle: string;
}

type Reader = GenericDatabaseReader<DataModel>;
type Writer = GenericDatabaseWriter<DataModel>;

export function actorId(principal: string, profile: string | null): string {
  return profile ? `${principal}+${profile}` : principal;
}

/** "user:toan+claude" -> "claude via toan"; "service:ci" -> "ci". */
export function actorDisplay(actor: string): string {
  const [principal, profile] = actor.split("+", 2) as [string, string | undefined];
  const handle = principal.includes(":") ? principal.slice(principal.indexOf(":") + 1) : principal;
  return profile ? `${profile} via ${handle}` : handle;
}

export function principalOf(actor: string): string {
  return actor.split("+", 1)[0]!;
}

export function personCaller(person: Doc<"people">, profile: string | null): Caller {
  const principal = `user:${person.handle}`;
  return {
    principal,
    profile,
    actor: actorId(principal, profile),
    kind: "person",
    role: person.role,
    grants: [],
    handle: person.handle,
  };
}

/** The signed-in person in the viewer. */
export async function viewerCaller(ctx: {
  db: Reader;
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}): Promise<Caller> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) fail("unauthorized", "Sign in first.");
  const person = await ctx.db
    .query("people")
    .withIndex("by_auth_user", (q) => q.eq("authUserId", identity.subject))
    .unique();
  if (!person || person.disabledAt) fail("unauthorized", "This account has no access to Factory.");
  return personCaller(person, null);
}

export async function viewerPerson(ctx: {
  db: Reader;
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}): Promise<Doc<"people"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const person = await ctx.db
    .query("people")
    .withIndex("by_auth_user", (q) => q.eq("authUserId", identity.subject))
    .unique();
  return person && !person.disabledAt ? person : null;
}

/** A caller from an API token (Authorization: Bearer) and an optional X-Board-Profile. */
export async function tokenCaller(
  db: Reader,
  auth: { token: string; profile?: string | null },
): Promise<{ caller: Caller; token: Doc<"tokens"> }> {
  const token = await db
    .query("tokens")
    .withIndex("by_hash", (q) => q.eq("hash", sha256Hex(auth.token)))
    .unique();
  if (!token || token.revokedAt) fail("unauthorized", "The token is not valid or was revoked.");
  const profile = profileName(auth.profile);
  if (token.kind === "person") {
    const handle = token.principal.slice("user:".length);
    const person = await db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", handle))
      .unique();
    if (!person || person.disabledAt) fail("unauthorized", "The token's person has no access.");
    return { caller: personCaller(person, profile), token };
  }
  const handle = token.principal.slice("service:".length);
  return {
    caller: {
      principal: token.principal,
      profile,
      actor: actorId(token.principal, profile),
      kind: "service",
      role: null,
      grants: token.can ?? [],
      handle,
    },
    token,
  };
}

function entryMatches(entry: string, channel: string): boolean {
  if (entry === "*") return true;
  if (entry.endsWith("/")) {
    const base = entry.slice(0, -1);
    return channel === base || channel.startsWith(`${base}/`);
  }
  return entry === channel;
}

function implies(granted: Perm, wanted: Perm): boolean {
  if (granted === wanted || granted === "manage") return true;
  return wanted === "read" && (granted === "react" || granted === "label");
}

/** May the caller do this on this channel? A null channel means "on every channel". */
export function can(caller: Caller, channel: string | null, perm: Perm): boolean {
  if (caller.kind === "person") {
    if (caller.role === "owner") return true;
    return perm !== "manage";
  }
  return caller.grants.some(
    (g) =>
      (channel === null ? g.channel === "*" : entryMatches(g.channel, channel)) &&
      g.can.some((p) => implies(p, perm)),
  );
}

/** Can the caller read anything at all under this channel prefix? Used to filter lists. */
export function canReadSomewhere(caller: Caller): boolean {
  return caller.kind === "person" || caller.grants.some((g) => g.can.length > 0);
}

export function need(caller: Caller, channel: string, perm: Perm): void {
  if (!can(caller, channel, perm)) {
    fail("forbidden", `You need ${perm} on ${channel}.`);
  }
}

/** Records that an actor acted. Updates lastSeenAt at most once a minute. */
export async function touchActor(db: Writer, caller: Caller, now: number): Promise<void> {
  const existing = await db
    .query("actors")
    .withIndex("by_actor", (q) => q.eq("actor", caller.actor))
    .unique();
  if (existing) {
    if (now - existing.lastSeenAt > 60_000) await db.patch(existing._id, { lastSeenAt: now });
    return;
  }
  await db.insert("actors", {
    actor: caller.actor,
    principal: caller.principal,
    profile: caller.profile,
    handle: (caller.profile ?? caller.handle).toLowerCase(),
    kind: caller.profile ? "agent" : caller.kind,
    firstSeenAt: now,
    lastSeenAt: now,
  });
}
