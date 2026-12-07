// People rows: the person behind a Better Auth user, and the handle made from their email.
import type { GenericDatabaseWriter } from "convex/server";

import type { DataModel } from "../_generated/dataModel";
import { fail } from "./errors";

type Writer = GenericDatabaseWriter<DataModel>;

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
  const existing = await db
    .query("people")
    .withIndex("by_email", (q) => q.eq("email", email))
    .unique();
  if (existing) return existing.handle;
  const base = handleFrom(email);
  let handle = base;
  for (let i = 2; ; i++) {
    const taken = await db
      .query("people")
      .withIndex("by_handle", (q) => q.eq("handle", handle))
      .unique();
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
  });
  const invites = await db
    .query("invites")
    .withIndex("by_email", (q) => q.eq("email", email))
    .take(100);
  for (const invite of invites) {
    if (invite.acceptedAt === undefined && invite.revokedAt === undefined) {
      await db.patch(invite._id, { revokedAt: now });
    }
  }
  const actor = `user:${handle}`;
  const known = await db
    .query("actors")
    .withIndex("by_actor", (q) => q.eq("actor", actor))
    .unique();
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
