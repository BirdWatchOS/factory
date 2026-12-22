// People rows: the person behind a Better Auth user, and the handle made from their email.
import type { Person } from "../db/rows";
import { type Db, sql, type SqlQuery } from "../db/sql";
import { fail } from "./errors";

type Writer = Db;

export type Role = "owner" | "member";

// The pattern zod 4's z.email() uses, which Better Auth checks at sign-up. A looser check would
// store an invite for one string ("foo<x@evil.com>") that email delivers to another address
// and that sign-up refuses later. After zod@4.6.7 packages/zod/src/v4/core/regexes.ts (email).
const EMAIL =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** A trimmed, lowercased email address, or an invalid_request error. */
export function normalizeEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) {
    fail("invalid_request", "That is not an email address.");
  }
  return email;
}

/** A person's display name: 1 to 100 characters after trimming. */
export function personName(value: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > 100) {
    fail("invalid_request", "A name is 1 to 100 characters.");
  }
  return name;
}

/** Better Auth's limits for a password (auth.ts sets the minimum to 12). */
export function checkPassword(value: string): void {
  if (value.length < 12) fail("invalid_request", "A password is at least 12 characters.");
  if (value.length > 128) fail("invalid_request", "A password is at most 128 characters.");
}

// ---------- load-test people ----------
//
// The load-test board `load` on the dev database has its own people (people.load_board_id,
// migrations/0004_load_test_people.sql). They are listed only on that board: every list of
// people or actors uses listedOn or actorListedOn, so they never show on another board, never
// count as members of its everyone channels and never push real people out of a capped list.

/** The domain of load-test people's addresses. The check people_load_email requires it. */
export const LOAD_TEST_DOMAIN = "load.invalid";

/** True for an address under the reserved .invalid domain: no email is ever sent to one. */
export function isUndeliverable(email: string): boolean {
  return /\.invalid$/i.test(email.trim());
}

/**
 * The condition that a person (alias `p` of people) is listed on a board: everyone except
 * load-test people, plus that board's own load-test people. With null, only people who are not
 * load-test people.
 */
export function listedOn(boardId: string | null): SqlQuery {
  return boardId === null
    ? sql`p.load_board_id is null`
    : sql`(p.load_board_id is null or p.load_board_id = ${boardId}::uuid)`;
}

/**
 * The condition that an actor (alias `a` of actors) is listed on a board: services, and people
 * and their agent profiles whose person is listed there (listedOn).
 */
export function actorListedOn(boardId: string | null): SqlQuery {
  return sql`not exists (
    select 1 from people p
    where starts_with(a.principal, 'user:') and p.handle = substr(a.principal, 6)
      and not ${listedOn(boardId)})`;
}

/** listedOn for one person row already read. */
export function isListedOn(person: Pick<Person, "loadBoardId">, boardId: string): boolean {
  return person.loadBoardId === null || person.loadBoardId === boardId;
}

/** Refuses to change a load-test person: the load-board script manages them. */
export function refuseLoadTestPerson(person: Pick<Person, "loadBoardId">): void {
  if (person.loadBoardId !== null) {
    fail("invalid_request", "Load-test people are managed by the load-board script.");
  }
}

export function handleFrom(email: string): string {
  const local = email
    .split("@", 1)[0]!
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = /^[a-z]/.test(local) ? local : `u-${local}`;
  return base.slice(0, 32) || "person";
}

/**
 * Adds a person row and their actor row for a Better Auth user. Returns the handle. Open
 * invitations for the email stop working: the person has access now.
 */
export async function insertPersonRow(
  db: Writer,
  a: { authUserId: string; email: string; name: string; role: Role },
): Promise<string> {
  const email = a.email.toLowerCase();
  const existing = await db.maybe<Pick<Person, "handle">>(
    sql`select handle from people where email = ${email}`,
  );
  if (existing) return existing.handle;
  const base = handleFrom(email);
  let handle = base;
  for (let i = 2; ; i++) {
    const taken = await db.maybe<{ id: string }>(
      sql`select id from people where handle = ${handle}`,
    );
    if (!taken) break;
    handle = `${base.slice(0, 29)}${i}`;
  }
  const now = Date.now();
  await db.insert("people", {
    authUserId: a.authUserId,
    email,
    name: a.name,
    handle,
    role: a.role,
    createdAt: now,
    disabledAt: null,
    loadBoardId: null,
    avatarFile: null,
  });
  // The first 100 invitations for the email; the open ones among them are withdrawn.
  await db.exec(
    sql`update invites set revoked_at = ${now}
        where id in (select id from invites where email = ${email} order by created_at, id limit 100)
          and accepted_at is null and revoked_at is null`,
  );
  const actor = `user:${handle}`;
  const known = await db.maybe<{ id: string }>(sql`select id from actors where actor = ${actor}`);
  if (!known) {
    await db.insert("actors", {
      actor,
      principal: actor,
      profile: null,
      handle,
      kind: "person",
      firstSeenAt: now,
      lastSeenAt: now,
    });
  }
  return handle;
}
